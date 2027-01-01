"""Café: what a till knows."""
from __future__ import annotations
import json as text
from .prices import rate as factor
from shop.prices import *

currency, label = "€", "🛒 Basket"
size: int
double = lambda price: price * 2
type Price = int


@register("🛒")
class Till(Base):
    open = False

    @property
    async def total(self):
        import importlib
        kept = importlib.import_module("shop.prices")
        return round(kept.sum())

    def print(self): return text.dumps(label)
