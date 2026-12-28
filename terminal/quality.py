"""Checks on daily bars before any calculation uses them. No I/O here.

A ticker whose numbers would be wrong is withheld: it appears in no page, screen or
breadth count, and the UI says why. A ticker that is only unusual is kept with a warning.
"""
import math
from collections import Counter

MIN_BARS = 3  # the fewest that give a change, a prior volume and a volatility
BIG_MOVE = 30  # one-day change, in %, worth a second look
SPLITS = (1.5, 2, 3, 4, 5, 6, 7, 8, 10, 15, 20, 25, 30, 40, 50)
SPLIT_TOLERANCE = 0.08  # room for an ordinary market move on the day of the split
ROUNDING = 0.001  # adjusted prices are rounded, so a close can sit a hair outside high-low


class DataError(Exception):
    """The data cannot support the app at all."""


def invalid_bar(bars):
    """The first bar that cannot be a real trading day, as a reason, or None."""
    previous = ""
    for b in bars:
        if b.date <= previous:
            return f"dates out of order or repeated at {b.date}"
        previous = b.date
        if not all(math.isfinite(x) and x > 0 for x in (b.open, b.high, b.low, b.close, b.volume)):
            return f"missing or zero price or volume on {b.date}"
        if (b.low > min(b.open, b.close) * (1 + ROUNDING)
                or b.high < max(b.open, b.close) * (1 - ROUNDING)):
            return f"open or close outside the day's range on {b.date}"
    return None


def split_like(old, new):
    """The split a one-day price jump looks like, such as '10-for-1', or None.

    1.5 is tried for forward splits only: a 50% one-day gain is news more often than a reverse split.
    """
    down = old / new
    for r in SPLITS:
        if abs(down / r - 1) <= SPLIT_TOLERANCE:
            return "3-for-2" if r == 1.5 else f"{r}-for-1"
        if r >= 2 and abs(1 / down / r - 1) <= SPLIT_TOLERANCE:
            return f"1-for-{r}"
    return None


def check(bars_by_symbol):
    """Return (as_of, withheld, warnings). The last two are lists of {symbol, reason}.

    as_of is the last date most tickers share, so one early or late ticker cannot move it.
    """
    withheld, warnings, candidates = [], [], {}
    for s, bars in bars_by_symbol.items():
        reason = f"only {len(bars)} daily bars" if len(bars) < MIN_BARS else invalid_bar(bars)
        if reason:
            withheld.append({"symbol": s, "reason": reason})
        else:
            candidates[s] = bars
    if not candidates:
        raise DataError("no ticker has usable data")
    ends = Counter(bars[-1].date for bars in candidates.values())
    as_of = max(ends, key=lambda d: (ends[d], d))
    # A trading day is a date that at least half of the tickers have.
    seen = Counter(b.date for bars in candidates.values() for b in bars)
    sessions = [d for d, n in seen.items() if n * 2 >= len(candidates)]

    for s, bars in candidates.items():
        end = bars[-1].date
        reason = None
        if end != as_of:
            reason = f"last price is from {end}, {'before' if end < as_of else 'after'} the {as_of} close"
        big = []
        for a, b in zip(bars, bars[1:]):
            move = (b.close / a.close - 1) * 100
            split = split_like(a.close, b.close)
            if abs(move) >= BIG_MOVE or split:
                if split and not reason:
                    reason = f"{move:+.0f}% on {b.date} looks like an unadjusted {split} split"
                big.append(f"moved {move:+.0f}% on {b.date}")
        if reason:
            withheld.append({"symbol": s, "reason": reason})
            continue
        if big:
            warnings.append({"symbol": s, "reason": "; ".join(big)})
        own = {b.date for b in bars}
        missing = sorted(d for d in sessions if bars[0].date < d < end and d not in own)
        if missing:
            warnings.append({"symbol": s, "reason": f"{len(missing)} trading day{'s' * (len(missing) > 1)} missing, "
                                                     f"latest {missing[-1]}"})
    order = {s: i for i, s in enumerate(bars_by_symbol)}
    withheld.sort(key=lambda x: order[x["symbol"]])
    return as_of, withheld, warnings
