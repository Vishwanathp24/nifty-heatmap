"""Smaller answers for the big lists (Trending Stocks, ORB, live prices). Rows are sent as columns, so each field name is
sent once and similar values sit together (they compress much better). lib.js `unpackRows` rebuilds the exact same rows."""


def pack(rows):
    """List of dicts -> {k: names, v: columns, n: rows that are None, m: {column: rows without that field}}; nested dicts
    the same way. Any other list is returned unchanged."""
    if not any(rows) or not all(r is None or isinstance(r, dict) for r in rows):
        return rows
    keys = list(dict.fromkeys(k for r in rows if r for k in r))
    out = {"k": keys, "v": [pack([r.get(k) if r else None for r in rows]) for k in keys], "l": len(rows)}
    none = [i for i, r in enumerate(rows) if r is None]
    if none:
        out["n"] = none
    missing = {j: m for j, k in enumerate(keys) if (m := [i for i, r in enumerate(rows) if r is not None and k not in r])}
    if missing:
        out["m"] = missing
    return out


def _deltas(values):
    out, last = [], 0
    for v in values:
        if v is None:
            out.append(None)
        else:
            v = round(v * 10)
            out.append(v - last)
            last = v
    return out


def pack_steps(steps, times):
    """One stock's replayed candles [time, 15m, 60m, 30m] (each 0 or [code, RSI, ADX]) -> [index into times, then per
    timeframe: codes (-1 = same as the one before, null = no candle), RSI and ADX as changes in tenths]."""
    t = [s[0] for s in steps]
    if t not in times:
        times.append(t)
    out = [times.index(t)]
    for tf in range(1, max(map(len, steps), default=1)):
        cells = [s[tf] or None for s in steps]
        codes, last = [], None
        for c in cells:
            code = c[0] if c else None
            codes.append(-1 if code is not None and code == last else code)
            last = code
        out += [codes, _deltas([c and c[1] for c in cells]), _deltas([c and c[2] for c in cells])]
    return out


def trend(data):
    times = []
    rows = [{**r, "steps": pack_steps(r["steps"], times)} if r.get("steps") else r for r in data["rows"]]
    return {**data, "rows": pack(rows), "times": times}
