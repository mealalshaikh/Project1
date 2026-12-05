"""القوائم المالية الأساسية الأربع وفق IFRS المعتمدة من الهيئة السعودية
للمراجعين والمحاسبين (SOCPA):

1. قائمة المركز المالي (IAS 1)
2. قائمة الربح أو الخسارة (IAS 1) - تُعرض حسب الوظيفة
3. قائمة التدفقات النقدية (IAS 7) - الطريقة المباشرة
4. قائمة التغيرات في حقوق الملكية (IAS 1)
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal
from typing import Optional

from .models import Account, Ledger

ZERO = Decimal("0")


@dataclass
class Line:
    label: str
    amount: Decimal
    code: str = ""


@dataclass
class Section:
    title: str
    lines: list[Line] = field(default_factory=list)

    @property
    def total(self) -> Decimal:
        return sum((l.amount for l in self.lines), ZERO)


def _presented(acc: Account, net_debit: Decimal) -> Decimal:
    """الرصيد بإشارة العرض: موجب لما هو طبيعي لنوع الحساب.

    الحسابات المقابلة (مثل مجمع الإهلاك) تظهر سالبة تحت مجموعتها.
    """
    base_debit = acc.type in ("asset", "expense")
    return net_debit if base_debit else -net_debit


def _section(ledger: Ledger, balances: dict, title: str, pred) -> Section:
    sec = Section(title)
    for code in sorted(ledger.accounts):
        acc = ledger.accounts[code]
        if pred(acc) and balances[code]:
            sec.lines.append(Line(acc.name_ar, _presented(acc, balances[code]), code))
    return sec


# ---------------------------------------------------------------- الربح أو الخسارة
@dataclass
class IncomeStatement:
    start: date
    end: date
    revenue: Section
    cost_of_revenue: Section
    selling: Section
    admin: Section
    other_income: Section
    other_expenses: Section
    finance_costs: Section
    zakat: Section

    @property
    def gross_profit(self) -> Decimal:
        return self.revenue.total - self.cost_of_revenue.total

    @property
    def operating_profit(self) -> Decimal:
        return (self.gross_profit - self.selling.total - self.admin.total
                + self.other_income.total - self.other_expenses.total)

    @property
    def profit_before_zakat(self) -> Decimal:
        return self.operating_profit - self.finance_costs.total

    @property
    def net_profit(self) -> Decimal:
        return self.profit_before_zakat - self.zakat.total


def income_statement(ledger: Ledger, start: date, end: date) -> IncomeStatement:
    b = ledger.balances(end, start)

    def sec(title, t, st):
        return _section(ledger, b, title, lambda a: a.type == t and a.subtype == st)

    return IncomeStatement(
        start, end,
        revenue=sec("الإيرادات", "revenue", "operating"),
        cost_of_revenue=sec("تكلفة الإيرادات", "expense", "cost_of_revenue"),
        selling=sec("مصروفات بيع وتسويق", "expense", "selling"),
        admin=sec("مصروفات عمومية وإدارية", "expense", "admin"),
        other_income=sec("إيرادات أخرى", "revenue", "other"),
        other_expenses=sec("مصروفات أخرى", "expense", "other"),
        finance_costs=sec("تكاليف تمويل", "expense", "finance"),
        zakat=sec("الزكاة", "expense", "zakat"),
    )


def _profit_between(ledger: Ledger, start: Optional[date], end: date) -> Decimal:
    b = ledger.balances(end, start)
    total = ZERO
    for code, acc in ledger.accounts.items():
        if acc.type in ("revenue", "expense"):
            total -= b[code]  # الإيراد دائن (سالب) فيصبح ربحاً موجباً
    return total


# ---------------------------------------------------------------- المركز المالي
@dataclass
class FinancialPosition:
    as_of: date
    current_assets: Section
    non_current_assets: Section
    current_liabilities: Section
    non_current_liabilities: Section
    equity: Section

    @property
    def total_assets(self) -> Decimal:
        return self.current_assets.total + self.non_current_assets.total

    @property
    def total_liabilities(self) -> Decimal:
        return self.current_liabilities.total + self.non_current_liabilities.total

    @property
    def total_equity(self) -> Decimal:
        return self.equity.total

    @property
    def is_balanced(self) -> bool:
        return self.total_assets == self.total_liabilities + self.total_equity


def financial_position(ledger: Ledger, as_of: date, fiscal_year_start: date) -> FinancialPosition:
    """المركز المالي في تاريخ معيّن.

    أرصدة الإيرادات والمصروفات غير المقفلة تُرحّل عرضاً إلى حقوق الملكية:
    ما قبل بداية السنة المالية إلى الأرباح المبقاة، وما بعدها كـ"صافي ربح الفترة".
    """
    b = ledger.balances(as_of)

    def sec(title, t, st):
        return _section(ledger, b, title, lambda a: a.type == t and a.subtype == st)

    equity = _section(ledger, b, "حقوق الملكية", lambda a: a.type == "equity")
    prior = _profit_between(ledger, None, fiscal_year_start - timedelta(days=1))
    current = _profit_between(ledger, fiscal_year_start, as_of)
    if prior:
        equity.lines.append(Line("أرباح (خسائر) سنوات سابقة غير مقفلة", prior))
    equity.lines.append(Line("صافي ربح (خسارة) الفترة", current))
    return FinancialPosition(
        as_of,
        current_assets=sec("الأصول المتداولة", "asset", "current"),
        non_current_assets=sec("الأصول غير المتداولة", "asset", "non_current"),
        current_liabilities=sec("المطلوبات المتداولة", "liability", "current"),
        non_current_liabilities=sec("المطلوبات غير المتداولة", "liability", "non_current"),
        equity=equity,
    )


# ---------------------------------------------------------------- التدفقات النقدية
@dataclass
class CashFlowStatement:
    start: date
    end: date
    opening_cash: Decimal
    closing_cash: Decimal
    operating: Section
    investing: Section
    financing: Section

    @property
    def net_change(self) -> Decimal:
        return self.operating.total + self.investing.total + self.financing.total

    @property
    def reconciles(self) -> bool:
        return self.opening_cash + self.net_change == self.closing_cash


def cash_flow_statement(ledger: Ledger, start: date, end: date) -> CashFlowStatement:
    """الطريقة المباشرة: كل حركة نقدية تُنسب إلى الحسابات المقابلة في القيد.

    مجموع السطور غير النقدية في أي قيد متوازن يساوي سالب الحركة النقدية،
    فيُنسب لكل حساب مقابل مبلغه في القيد (بإشارة معكوسة). بذلك تُنسب ضريبة
    الاحتساب العكسي (مدخلات ومخرجات) لنفسها ويصافي بعضها بعضاً.
    التحويل بين حسابين نقديين لا يظهر في القائمة.
    """
    accounts = ledger.accounts
    buckets: dict[str, dict[str, Decimal]] = {"operating": {}, "investing": {}, "financing": {}}
    for e in ledger.entries_between(start, end):
        cash_delta = sum((l.net for l in e.lines if accounts[l.account_code].is_cash), ZERO)
        if not cash_delta:
            continue
        for l in e.lines:
            acc = accounts[l.account_code]
            if acc.is_cash:
                continue
            bucket = buckets[acc.cash_flow_category]
            bucket[acc.code] = bucket.get(acc.code, ZERO) - l.net

    def build(title, key):
        sec = Section(title)
        for code in sorted(buckets[key]):
            if buckets[key][code]:
                sec.lines.append(Line(accounts[code].name_ar, buckets[key][code], code))
        return sec

    cash_codes = [c for c, a in accounts.items() if a.is_cash]
    opening = sum((ledger.balances(start - timedelta(days=1))[c] for c in cash_codes), ZERO)
    closing = sum((ledger.balances(end)[c] for c in cash_codes), ZERO)
    return CashFlowStatement(
        start, end, opening, closing,
        operating=build("التدفقات النقدية من الأنشطة التشغيلية", "operating"),
        investing=build("التدفقات النقدية من الأنشطة الاستثمارية", "investing"),
        financing=build("التدفقات النقدية من الأنشطة التمويلية", "financing"),
    )


# ---------------------------------------------------------------- التغيرات في حقوق الملكية
EQUITY_COLUMNS = {
    "share_capital": "رأس المال",
    "statutory_reserve": "الاحتياطي النظامي",
    "other_reserves": "احتياطيات أخرى",
    "retained_earnings": "الأرباح المبقاة",
}


@dataclass
class EquityRow:
    label: str
    amounts: dict[str, Decimal]

    @property
    def total(self) -> Decimal:
        return sum(self.amounts.values(), ZERO)


@dataclass
class ChangesInEquity:
    start: date
    end: date
    rows: list[EquityRow]

    @property
    def opening(self) -> EquityRow:
        return self.rows[0]

    @property
    def closing(self) -> EquityRow:
        return self.rows[-1]


def _column(acc: Account) -> str:
    if acc.subtype == "dividends":
        return "retained_earnings"
    return acc.subtype if acc.subtype in EQUITY_COLUMNS else "other_reserves"


def changes_in_equity(ledger: Ledger, start: date, end: date) -> ChangesInEquity:
    accounts = ledger.accounts

    def empty():
        return {k: ZERO for k in EQUITY_COLUMNS}

    # رصيد أول المدة
    opening = empty()
    before = ledger.balances(start - timedelta(days=1))
    for code, acc in accounts.items():
        if acc.type == "equity":
            opening[_column(acc)] += -before[code]
    opening["retained_earnings"] += _profit_between(ledger, None, start - timedelta(days=1))

    profit = empty()
    profit["retained_earnings"] = _profit_between(ledger, start, end)

    movements: dict[str, dict[str, Decimal]] = {}
    labels = {
        "capital": "زيادة (تخفيض) رأس المال",
        "dividends": "توزيعات أرباح",
        "transfer": "تحويل بين بنود حقوق الملكية",
        "other": "حركات أخرى",
    }
    for e in ledger.entries_between(start, end):
        eq_lines = [l for l in e.lines if accounts[l.account_code].type == "equity"]
        if not eq_lines:
            continue
        only_equity = len(eq_lines) == len(e.lines)
        for l in eq_lines:
            acc = accounts[l.account_code]
            if acc.subtype == "dividends":
                kind = "dividends"
            elif only_equity:
                kind = "transfer"
            elif acc.subtype == "share_capital":
                kind = "capital"
            else:
                kind = "other"
            movements.setdefault(kind, empty())[_column(acc)] += -l.net

    rows = [EquityRow("الرصيد في بداية الفترة", opening),
            EquityRow("صافي ربح (خسارة) الفترة", profit)]
    for kind in ("capital", "dividends", "transfer", "other"):
        if kind in movements:
            rows.append(EquityRow(labels[kind], movements[kind]))
    closing = empty()
    for r in rows:
        for k, v in r.amounts.items():
            closing[k] += v
    rows.append(EquityRow("الرصيد في نهاية الفترة", closing))
    return ChangesInEquity(start, end, rows)
