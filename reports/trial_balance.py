"""ميزان المراجعة (بالأرصدة والمجاميع)."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Optional

from .models import Ledger

ZERO = Decimal("0")


@dataclass
class TrialBalanceRow:
    code: str
    name_ar: str
    opening: Decimal        # رصيد أول المدة (مدين +)
    period_debit: Decimal   # حركة مدينة خلال الفترة
    period_credit: Decimal  # حركة دائنة خلال الفترة
    closing: Decimal        # رصيد آخر المدة (مدين +)

    @property
    def closing_debit(self) -> Decimal:
        return self.closing if self.closing > 0 else ZERO

    @property
    def closing_credit(self) -> Decimal:
        return -self.closing if self.closing < 0 else ZERO


@dataclass
class TrialBalance:
    start: Optional[date]
    end: date
    rows: list[TrialBalanceRow]

    @property
    def total_debit(self) -> Decimal:
        return sum((r.closing_debit for r in self.rows), ZERO)

    @property
    def total_credit(self) -> Decimal:
        return sum((r.closing_credit for r in self.rows), ZERO)

    @property
    def period_debit(self) -> Decimal:
        return sum((r.period_debit for r in self.rows), ZERO)

    @property
    def period_credit(self) -> Decimal:
        return sum((r.period_credit for r in self.rows), ZERO)

    @property
    def is_balanced(self) -> bool:
        return (self.total_debit == self.total_credit
                and self.period_debit == self.period_credit)


def trial_balance(ledger: Ledger, end: date, start: Optional[date] = None,
                  include_zero: bool = False) -> TrialBalance:
    rows = []
    for code in sorted(ledger.accounts):
        acc = ledger.accounts[code]
        opening = ZERO
        dr = cr = ZERO
        for e in ledger.entries:
            if e.date > end:
                continue
            for l in e.lines:
                if l.account_code != code:
                    continue
                if start is not None and e.date < start:
                    opening += l.net
                else:
                    dr += l.debit
                    cr += l.credit
        closing = opening + dr - cr
        if include_zero or opening or dr or cr:
            rows.append(TrialBalanceRow(code, acc.name_ar, opening, dr, cr, closing))
    return TrialBalance(start, end, rows)
