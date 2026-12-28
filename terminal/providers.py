"""Data-provider interface and the bundled sample implementation.

Everything above this module (analytics, API, UI) sees only DataProvider, so a new
source means one new subclass and one entry in PROVIDERS.
"""
import csv
import json
from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path

SAMPLE_DIR = Path(__file__).resolve().parent.parent / "data" / "sample"


@dataclass(frozen=True)
class Instrument:
    symbol: str
    name: str
    sector: str
    kind: str  # "etf" | "stock"


@dataclass(frozen=True, slots=True)
class Bar:
    date: str  # ISO yyyy-mm-dd
    open: float
    high: float
    low: float
    close: float
    volume: int


@dataclass(frozen=True)
class MacroSeries:
    id: str  # FRED series id
    name: str
    unit: str
    frequency: str
    transform: str  # "level", or "yoy" when the display value is a 12-month % change
    points: list  # [(iso date, raw value), ...] oldest first


class DataProvider(ABC):
    name: str = ""
    synthetic: bool = False  # True -> the UI labels every page as sample data
    description: str = ""

    @abstractmethod
    def instruments(self) -> list[Instrument]:
        """The whole universe, index ETFs included."""

    @abstractmethod
    def bars(self, symbol: str) -> list[Bar]:
        """Daily bars, oldest first. KeyError if the symbol is not in the universe.

        Prices and volumes must be adjusted for splits. quality.py withholds a ticker that
        looks unadjusted, but it can only recognise a split, not repair one.
        """

    @abstractmethod
    def macro(self) -> list[MacroSeries]:
        """Macro series, each with points oldest first."""


class SampleProvider(DataProvider):
    name = "sample"
    synthetic = True
    description = "Synthetic sample data, not real market prices"

    def __init__(self, directory: Path = SAMPLE_DIR):
        self._instruments = [Instrument(**x) for x in json.loads((directory / "universe.json").read_text())]
        self._bars = {i.symbol: [] for i in self._instruments}
        with open(directory / "bars.csv", newline="") as f:
            for r in csv.DictReader(f):
                self._bars[r["symbol"]].append(Bar(
                    r["date"], float(r["open"]), float(r["high"]), float(r["low"]),
                    float(r["close"]), int(r["volume"])))
        self._macro = [MacroSeries(**x) for x in json.loads((directory / "macro.json").read_text())]

    def instruments(self):
        return self._instruments

    def bars(self, symbol):
        return self._bars[symbol]

    def macro(self):
        return self._macro


PROVIDERS = {"sample": SampleProvider}
