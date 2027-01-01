"""FastAPI server for NSE Sector heatmap. No login: all data is public.

Run:  uvicorn app:app --host 127.0.0.1 --port 8100
The built frontend (frontend/dist) is served from / when present.
"""
import mimetypes
import gzip
import hashlib
import json
import os
import secrets
import threading
import time
from datetime import datetime
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response
from starlette.exceptions import HTTPException as StarletteHTTPException
from fastapi.staticfiles import StaticFiles
from zoneinfo import ZoneInfo

import compact
import sources
import push
import seo
import yearhl
import candlepat
from config import CLOSE_MIN, OPEN_MIN
from engine import Engine
from store import Store

IST = ZoneInfo("Asia/Kolkata")
app = FastAPI(title="NSE Sector heatmap")
app.add_middleware(GZipMiddleware, minimum_size=2000, compresslevel=6)
# Copies of the dashboard hosted elsewhere (own server, Netlify) read the public market data straight
# from here: reads only, no cookies; writes (journal / sign-in) stay same-site.
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"], allow_headers=["Content-Type"], allow_credentials=False)
engine = Engine(Store())

# Access key for requests arriving through a tunnel (the Netlify site). Local
# requests (http://127.0.0.1:8100) need no key. The key lives in backend/.access_key
# (created on first run) or DASHBOARD_ACCESS_KEY.
KEY_FILE = Path(__file__).resolve().parent / ".access_key"
if not os.environ.get("DASHBOARD_ACCESS_KEY") and not KEY_FILE.exists():
    KEY_FILE.write_text(secrets.token_urlsafe(24))
    KEY_FILE.chmod(0o600)
ACCESS_KEY = os.environ.get("DASHBOARD_ACCESS_KEY") or KEY_FILE.read_text().strip()


@app.middleware("http")
async def site_hygiene(request: Request, call_next):
    host = request.headers.get("host", "")
    if host.startswith("www."):  # one canonical host
        return RedirectResponse(f"https://{host[4:]}{request.url.path}" + (f"?{request.url.query}" if request.url.query else ""), status_code=301)
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    if request.headers.get("x-forwarded-proto") == "https" or request.url.scheme == "https":
        resp.headers.setdefault("Strict-Transport-Security", "max-age=31536000")
    return resp


@app.middleware("http")
async def require_key_when_tunnelled(request: Request, call_next):
    # On Render the site itself is the public front door, so no tunnel key is needed.
    tunnelled = not os.environ.get("RENDER") and ("cf-connecting-ip" in request.headers or "x-forwarded-for" in request.headers)
    if tunnelled and request.url.path.startswith("/api/") and request.headers.get("x-dashboard-key") != ACCESS_KEY:
        return JSONResponse(status_code=401, content={"detail": "Missing or invalid dashboard access key."})
    return await call_next(request)


@app.on_event("startup")
def _start():
    engine.start()
    trend_scan.ensure_started()
    vol_scan.ensure_started()
    push.start(_bias_now, _oi_now)
    import screener_alerts
    screener_alerts.start(lambda: trend_scan.snapshot()["rows"], lambda: swr("index_orb", 30, __import__("index_orb").snapshot),
                          lambda: market_status()["label"] == "Market Open",
                          lambda: ({orm: engine.scan(5 if orm == 5 else 15, 1, orm) for orm in (5, 15, 30, 60)}, oi_change_api(), volume_gainers_api(),
                                   engine.live(market_status()), gainers_losers_api(), vol_scan.snapshot(), _safe(candle_patterns)))
    threading.Thread(target=_warm, daemon=True).start()
    import premium_breakout
    premium_breakout.start(lambda sym: index_options(sym), lambda: market_status()["label"] == "Market Open",
                           lambda t, b, tag: push.send_all(t, b, tag=tag, screen="pbo"))
    import btst
    btst.start(lambda sym: index_options(sym), lambda: market_status()["label"] == "Market Open",
               lambda t, b, tag: push.send_all(t, b, tag=tag, screen="pbo"))
    import break945
    break945.start(lambda sym: index_options(sym), lambda: market_status()["label"] == "Market Open",
                   lambda t, b, tag: push.send_all(t, b, tag=tag, screen="pbo"))
    import ipo_alerts
    import policy
    from ipo import ipo_detail
    policy.start()
    import stock_news
    stock_news.start()
    import channel_news
    channel_news.start()
    ipo_alerts.start(lambda: ipo()["upcoming"], ipo_detail, lambda: market_status()["label"] == "Market Open",
                     lambda t, b, tag: push.send_all(t, b, tag=tag, screen="ipo", ttl=3 * 3600))


def _safe(fn):
    try:
        return fn()
    except Exception:
        return None


def _warm_fii():
    """Start reading the FII / DII stock lists, so they are ready before anyone opens the page."""
    import fiistocks

    fiistocks.deals()
    for _ in range(30):  # the stock list comes with the first NSE snapshot
        if engine.uni:
            fiistocks.holdings(dict(engine.uni["stocks"]))
            return
        time.sleep(4)


def _warm():
    """Fill the slower caches a few seconds after start, so the first visitor doesn't wait for NSE."""
    time.sleep(5)
    for call in (lambda: index_options("NIFTY"), ipo, oi_change_api, volume_gainers_api, gainers_losers_api,
                 lambda: momentum_api("m30"), lambda: momentum_api("m50"), ipo_tracker_api, preopen, index_oi_api, _warm_fii):
        try:
            call()
        except Exception:
            pass


def _bias_now():
    ms = market_status()
    d = engine.live(ms)
    if not d:
        return None, 0, False
    return d["bias"]["label"], d["bias"]["score"], ms["label"] == "Market Open"


def _oi_now():
    """Nifty OI Change reading for alerts, as on the OI Change card: fresh call vs put OI over the
    strikes within ±10 of the at-the-money strike, nearest expiry."""
    global _index_opt
    from index_options import IndexOptions

    if _index_opt is None:
        _index_opt = IndexOptions(engine)
    d = _index_opt.get("NIFTY")
    e = (d.get("expiries") or [{}])[0]
    ch, lot = e.get("chain") or [], d.get("lot")
    if not ch or not lot:
        return None, ""
    i = next((n for n, r in enumerate(ch) if r.get("k") == e.get("atm_strike")), 0)
    w = ch[max(0, i - 10): i + 11]
    cc = sum(float((r.get("call") or {}).get("oi_chg") or 0) for r in w) * lot
    pc = sum(float((r.get("put") or {}).get("oi_chg") or 0) for r in w) * lot
    if pc > 0 >= cc:
        return "Bullish", "puts added, calls cut"
    if cc > 0 >= pc:
        return "Bearish", "calls added, puts cut"
    if cc <= 0 and pc <= 0:
        return "Neutral", "OI falling on both sides"
    share = pc / (pc + cc)
    if share >= 0.6:
        return "Bullish", f"puts {round(share * 100)}% of fresh OI"
    if share <= 0.4:
        return "Bearish", f"calls {round((1 - share) * 100)}% of fresh OI"
    return "Neutral", f"puts {round(share * 100)}% of fresh OI"


class Cached:
    """Keeps the last good value; a failed refresh never blanks it."""

    def __init__(self, ttl, fetch):
        self.ttl, self.fetch, self.lock = ttl, fetch, threading.Lock()
        self.value = self.fetched_at = self.error = None
        self.checked = 0.0

    def _refresh(self):
        try:
            self.value, self.fetched_at, self.error = self.fetch(), datetime.now(IST).isoformat(), None
        except Exception as exc:
            self.error = f"{type(exc).__name__}"

    def get(self):
        # Stale-while-revalidate: once there is a value, an expired one is returned at once and refreshed in
        # the background, so no visitor waits for the upstream call.
        with self.lock:
            due = time.time() - self.checked >= self.ttl
            if due:
                self.checked = time.time()
                if self.value is None:
                    self._refresh()
                else:
                    threading.Thread(target=self._refresh, daemon=True).start()
            return {"data": self.value, "fetched_at": self.fetched_at, "error": self.error}


_swr_store = {}
_swr_lock = threading.Lock()


_shared, _shared_locks = {}, {}


def shared(key, ttl, request, build):
    """A large response built and compressed once per ttl seconds for all visitors, with an ETag:
    a browser that already holds the same data gets an empty 304 instead of the whole list again."""
    with _shared_locks.setdefault(key, threading.Lock()):
        hit = _shared.get(key)
        if not hit or time.time() - hit["at"] >= ttl or not hit["full"]:
            data = build()
            text = lambda d: json.dumps(d, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
            tag = 'W/"' + hashlib.md5(text({k: v for k, v in data.items() if k != "fetched_at"})).hexdigest() + '"'
            if hit and hit["tag"] == tag:
                hit["at"] = time.time()
            else:
                body = text(data)
                hit = _shared[key] = {"at": time.time(), "full": any(data.get(k) for k in ("rows", "coins", "stocks", "expiries")), "tag": tag, "body": body, "gz": gzip.compress(body, 6)}
    headers = {"ETag": hit["tag"], "Cache-Control": "private, no-cache", "Vary": "Accept-Encoding"}
    if hit["tag"] in request.headers.get("if-none-match", ""):
        return Response(status_code=304, headers=headers)
    if "gzip" in request.headers.get("accept-encoding", ""):
        return Response(hit["gz"], media_type="application/json", headers={**headers, "Content-Encoding": "gzip"})
    return Response(hit["body"], media_type="application/json", headers=headers)


def swr(key, ttl, build):
    """Serve the last good result at once and rebuild it in the background when older than ttl seconds;
    only the very first call (nothing cached yet) waits for build()."""
    with _swr_lock:
        hit = _swr_store.get(key)
        if hit and (time.time() - hit["at"] < ttl or hit["busy"]):
            return hit["val"]
        if hit:
            hit["busy"] = True

            def bg():
                try:
                    val = build()
                    with _swr_lock:
                        _swr_store[key] = {"at": time.time(), "val": val, "busy": False}
                except Exception:
                    with _swr_lock:
                        hit["busy"], hit["at"] = False, time.time() - ttl + 30  # retry in 30 s
            threading.Thread(target=bg, daemon=True).start()
            return hit["val"]
    val = build()
    with _swr_lock:
        _swr_store[key] = {"at": time.time(), "val": val, "busy": False}
    return val


def _clock_status(now):
    t = now.hour * 60 + now.minute
    if now.weekday() >= 5:
        return "Market Closed"
    if OPEN_MIN <= t < CLOSE_MIN:
        return "Market Open"
    if 9 * 60 <= t < OPEN_MIN:
        return "Pre-Open"
    return "Market Closed"


_status = Cached(30, sources.market_status)


def market_status():
    now = datetime.now(IST)
    clock = _clock_status(now)
    nse = _status.get()["data"]
    if nse and nse.get("status"):
        is_open = nse["status"].lower() == "open"
        label = ("Pre-Open" if clock == "Pre-Open" else "Market Open") if is_open else "Market Closed"
        return {"label": label, "source": "NSE", "message": nse.get("message")}
    return {"label": clock, "source": "clock", "message": None}


def _global():
    rows = []
    try:
        rows.append(sources.gift_nifty())
    except sources.SourceError:
        rows.append({"label": "GIFT Nifty", "last": None})
    for label, sym in sources.GLOBAL_SYMBOLS:
        try:
            rows.append(sources.global_index(label, sym))
        except (sources.SourceError, KeyError, IndexError, TypeError):
            rows.append({"label": label, "last": None})
    if not any(r.get("last") for r in rows):
        raise sources.SourceError("no global data")
    return rows


_global_cues = Cached(60, _global)
_fii = Cached(600, sources.fii_dii)
_preopen = Cached(60, sources.preopen)
_mstats = Cached(60, sources.market_stats)
_sector_cache = {}


@app.get("/api/live")
def live_api(request: Request, p: int = 0):  # p=1: the page's compact copy (compact.py)
    return shared("live", 2, request, lambda: {**(d := live()), "stocks": compact.pack(d["stocks"])}) if p else live()


def live():
    data = engine.live(market_status())
    if data is None:
        raise HTTPException(status_code=503, detail=engine.poll_err or "Loading NSE data — first snapshot in progress.")
    mom = trend_scan.momentum()
    from index_options import _LOTS
    lots = _LOTS["map"]  # F&O lot sizes, loaded at start with the Nifty option chain
    for s in data["stocks"]:
        s["mom"] = mom.get(s["symbol"])
        s["lot"] = lots.get(s["symbol"])
    return data


@app.get("/api/market-stats")
def market_stats_api():
    """Overall Market card: all NSE stocks traded, advances, declines, unchanged (cached 60 s)."""
    d = _mstats.get()["data"]
    if not d:
        raise HTTPException(status_code=503, detail="NSE market statistics unavailable.")
    return d


# ---- Market Bias web push (phones get it even when locked; see push.py)
@app.get("/api/push/key")
def push_key():
    return {"key": push.PUBLIC_KEY}


@app.post("/api/push/subscribe")
async def push_subscribe(request: Request):
    if not push.subscribe(await request.json(), bias=True):  # the 🔔 Bias button
        raise HTTPException(status_code=400, detail="Not a valid push subscription.")
    return {"ok": True}


@app.post("/api/push/prefs")
async def push_prefs(request: Request):
    """Set which alerts a subscription gets: {sub, bias?: bool, screens?: [m5, vwap, iorb, intraday]}."""
    body = await request.json()
    if not push.subscribe(body.get("sub"), body.get("bias"), body.get("screens")):
        raise HTTPException(status_code=400, detail="Not a valid push subscription.")
    return {"ok": True}


@app.post("/api/push/get")
async def push_get(request: Request):
    return push.prefs((await request.json()).get("endpoint")) or {}


@app.post("/api/push/unsubscribe")
async def push_unsubscribe(request: Request):
    push.unsubscribe((await request.json()).get("endpoint"))
    return {"ok": True}


@app.get("/api/context")
def context():
    import fiidii

    try:
        fii_oi = fiidii.snapshot().get("read")  # FII F&O positioning (for Market Outlook)
    except Exception:
        fii_oi = None
    return {"global": _global_cues.get(), "fii_dii": _fii.get(), "fii_oi": fii_oi}


@app.get("/api/orb")
def orb_api(request: Request, tf: int = 15, confirm: int = 1, orm: int = 60, p: int = 0):
    if p and tf in (5, 15, 30, 60) and confirm in (0, 1, 2) and orm in (5, 15, 30, 60):
        return shared(f"orb:{tf}:{confirm}:{orm}", 3, request,
                      lambda: {**(d := orb(tf, confirm, orm)), "rows": compact.pack(d.get("rows") or [])})
    return orb(tf, confirm, orm)


def orb(tf: int = 15, confirm: int = 1, orm: int = 60):
    try:
        res = engine.scan(tf, confirm if confirm in (0, 1, 2) else 1, orm)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if isinstance(res, dict) and res.get("rows"):
        import yearhl

        # 52-week high / low and % from each (today's day high / low folded in), on copies of the rows
        qs = getattr(engine, "quotes", {}) or {}  # total traded volume today (NSE quote) for the Total Volume column
        res = {**res, "rows": yearhl.levels([{**r, "high": r.get("day_high"), "low": r.get("day_low"),
                                              "volume": (qs.get(r["symbol"]) or {}).get("volume")} for r in res["rows"]])}
    return res


@app.get("/api/orb/candles")
def orb_candles(symbol: str, tf: int = 15, confirm: int = 1, orm: int = 60):
    if tf not in (5, 15, 30, 60) or orm not in (5, 15, 30, 60):
        raise HTTPException(status_code=400, detail="tf must be 5, 15, 30 or 60; orm must be 5, 15, 30 or 60")
    return engine.candles(symbol.strip().upper(), tf, confirm if confirm in (0, 1, 2) else 1, orm)


_cp_cache = [0.0, None]


@app.get("/api/candle-patterns")
def candle_patterns():
    """Intraday Scanner -> Candlestick: daily candlestick patterns on the F&O stocks (today's candle live)."""
    if _cp_cache[1] is None or time.time() - _cp_cache[0] > 30:
        data = engine.live(market_status())
        if data is None:
            raise HTTPException(status_code=503, detail=engine.poll_err or "Loading NSE data — first snapshot in progress.")
        _cp_cache[:] = [time.time(), candlepat.scan(data)]
    return _cp_cache[1]


@app.get("/api/sector")
def sector(symbol: str):
    hit = _sector_cache.get(symbol)
    if hit and time.time() - hit[0] < 8:
        return hit[1]
    try:
        data = engine.sector_detail(symbol)
        yearhl.levels(data["stocks"])
        import rotation
        rotation.add_30d(data["stocks"], engine.session)
    except sources.SourceError as exc:
        if hit:
            return {**hit[1], "stale": True}
        raise HTTPException(status_code=502, detail=f"NSE did not return constituents ({exc}).")
    _sector_cache[symbol] = (time.time(), data)
    return data


# ---- people online now: each open, visible dashboard pings every 15 s with a random browser id; the header shows
# how many were here in the last 45 s. Only the id and ping times are kept (no personal data), saved next to the DB so
# restarts keep it. Bots are left out three ways: bot / headless user agents are refused, automated browsers
# (navigator.webdriver) send no id, and an id counts only once the page has reported a real mouse move, touch or key.
import json as _json
import re as _re

from store import DB_PATH

PRESENCE_WINDOW = 24 * 3600  # how long a browser already known to be a person is remembered
PRESENCE_ONLINE = 45
_BOT_UA = _re.compile(r"bot|crawl|spider|slurp|headless|lighthouse|preview|scan|python|curl|wget|httpclient|phantom|puppeteer|playwright|selenium", _re.I)
PRESENCE_FILE = DB_PATH.parent / "presence.json"
_presence_lock = threading.Lock()
try:  # id -> [first ping, last ping, 1 once a person was seen]; older files have no third value
    _presence = {k: [float(v[0]), float(v[1]), int(v[2]) if len(v) > 2 else 0] for k, v in _json.loads(PRESENCE_FILE.read_text()).items()}
except (OSError, ValueError, AttributeError, TypeError):
    _presence = {}
_presence_saved = [0.0]


@app.get("/api/presence")
def presence(request: Request, id: str = "", h: int = 0):
    now = time.time()
    with _presence_lock:
        if 8 <= len(id) <= 64 and not _BOT_UA.search(request.headers.get("user-agent", "")):
            me = _presence.setdefault(id, [now, now, 0])
            me[1], me[2] = now, int(me[2] or h == 1)
        for k in [k for k, (_, last, _h) in _presence.items() if now - last > PRESENCE_WINDOW]:
            del _presence[k]
        if now - _presence_saved[0] > 60:  # persist at most once a minute
            _presence_saved[0] = now
            try:
                PRESENCE_FILE.parent.mkdir(parents=True, exist_ok=True)
                PRESENCE_FILE.write_text(_json.dumps(_presence))
            except OSError:
                pass
        return {"online": sum(bool(h) and now - last <= PRESENCE_ONLINE for _, last, h in _presence.values())}


_crypto = None


@app.get("/api/crypto")
def crypto(request: Request):
    """Crypto tab: top coins (OKX USDT + CoinDCX INR), categories, bias, trending, ORB."""
    global _crypto
    from crypto import CryptoData

    if _crypto is None:
        _crypto = CryptoData()
    return shared("crypto", 5, request, _crypto.snapshot)


_crypto_opt = None


@app.get("/api/crypto/options")
def crypto_options(ccy: str = "BTC"):
    """Crypto -> Options: BTC / ETH put/call ratio, max pain, DVOL / IV, expected move, skew, OI by strike."""
    global _crypto_opt
    from crypto_options import CryptoOptions

    if _crypto_opt is None:
        _crypto_opt = CryptoOptions()
    try:
        return _crypto_opt.get(ccy)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Options data unavailable ({type(exc).__name__}).")


_crypto_live = None


def _live():
    global _crypto_live
    from crypto_live import CryptoLive

    if _crypto_live is None:
        _crypto_live = CryptoLive()
    return _crypto_live


def _live_call(fn, *args):
    try:
        return fn(*args)
    except (ValueError, LookupError) as exc:
        raise HTTPException(status_code=404 if isinstance(exc, LookupError) else 400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Live data unavailable ({type(exc).__name__}).")


@app.get("/api/crypto/symbols")
def crypto_symbols():
    """Crypto -> Live Chart search: every coin with an OKX USDT market."""
    return _live_call(_live().symbols)


@app.get("/api/crypto/trending")
def crypto_trending():
    """Crypto -> CoinGecko Trending: most-searched coins in the last 24h."""
    return _live_call(_live().trending)


@app.get("/api/crypto/pools")
def crypto_pools():
    """Crypto -> DEX Pools: trending on-chain pools with a basic safety screen (GeckoTerminal)."""
    return _live_call(_live().pools)


@app.get("/api/crypto/indicators")
def crypto_indicators(symbol: str = "BTC"):
    """Crypto -> Live Chart: indicator table on 1m ... 1M timeframes for one coin (OKX candles)."""
    from crypto_live import indicator_table
    return _live_call(indicator_table, _live(), symbol)


@app.get("/api/crypto/candles")
def crypto_candles(symbol: str = "BTC", tf: str = "1m", id: str = "", before: str = ""):
    """Crypto -> Live Chart: OKX candles for one coin."""
    return _live_call(_live().candles, symbol, tf, id or None, before or None)


_stock_chart = None


def _schart():
    global _stock_chart
    from stock_chart import StockChart

    if _stock_chart is None:
        _stock_chart = StockChart()
    return _stock_chart


@app.get("/api/chart/candles")
def stock_candles(symbol: str, tf: str = "5m", before: str = ""):
    """Intraday Scanner -> Live Chart: NSE stock candles (Yahoo) on 1m ... 1M; before = older history."""
    return _live_call(_schart().candles, symbol, tf, before or None)


@app.get("/api/chart/indicators")
def stock_indicators(symbol: str):
    """Intraday Scanner -> Live Chart: indicator table on 1m ... 1M for one NSE stock."""
    return _live_call(_schart().indicators, symbol)


_index_opt = None


@app.get("/api/index-options/near")
def index_options_near(request: Request):
    """Nifty for the top cards: every expiry's summary, but the strike-by-strike chain only for the nearest one."""
    def build():
        d = index_options("NIFTY")
        return {**d, "expiries": [e if i == 0 else {k: v for k, v in e.items() if k != "chain"} for i, e in enumerate(d.get("expiries") or [])]}
    return shared("iopt:near", 5, request, build)


@app.get("/api/index-options")
def index_options(symbol: str = "NIFTY"):
    """Index Options page: Nifty option chain (NSE) -> PCR, max pain, IV, expected move, skew, chain."""
    global _index_opt
    from index_options import IndexOptions

    if _index_opt is None:
        _index_opt = IndexOptions(engine)
    try:
        return swr("iopt:" + symbol.upper(), 30, lambda: _index_opt.get(symbol))
    except LookupError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except sources.SourceError as exc:
        raise HTTPException(status_code=502, detail=f"NSE option chain unavailable ({exc}).")


def _index_oi_build():
    """Index ORB > OI Change: per index (nearest expiry), call / put OI change and OI summed over ATM ± 5 / 10 / 20
    strikes and all strikes, so the page needs ~1 KB instead of three full option chains."""
    out = {}
    for sym in ("NIFTY", "BANKNIFTY", "SENSEX"):
        try:
            d = index_options(sym)
        except HTTPException as exc:
            out[sym] = {"error": str(exc.detail)[:160]}
            continue
        e = next((x for x in d.get("expiries") or [] if x.get("chain")), None)
        lot = d.get("lot")
        if not e or not lot:
            out[sym] = {"error": "no option chain"}
            continue
        ch = e["chain"]
        i = max(0, next((j for j, r in enumerate(ch) if r["k"] == e.get("atm_strike")), 0))
        wins = {}
        for w in (5, 10, 20, 0):
            rows = ch[max(0, i - w): i + w + 1] if w else ch
            sm = lambda side, k: round(sum(float((r.get(side) or {}).get(k) or 0) for r in rows) * lot)
            wins[str(w)] = {"cc": sm("call", "oi_chg"), "pc": sm("put", "oi_chg"), "co": sm("call", "oi"), "po": sm("put", "oi"),
                            "lo": rows[0]["k"], "hi": rows[-1]["k"]}
        out[sym] = {"expiry": e.get("expiry_ist"), "w": wins}
    return {"rows": out, "at": datetime.now().astimezone().isoformat()}


@app.get("/api/index-oi")
def index_oi_api():
    return swr("index_oi", 30, _index_oi_build)


@app.get("/api/index-regime")
def index_regime_api():
    """Option Selling tab: daily / hourly trend readings for Nifty, Bank Nifty and Sensex."""
    import index_regime

    return index_regime.regime()


@app.get("/api/sector-rotation")
def sector_rotation_api():
    """Sector Heatmap -> Sector Rotation: ~3 months of daily closes per sector index."""
    import rotation

    return rotation.closes()


@app.get("/api/sector-rotation-median")
def sector_rotation_median_api():
    """Sector Heatmap -> Sector Rotation (Median stock): median % move of each sector's stocks, now vs before."""
    import rotation

    return rotation.median()


@app.get("/api/y52")
def y52_api(symbols: str = ""):
    """52-week high / low for any stock list (all stock tables): {symbol: [high, low]}; missing ones load in the background."""
    import yearhl

    syms = [x.strip().upper() for x in symbols.split(",") if x.strip()][:400]
    # + [volume vs 5 days, its date] for the Vol vs 5D column of stocks that are not in the live list
    vol = engine.vol5_last(syms)
    return {r["symbol"]: [r["y_high"], r["y_low"], *vol.get(r["symbol"], [None, None])]
            for r in yearhl.levels([{"symbol": x} for x in syms]) if r.get("y_high")}


@app.get("/api/stock-history")
def stock_history_api(symbols: str = ""):
    """Top 20 Gainers / Losers: recent daily closes for up to 60 stocks (comma-separated symbols)."""
    import rotation

    import yearhl

    syms = [x.strip().upper() for x in symbols.split(",") if x.strip()][:60]
    # 52-week high / low per stock for the Top 20 tables (the page folds in today's live high / low)
    rows = yearhl.levels([{"symbol": x} for x in syms])
    y52 = {r["symbol"]: [r["y_high"], r["y_low"]] for r in rows if r.get("y_high")}
    return {**rotation.history(syms), "session": engine.session, "y52": y52}


@app.get("/api/stock-news")
def stock_news_api(days: int = 1):
    """Stock News: company filings on NSE that can matter to a share price, newest first."""
    import stock_news
    days = days if days in (1, 3, 7) else 1
    snap = lambda: stock_news.snapshot(days)
    return snap() if stock_news._status["loading"] else swr(f"stocknews{days}", 15, snap)


@app.get("/api/channel-news")
def channel_news_api(days: int = 1):
    """Channel News: market headlines from business news channels, newest first, with a link to each story."""
    import channel_news
    days = days if days in (1, 3) else 1
    snap = lambda: channel_news.snapshot(days)
    return snap() if channel_news._status["loading"] else swr(f"channelnews{days}", 30, snap)


@app.get("/api/channel-calls")
def channel_calls_api(request: Request):
    """Broker calls printed by news channels (this computer only; always empty on the public site)."""
    import channel_calls
    import note_pdfs
    return channel_calls.snapshot() if channel_calls.ON and note_pdfs.is_local(request) else {"on": False, "items": []}


@app.get("/api/note-pdfs")
def note_pdfs_api(request: Request):
    """Strategy Notes whose PDF can be opened here (this computer only; always empty on the public site)."""
    import note_pdfs
    return {"ids": note_pdfs.available() if note_pdfs.is_local(request) else []}


@app.get("/note-pdf/{note_id}.pdf", include_in_schema=False)
def note_pdf(note_id: str, request: Request):
    import note_pdfs
    f = note_pdfs.path(note_id) if note_pdfs.is_local(request) else None
    if not f:
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(f, media_type="application/pdf", filename=f.name, content_disposition_type="inline")


@app.get("/api/policy-news")
def policy_news():
    """Policy News: government / RBI / SEBI announcements with the sector and stocks they relate to."""
    import policy

    snap = policy.snapshot  # not cached while the first load is running, so the page fills as soon as it is ready
    return snap() if policy._status["loading"] else swr("policy", 60, snap)


@app.get("/api/fii-dii")
def fii_dii_api():
    """FII / DII page: participant-wise F&O open interest (FII, DII, Pro, Client) for ~30 sessions + cash flows."""
    import fiidii

    return fiidii.snapshot(_fii.get().get("data"))


@app.get("/api/fii-deals")
def fii_deals_api(request: Request):
    """FII / DII page > Stock Deals: bulk and block deals by foreign and Indian institutions, last 31 days."""
    import fiistocks

    return shared("fii-deals", 30, request, lambda: {**(d := fiistocks.deals()), "rows": compact.pack(d["rows"])})


@app.get("/api/fii-holdings")
def fii_holdings_api(request: Request):
    """FII / DII page > Stock Holdings: FII % and DII % of each live stock from the quarterly reports."""
    import fiistocks

    with engine.lock:
        stocks = dict(engine.uni["stocks"]) if engine.uni else {}
    return shared("fii-holdings", 20, request, lambda: {**(d := fiistocks.holdings(stocks)), "rows": compact.pack(d["rows"])})


_mom = {"lock": threading.Lock(), "data": {}}
MOMENTUM = {"m30": "NIFTY200MOMENTM30", "m50": "NIFTY500MOMENTM50"}  # NSE market-watch names


@app.get("/api/momentum")
def momentum_api(idx: str = "m30"):
    if idx not in MOMENTUM:
        raise HTTPException(404, "unknown index")
    return swr("mom:" + idx, 60, lambda: _momentum_build(idx))


def _momentum_build(idx):
    """Intraday Scanner > Momentum: members of Nifty200 Momentum 30 / Nifty500 Momentum 50 with today's move
    (as on NSE's heatmap), cached for 60 s."""
    if idx not in MOMENTUM:
        raise HTTPException(404, "unknown index")
    with _mom["lock"]:
        hit = _mom["data"].get(idx)
        if hit and time.time() - hit["at"] < 60:
            return hit
        try:
            index_row, stocks = sources.constituents(MOMENTUM[idx])
        except sources.SourceError as e:
            if hit:
                return hit
            raise HTTPException(503, str(e))
        total = sum(q.get("ffmc") or 0 for q in stocks.values()) or 1
        rows = []
        for q in stocks.values():
            ltp, prev = q.get("ltp"), q.get("prev")
            chg = ltp - prev if ltp is not None and prev else None
            rows.append({**q, "chg": round(chg, 2) if chg is not None else None,
                         "pct": round(100 * chg / prev, 2) if chg is not None else None,
                         "weight": round(100 * (q.get("ffmc") or 0) / total, 2)})
        ir = index_row or {}
        out = {"at": time.time(), "idx": idx, "name": ir.get("symbol") or MOMENTUM[idx], "last": ir.get("lastPrice"),
               "chg": ir.get("change"), "pct": ir.get("pChange"), "rows": rows}
        _mom["data"][idx] = out
        return out


_oisp = {"lock": threading.Lock(), "at": 0, "data": None}


@app.get("/api/oi-change")
def oi_change_api():
    return swr("oic", 60, _oi_change_api_build)


def _oi_change_api_build():
    """Intraday Scanner > NSE > Change in OI: NSE's OI spurts for every F&O underlying (latest vs previous OI,
    volume, futures / options value), cached for 60 s."""
    with _oisp["lock"]:
        if _oisp["data"] and time.time() - _oisp["at"] < 60:
            return _oisp["data"]
        try:
            r = sources.nse.get(sources.NSE_API + "live-analysis-oi-spurts-underlyings")
        except sources.SourceError as e:
            if _oisp["data"]:
                return _oisp["data"]
            raise HTTPException(503, str(e))
        rows = [{"symbol": x.get("symbol"), "oi": x.get("latestOI"), "prev_oi": x.get("prevOI"), "chg_oi": x.get("changeInOI"),
                 "pct_oi": x.get("avgInOI"), "volume": x.get("volume"), "fut_val": x.get("futValue"), "opt_val": x.get("optValue"),
                 "total": x.get("total"), "prem_val": x.get("premValue"), "spot": x.get("underlyingValue")} for x in r.get("data") or [] if x.get("symbol")]
        contracts = {}
        try:  # NSE's contract lists (top 25 each): Rise / Slide in OI with Rise / Slide in price
            for blk in sources.nse.get(sources.NSE_API + "live-analysis-oi-spurts-contracts").get("data") or []:
                for key, items in blk.items():
                    contracts[key] = [{"symbol": x.get("symbol"), "inst": x.get("instrumentType"), "expiry": x.get("expiryDate"),
                                       "strike": x.get("strikePrice"), "opt": x.get("optionType"), "ltp": x.get("ltp"),
                                       "prev": x.get("prevClose"), "pct": x.get("pChange"), "oi": x.get("latestOI"),
                                       "prev_oi": x.get("prevOI"), "chg_oi": x.get("changeInOI"), "pct_oi": x.get("pChangeInOI"),
                                       "volume": x.get("volume"), "spot": x.get("underlyingValue")} for x in items or []]
        except sources.SourceError:
            contracts = (_oisp["data"] or {}).get("contracts") or {}
        _oisp.update(at=time.time(), data={"at": time.time(), "timestamp": r.get("timestamp"), "date": r.get("currTradingDate"),
                                           "prev_date": r.get("prevTradingDate"), "rows": rows, "contracts": contracts})
        return _oisp["data"]


_volg = {"lock": threading.Lock(), "at": 0, "data": None}


def _lakh_cr(v):
    """'91.47 L' / '106.08 Cr' / plain number -> number."""
    if isinstance(v, (int, float)):
        return v
    try:
        t = str(v).replace(",", "").strip()
        mult = 1e5 if t.endswith("L") else 1e7 if t.endswith("Cr") else 1e3 if t.endswith("K") else 1
        return float(t.rstrip("LCrK ").strip()) * mult
    except ValueError:
        return None


def _is_fund(name):
    """ETFs / mutual-fund units in NSE lists (stocks only on the Volume Gainers tab)."""
    n = f" {name or ''} ".upper()
    return any(w in n for w in (" ETF ", " ETF-", "MUTUAL FUND", " MF ", " MF-", " BEES", " FUND "))


@app.get("/api/volume-gainers")
def volume_gainers_api():
    return swr("volg", 60, _volume_gainers_api_build)


@app.get("/api/all-stocks")
def all_stocks_api():
    """Sector Heatmap > All Stocks: [symbol, company, price, % change, volume, traded crore, company size crore, is SME]."""
    import all_stocks
    try:
        return swr("allstocks", 60, all_stocks.build)
    except sources.SourceError as e:
        raise HTTPException(503, str(e))


@app.get("/api/etfs")
def etfs_api():
    """Sector Heatmap > ETF: every exchange traded fund on NSE (fields in etfs.build)."""
    import etfs
    try:
        return swr("etfs", 60, etfs.build)
    except sources.SourceError as e:
        raise HTTPException(503, str(e))


@app.get("/api/fo-volume-avg")
def fo_volume_avg_api():
    """Volume Gainers > F&O only: {symbol: [1-week, 2-week average daily volume]}; empty until the stock list has loaded."""
    return engine.fo_vol_avgs()


def _volume_gainers_api_build():
    """Intraday Scanner > NSE > Volume Gainers: NSE's volume gainers / spurts (today's volume vs the 1- and
    2-week average), cached for 60 s."""
    with _volg["lock"]:
        if _volg["data"] and time.time() - _volg["at"] < 60:
            return _volg["data"]
        try:
            r = sources.nse.get(sources.NSE_API + "live-analysis-volume-gainers")
        except sources.SourceError as e:
            if _volg["data"]:
                return _volg["data"]
            raise HTTPException(503, str(e))
        rows = [{"symbol": x.get("symbol"), "company": x.get("companyName"), "volume": _lakh_cr(x.get("volume")),
                 "avg1w": x.get("week1AvgVolume"), "x1w": x.get("week1volChange"), "avg2w": x.get("week2AvgVolume"),
                 "x2w": x.get("week2volChange"), "ltp": x.get("ltp"), "pct": x.get("pChange"), "turnover": _lakh_cr(x.get("turnover"))}
                for x in r.get("data") or [] if x.get("symbol") and not _is_fund(x.get("companyName"))]
        today = datetime.now(IST).date().isoformat()
        for x in rows:  # bonus / split today: the averages count the old, fewer shares
            acts = sources.corp_factors().get(x["symbol"])
            if acts and acts[-1][0] == today:
                for a, c in (("avg1w", "x1w"), ("avg2w", "x2w")):
                    if x[a] and x[c]:
                        x[a], x[c] = round(x[a] * acts[-1][1]), x[c] / acts[-1][1]
        _volg.update(at=time.time(), data={"at": time.time(), "timestamp": r.get("timestamp"), "rows": rows})
        return _volg["data"]


_gl = {"lock": threading.Lock(), "at": 0, "data": None}


@app.get("/api/gainers-losers")
def gainers_losers_api():
    return swr("gl", 60, _gainers_losers_api_build)


def _gainers_losers_api_build():
    """Intraday Scanner > NSE > Gainers / Losers: NSE's top gainers and losers for each group (Nifty 50, Bank Nifty,
    Nifty Next 50, securities above / below Rs 20, F&O, all), cached for 60 s."""
    with _gl["lock"]:
        if _gl["data"] and time.time() - _gl["at"] < 60:
            return _gl["data"]
        out = {"at": time.time(), "groups": [], "gainers": {}, "losers": {}, "timestamp": None}
        try:
            for side, idx in (("gainers", "gainers"), ("losers", "loosers")):
                r = sources.nse.get(sources.NSE_API + "live-analysis-variations?index=" + idx)
                out["groups"] = r.get("legends") or out["groups"]
                for key, _ in out["groups"]:
                    blk = r.get(key) or {}
                    out["timestamp"] = out["timestamp"] or blk.get("timestamp")
                    out[side][key] = [{"symbol": x.get("symbol"), "series": x.get("series"), "open": x.get("open_price"),
                                       "high": x.get("high_price"), "low": x.get("low_price"), "prev": x.get("prev_price"),
                                       "ltp": x.get("ltp"), "pct": x.get("perChange"), "volume": _lakh_cr(x.get("trade_quantity")),
                                       "turnover": _lakh_cr(x.get("turnover")), "off_high": x.get("nearWKH"), "off_low": x.get("nearWKL")}
                                      for x in blk.get("data") or [] if x.get("symbol")]
                    for x in out[side][key]:  # bonus / split: NSE's % uses the old previous close
                        p = sources.adj_prev(x["symbol"], x["prev"], x["open"] or x["ltp"])
                        if p != x["prev"] and x["ltp"]:
                            x["prev"], x["pct"] = p, round((x["ltp"] - p) / p * 100, 2)
        except sources.SourceError as e:
            if _gl["data"]:
                return _gl["data"]
            raise HTTPException(503, str(e))
        _gl.update(at=time.time(), data=out)
        return out


_ipot = {"lock": threading.Lock(), "at": 0, "data": None}


@app.get("/api/ipo-tracker")
def ipo_tracker_api():
    return swr("ipot", 300, _ipo_tracker_api_build)


def _ipo_tracker_api_build():
    """Intraday Scanner > NSE > IPO: NSE's IPO tracker (gain / loss vs issue price for IPOs listed this year,
    mainboard and SME), cached for 5 minutes."""
    def num(v):
        try:
            return float(v)
        except (TypeError, ValueError):
            return None

    with _ipot["lock"]:
        if _ipot["data"] and time.time() - _ipot["at"] < 300:
            return _ipot["data"]
        try:
            r = sources.nse.get(sources.NSE_API + "NextApi/apiClient?functionName=getIPOTrackerSummary")
        except sources.SourceError as e:
            if _ipot["data"]:
                return _ipot["data"]
            raise HTTPException(503, str(e))
        rows = []
        for x in (r.get("data") if isinstance(r, dict) else r) or []:
            try:
                listed = datetime.strptime(x.get("LISTED_ON") or "", "%d-%m-%Y").date().isoformat()
            except ValueError:
                listed = None
            rows.append({"symbol": x.get("SYMBOL"), "company": x.get("COMPANYNAME"), "board": x.get("MARKETTYPE"),
                         "listed": listed, "issue": num(x.get("ISSUE_PRICE")), "ltp": num(x.get("LTP")),
                         "gain": num(x.get("GAIN_LOSS")), "gain_pct": num(x.get("GAIN_LOSS_PER")),
                         "list_close": num(x.get("LISTED_DAY_CLOSE")) or None, "list_pct": num(x.get("LISTED_DAY_GAIN_PER"))})
        _ipot.update(at=time.time(), data={"at": time.time(), "rows": [x for x in rows if x["symbol"]]})
        return _ipot["data"]


@app.get("/api/fo-lots")
def fo_lots():
    """F&O Stocks tab: this month's lot size for every F&O symbol (NSE fo_mktlots.csv, cached 6 h)."""
    import index_options

    index_options.lot_size("NIFTY")  # loads / refreshes the whole table
    return {"lots": index_options._LOTS["map"], "at": index_options._LOTS["at"]}


_accounts = None


def _acc():
    global _accounts
    if _accounts is None:
        from accounts import Accounts
        _accounts = Accounts()
    return _accounts


def _signed_in(request: Request):
    user = _acc().user(request.headers.get("authorization"))
    if not user:
        raise HTTPException(status_code=401, detail="Sign in to use your saved journal.")
    return user


@app.get("/api/auth/config")
def auth_config():
    """Journal sign-in: the Google OAuth client id (empty = sign-in turned off)."""
    from accounts import client_id
    return {"google_client_id": client_id()}


@app.post("/api/auth/google")
async def auth_google(request: Request):
    import requests
    body = await request.json()
    try:
        return _acc().sign_in(str(body.get("credential", "")))
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=f"Could not reach Google ({type(exc).__name__}).")


@app.get("/api/auth/me")
def auth_me(request: Request):
    u = _signed_in(request)
    return {k: u[k] for k in ("email", "name", "picture")}


@app.post("/api/auth/logout")
def auth_logout(request: Request):
    _acc().sign_out(request.headers.get("authorization"))
    return {"ok": True}


@app.get("/api/journal")
def journal_get(request: Request):
    return _acc().journal(_signed_in(request)["sub"])


@app.put("/api/journal")
async def journal_put(request: Request):
    sub = _signed_in(request)["sub"]
    body = await request.json()
    try:
        return _acc().save_journal(sub, body.get("trades"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


_ipo = None


@app.get("/api/ipo/detail")
def ipo_detail_route(symbol: str, series: str = "EQ"):
    """IPO tab -> click a company: issue facts, live subscription by category, checklist."""
    from ipo import ipo_detail
    return _live_call(ipo_detail, symbol, series)


@app.get("/api/ipo/video")
def ipo_video(q: str):
    """IPO blog post -> the top YouTube result for "<company> IPO review" (embedded without autoplay)."""
    from ipo import youtube_top
    return youtube_top(q)


@app.get("/api/ipo")
def ipo():
    """Upcoming / open IPOs and recent listings (NSE mainboard + NSE SME)."""
    global _ipo
    from ipo import IpoData

    if _ipo is None:
        _ipo = IpoData()
    try:
        return swr("ipo", 60, _ipo.snapshot)
    except sources.SourceError as exc:
        raise HTTPException(status_code=502, detail=f"NSE IPO data unavailable ({exc}).")


from trend import TrendScan
from volscan import VolumeScan

trend_scan = TrendScan(engine)
vol_scan = VolumeScan()


@app.get("/api/trend")
def trend(request: Request, p: int = 0):
    """Trend Scan tab: VWAP, EMA 5/9, Supertrend, RSI, ADX/DI on 15-min and 1-hour candles."""
    if p:
        return shared("trend:p", 10, request, lambda: compact.trend(trend_scan.snapshot()))
    return shared("trend", 10, request, trend_scan.snapshot)


@app.get("/api/preopen")
def preopen():
    """Market Overview > Indian Markets: NSE pre-open session (F&O stocks + Nifty 50 estimate)."""
    return _preopen.get()


@app.get("/api/index-orb")
def index_orb_api():
    """ORB Scanner > Index ORB: Nifty 50, Bank Nifty and Sensex opening-range breakouts (5 / 15 / 30 / 60 min)
    with the pullback after the break."""
    import index_orb

    return swr("index_orb", 30, index_orb.snapshot)


@app.get("/api/ema-watch")
def ema_watch_api(symbols: str = "", tf: str = "15m"):
    """Intraday Scanner > My Watchlist: EMA 5 / 9 / 21 crossovers for the pasted symbols (NSE:SWIGGY,NSE:TVSMOTOR ...)."""
    import ema_watch

    return ema_watch.scan(symbols, tf)


def _monthly_expiry(today):
    """NSE stock F&O monthly expiry: the last Tuesday of the month (next month's once this one has passed)."""
    import calendar
    from datetime import date, timedelta as _td
    y, m = today.year, today.month
    for _ in range(2):
        last = date(y, m, calendar.monthrange(y, m)[1])
        exp = last - _td(days=(last.weekday() - 1) % 7)
        if exp >= today:
            return exp
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return exp


def _fo_events_build():
    from datetime import date, datetime as _dt
    today = _dt.now(ZoneInfo("Asia/Kolkata")).date()
    exp = _monthly_expiry(today)
    out = []

    def add(sym, d, what):
        try:
            dd = _dt.strptime(d, "%d-%b-%Y").date()
        except (TypeError, ValueError):
            return
        if today <= dd <= exp and sym:
            out.append({"symbol": sym, "date": dd.isoformat(), "what": what})
    try:
        for x in sources.nse.get(sources.NSE_API + "event-calendar") or []:
            add(x.get("symbol"), x.get("date"), (x.get("purpose") or "Board meeting").strip())
    except sources.SourceError:
        pass
    try:
        q = f"corporates-corporateActions?index=equities&from_date={today:%d-%m-%Y}&to_date={exp:%d-%m-%Y}"
        for x in sources.nse.get(sources.NSE_API + q) or []:
            add(x.get("symbol"), x.get("exDate"), "Ex-date: " + (x.get("subject") or "corporate action").strip())
    except sources.SourceError:
        pass
    out.sort(key=lambda e: (e["date"], e["symbol"]))
    return {"expiry": exp.isoformat(), "events": out, "at": time.time()}


@app.get("/api/fo-events")
def fo_events_api():
    """Option Selling: corporate events (results / board meetings, dividends, bonus, splits) from today up to the
    monthly F&O expiry, from NSE's event calendar and corporate actions. Refreshed every 6 hours."""
    return swr("fo_events", 6 * 3600, _fo_events_build)


@app.get("/api/premium-breakout")
def premium_breakout_api():
    """Intraday Scanner > Premium Breakout: Nifty / Bank Nifty CE + PE setups (premium Rs 50-100, highest OI, trigger
    +100%, targets +10 / +20) taken at 09:20, 09:30 and every 15 minutes, and which side triggered first."""
    import premium_breakout

    return premium_breakout.snapshot()


@app.get("/api/btst")
def btst_api():
    """Intraday Scanner > Premium Breakout > BTST: Nifty CE + PE nearest Rs 62.50 marked at 09:20, entry at +50%,
    stop at half, exit 09:25 next trading day; today's setup plus the history of past days."""
    import btst

    return btst.snapshot()


@app.get("/api/break945")
def break945_api():
    """Intraday Scanner > Premium Breakout > 9:45 Break: Nifty's 9:15-9:45 range, the break, and the sold option + hedge."""
    import break945

    return break945.snapshot()


@app.get("/api/volscan")
def volscan():
    """Intraday Scanner > Volume Spike: today's volume vs SMA(volume, 20) for F&O / Nifty 50 / 500 / Midcap / Smallcap."""
    return vol_scan.snapshot()


DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if DIST.exists():
    class _CachedStatic(StaticFiles):
        """Hashed build files never change under the same name: let browsers keep them a year.
        Sends the build's pre-compressed .br / .gz copy when the browser accepts it (smaller than
        compressing on the fly); Caddy leaves responses that are already encoded alone."""
        async def get_response(self, path, scope):
            accept = dict(scope["headers"]).get(b"accept-encoding", b"").decode("latin-1")
            if path and ".." not in path:
                for enc, ext in (("br", ".br"), ("gzip", ".gz")):
                    f = DIST / "assets" / (path + ext)
                    if enc in accept and f.is_file():
                        return FileResponse(f, media_type=mimetypes.guess_type(path)[0] or "application/octet-stream",
                                            headers={"Content-Encoding": enc, "Vary": "Accept-Encoding",
                                                     "Cache-Control": "public, max-age=31536000, immutable"})
            resp = await super().get_response(path, scope)
            if resp.status_code == 200:
                resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
                resp.headers["Vary"] = "Accept-Encoding"
            return resp

    app.mount("/assets", _CachedStatic(directory=DIST / "assets"), name="assets")

    def _page(path):
        html = seo.render((DIST / "index.html").read_text(encoding="utf-8"), path)
        return HTMLResponse(html, headers={"Cache-Control": "no-cache"})  # always pick up a new deploy

    for _path in seo.PAGES:  # one real URL per app page (same app, own title/description/canonical)
        app.add_api_route(_path, (lambda p=_path: _page(p)), methods=["GET"], include_in_schema=False)

    @app.get("/robots.txt", include_in_schema=False)
    def robots_txt():
        return PlainTextResponse(seo.robots())

    @app.get("/ads.txt", include_in_schema=False)
    def ads_txt():
        txt = seo.ads_txt()
        if txt is None:
            raise HTTPException(status_code=404)
        return PlainTextResponse(txt)

    @app.get("/sitemap.xml", include_in_schema=False)
    def sitemap_xml():
        return Response(seo.sitemap(datetime.fromtimestamp((DIST / "index.html").stat().st_mtime).strftime("%Y-%m-%d")),
                        media_type="application/xml")

    @app.exception_handler(StarletteHTTPException)
    async def not_found(request: Request, exc: StarletteHTTPException):
        if exc.status_code == 404 and not request.url.path.startswith("/api/"):
            return HTMLResponse(seo.NOT_FOUND, status_code=404)
        return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)

    # Root files for the phone home-screen app and notifications (service worker, manifest, icons).
    for _name in ("sw.js", "manifest.webmanifest", "icon-192.png", "icon-512.png"):
        if (DIST / _name).exists():
            app.add_api_route("/" + _name, (lambda f=DIST / _name: FileResponse(f, headers={"Cache-Control": "no-cache"})),
                              methods=["GET"], include_in_schema=False)
