# Café
from typing import overload
symbol: str

class Money:
    amount: int
    @overload
    def add(self, other: int) -> Money: ...
    @overload
    def add(self, other: str) -> Money: ...

async def send(money: Money) -> None: ...
