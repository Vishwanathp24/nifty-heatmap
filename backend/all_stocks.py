"""Sector Heatmap > All Stocks: every company traded on NSE today, from NSE's "stocks traded" list (one request).
Funds (ETFs), bonds and other papers are left out: a main-board row must be in NSE's list of listed companies; SM and ST
are the SME companies. Company names come from the same list (SME: the symbol when NSE's SME list cannot be read)."""
import csv
import io
import re
from datetime import date

import requests

import policy
import sources

MAIN, SME = {"EQ", "BE", "BZ"}, {"SM", "ST"}
LISTS = {"main": "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv", "sme": "https://nsearchives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv"}
_names = {}  # list -> (day, {symbol: company})


def names(which):
    day, got = _names.get(which, (None, {}))
    if day != date.today():
        try:
            r = requests.get(LISTS[which], headers=policy.UA, timeout=15)
            r.raise_for_status()
            new = {}
            for row in csv.DictReader(io.StringIO(r.content.decode("utf-8-sig", "replace"))):
                row = {(k or "").strip().upper().replace("_", " "): (v or "") for k, v in row.items() if isinstance(v, str)}
                if row.get("SYMBOL") and row.get("NAME OF COMPANY"):
                    new[row["SYMBOL"].strip()] = re.sub(r"\s+(Ltd\.?|Limited)$", "", row["NAME OF COMPANY"].strip(), flags=re.I)
            if new:
                got = new
                _names[which] = (date.today(), got)
        except requests.RequestException:  # keep yesterday's list
            pass
    return got


def build():
    d = sources.nse.get(sources.NSE_API + "live-analysis-stocksTraded")
    main, sme, out = names("main"), names("sme"), {}
    if not main:
        raise sources.SourceError("NSE's list of companies could not be read")
    for r in (d.get("total") or {}).get("data") or []:
        # "-RE" is a right to buy shares, not a share
        sym, series, ltp, prev = r.get("symbol"), r.get("series"), r.get("lastPrice"), r.get("previousClose")
        if not ltp or not prev or re.search(r"-RE\d*$", sym or "") or not (series in SME or series in MAIN and sym in main):
            continue
        fixed = sources.adj_prev(sym, prev, ltp)  # bonus / split today
        pct = r.get("pchange") if fixed == prev and r.get("pchange") is not None else round((ltp / fixed - 1) * 100, 2)
        value = r.get("totalTradedValuecsv") or 0
        if sym in out and out[sym][5] * 1e7 >= value:
            continue
        out[sym] = [sym, main.get(sym) or sme.get(sym) or sym, ltp, pct, r.get("totalTradedVolumecsv") or 0, round(value / 1e7, 2), round(r.get("totalMarketCapcsv") or 0, 2), series in SME]
    if len(out) < 500:
        raise sources.SourceError("NSE's list of traded stocks looks incomplete")
    return {"as_of": d.get("timestamp"), "rows": sorted(out.values(), key=lambda x: -x[6])}
