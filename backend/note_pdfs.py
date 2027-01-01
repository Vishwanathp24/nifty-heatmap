"""Learning > Strategy Notes: opens the owner's own copies of the 55 PDFs in the browser, on this computer only.

The PDFs are CA Kaushal Somani's work, so they are never copied into the project or served to the public site:
requests that came through a proxy or tunnel are refused, and the server has no such folder. There the notes link
to the original post instead.
"""
import os
from pathlib import Path

FOLDER = Path(os.environ.get("NOTES_PDF_DIR") or Path.home() / "Documents/trading/untitled folder")
FILES = dict(x.split(" ", 1) for x in """54850 F O Tax Checklist|54851 Trading Rules Card|54852 Capital Plan|54858 Office Trader Kit|54859 Morning Checklist|54853 Swing Strategy|54854 30 Day Beginner Plan|54860 Buyer vs Seller|54855 Crude Wednesday Setup|54856 3 Bucket Profit Plan|54857 Scam Check|54815 Inside Candle Strategy|54816 Expiry Strategy|54817 Option Chain Strategy|54774 Bias Strategy|54775 Floor Strategy|54776 Pivot Strategy|54777 Box Strategy|54778 Lunch Strategy|54779 Bounce Strategy|54780 Flip Strategy|54781 Streak Strategy|54782 Whale Strategy|54783 Size Strategy|54623 Gap Strategy|54660 1015 Strategy|54661 200 EMA Strategy|54662 Sector Strategy|54663 VIX Strategy|54664 Delta Strategy|54665 Fibo Strategy|54666 Weekly Strategy|54651 Sweep Strategy|54652 FVG Strategy|54653 Third Candle Strategy|54654 Equal High Strategy|54655 Stop Loss Hunt Strategy|54656 Dip Strategy|54657 News Candle Strategy|54658 Demand Zone Strategy|54647 915 Strategy|54648 Level Strategy|54649 Red Candle Strategy|54650 Trend Strategy|54640 BTST Strategy|54641 Gap Down Strategy|54642 Triple Strategy|54643 Night Nifty|54624 280 Williams R Strategy|54625 Scalping Strategy|54626 VWAP Strategy|54627 5 EMA Strategy|54628 Straddle Strategy|54629 4 Stocks Strategy""".split("|"))
# Strategy #53 came as a file, not a channel post: id = its strategy number
FILES["53"] = "945 Strategy"


def is_local(request) -> bool:
    h = request.headers
    forwarded = any(k in h for k in ("x-forwarded-for", "x-forwarded-proto", "x-real-ip", "cf-connecting-ip"))
    return not forwarded and h.get("host", "").split(":")[0] in ("127.0.0.1", "localhost")


def path(note_id: str):
    name = FILES.get(note_id)
    f = FOLDER / f"{name} PDF.pdf" if name else None
    return f if f and f.is_file() else None


def available() -> list[int]:
    return [int(i) for i in FILES if path(i)]
