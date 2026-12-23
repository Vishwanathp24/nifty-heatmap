"""Web push for Market Bias and Nifty OI Change alerts: phones get them even when locked or the app is closed.

A browser that turns on 🔔 Bias subscribes through its own push service (Apple / Google /
Mozilla) and posts the subscription here. A background thread checks every 15 s and, during
market hours, sends one push to every subscription when the Market Bias label or the Nifty OI
Change reading changes (Bullish / Neutral / Bearish). An OI Change reading must hold for about
a minute first, so a reading that flickers around the threshold doesn't send a burst of alerts. The VAPID key pair is created on first run and kept next to
the DB (never in git); subscriptions that the push service reports as gone are dropped.
"""
import base64
import json
import threading
import time

from cryptography.hazmat.primitives import serialization
from py_vapid import Vapid
from pywebpush import WebPushException, webpush

from store import DB_PATH

KEY_FILE = DB_PATH.parent / "vapid_private.pem"
SUBS_FILE = DB_PATH.parent / "push_subs.json"
SUBJECT = "https://moneymaau.com"  # contact for the push services (VAPID "sub")
CHECK_EVERY = 15

_lock = threading.Lock()
DB_PATH.parent.mkdir(parents=True, exist_ok=True)
if KEY_FILE.exists():
    _vapid = Vapid.from_file(str(KEY_FILE))
else:
    _vapid = Vapid()
    _vapid.generate_keys()
    _vapid.save_key(str(KEY_FILE))
    KEY_FILE.chmod(0o600)
PUBLIC_KEY = base64.urlsafe_b64encode(_vapid.public_key.public_bytes(
    serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)).rstrip(b"=").decode()

try:
    _subs = json.loads(SUBS_FILE.read_text())  # endpoint -> subscription
except (OSError, ValueError):
    _subs = {}


def _save():
    try:
        SUBS_FILE.write_text(json.dumps(_subs))
    except OSError:
        pass


def _send(sub, title, body, tag="nse-bias", ttl=600):
    """True if delivered or worth keeping; False when the subscription is gone."""
    try:
        webpush(sub, json.dumps({"title": title, "body": body, "tag": tag}),
                vapid_private_key=str(KEY_FILE), vapid_claims={"sub": SUBJECT},
                ttl=ttl, headers={"Urgency": "high"}, timeout=10)
    except WebPushException as exc:
        return getattr(exc.response, "status_code", None) not in (404, 410)
    except Exception:  # network trouble: keep it, try again next time
        pass
    return True


def send_all(title, body, tag="nse-bias", screen=None, ttl=600):
    """screen=None: Market Bias / OI Change alerts (subscriptions with bias on); else only subscriptions that
    picked that screener. ttl: seconds the push service keeps it for a phone that is offline."""
    with _lock:
        subs = [s for s in _subs.values() if (screen in (s.get("screens") or []) if screen else s.get("bias", True))]
    gone = [s["endpoint"] for s in subs if not _send(s, title, body, tag, ttl)]
    if gone:
        with _lock:
            for e in gone:
                _subs.pop(e, None)
            _save()


SCREENS = {"pbo": "Premium Breakout (Nifty / Bank Nifty options)", "iorb": "Index ORB",
           "orb": "ORB Scanner", "nse": "NSE (Change in OI, Volume Gainers, Gainers / Losers)", "trend": "Trending Stocks",
           "setup": "Trade Setup", "unused": "Unused Screeners",
           "ipo": "IPO reminders"}


def subscribe(sub, bias=None, screens=None):
    """Add or update a subscription. bias: Market Bias / OI alerts on or off (None = keep; a new one gets True);
    screens: the screener alerts it wants (None = keep). One with nothing left on is removed."""
    endpoint = (sub or {}).get("endpoint", "")
    keys = (sub or {}).get("keys") or {}
    if not endpoint.startswith("https://") or not keys.get("p256dh") or not keys.get("auth"):
        return False
    with _lock:
        old = _subs.get(endpoint) or {}
        rec = {"endpoint": endpoint, "keys": {"p256dh": keys["p256dh"], "auth": keys["auth"]},
               "bias": old.get("bias", True) if bias is None else bool(bias),
               "screens": [k for k in (old.get("screens") or [] if screens is None else screens) if k in SCREENS]}
        added = [k for k in rec["screens"] if k not in (old.get("screens") or [])]
        bias_on = rec["bias"] and not (old and old.get("bias", True))
        if not rec["bias"] and not rec["screens"]:
            _subs.pop(endpoint, None)
            _save()
            return True
        _subs[endpoint] = rec
        _save()
    # confirmation, so the phone shows straight away that alerts reach it
    if bias_on:
        threading.Thread(target=_send, args=(rec, "Market Bias alerts are on",
                                             "You'll get a notification when Market Bias or Nifty OI Change turns Bullish, Neutral or Bearish during market hours."),
                         daemon=True).start()
    if "ipo" in added:
        added.remove("ipo")
        threading.Thread(target=_send, args=(rec, "IPO reminders are on", "You'll get one alert as soon as an open IPO is rated Strong on checklist, "
                                             "then a reminder every 3 hours on its last two days, 10 AM to 5 PM.", "nse-ipo-on"), daemon=True).start()
    if added:
        threading.Thread(target=_send, args=(rec, "Screener alerts are on", "You'll get a notification when a new stock appears in: "
                                             + ", ".join(SCREENS[k] for k in added) + " (market hours).", "nse-scr-on"), daemon=True).start()
    return True


def prefs(endpoint):
    with _lock:
        s = _subs.get(endpoint or "")
        return {"bias": s.get("bias", True), "screens": s.get("screens") or []} if s else None


def unsubscribe(endpoint):
    with _lock:
        if _subs.pop(endpoint or "", None):
            _save()


OI_HOLD = 4  # checks (about a minute) a new OI Change reading must hold before it is sent


def start(get_bias, get_oi=None):
    """get_bias() -> (label, score, market_open); get_oi() -> (label, detail) for Nifty OI Change, or (None, "").
    Runs the change watcher in the background."""
    def loop():
        prev = oi_prev = oi_new = None
        oi_seen = 0
        while True:
            try:
                label, score, is_open = get_bias()
            except Exception:
                label, is_open = None, False
            now = time.gmtime(time.time() + 5.5 * 3600)
            at = f"{now.tm_hour:02d}:{now.tm_min:02d} IST"
            if label:
                if is_open and prev and label != prev and _subs:
                    send_all(f"Market Bias: {label} ({score:+d})", f"Changed from {prev} to {label} at {at}")
                prev = label
            if get_oi:
                try:
                    oi, detail = get_oi()
                except Exception:
                    oi, detail = None, ""
                if oi:
                    oi_seen = oi_seen + 1 if oi == oi_new else 1
                    oi_new = oi
                    if oi != oi_prev and oi_seen >= OI_HOLD:
                        if is_open and oi_prev and _subs:
                            send_all(f"Nifty OI Change: {oi}", f"Changed from {oi_prev} to {oi} at {at}{' · ' + detail if detail else ''}", tag="nse-oi")
                        oi_prev = oi
            time.sleep(CHECK_EVERY)
    threading.Thread(target=loop, name="bias-push", daemon=True).start()
