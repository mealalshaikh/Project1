"""عرض نصي للتقارير (للطرفية وللمراجعة السريعة)."""
from __future__ import annotations

from decimal import Decimal

from .statements import (EQUITY_COLUMNS, CashFlowStatement, ChangesInEquity,
                         FinancialPosition, IncomeStatement, Section)
from .trial_balance import TrialBalance
from .vat import VatReturn


def fmt(x: Decimal) -> str:
    return f"({abs(x):,.2f})" if x < 0 else f"{x:,.2f}"


def _row(label, amount, width=48):
    return f"  {label:<{width}} {fmt(amount):>16}"


def _section(sec: Section, total_label=None) -> list[str]:
    out = [sec.title]
    out += [_row(l.label, l.amount) for l in sec.lines]
    if total_label:
        out.append(_row(total_label, sec.total))
    return out


def render_trial_balance(tb: TrialBalance) -> str:
    out = [f"ميزان المراجعة حتى {tb.end}", "-" * 100,
           f"  {'الرمز':<6} {'الحساب':<40} {'حركة مدين':>14} {'حركة دائن':>14} {'رصيد مدين':>14} {'رصيد دائن':>14}"]
    for r in tb.rows:
        out.append(f"  {r.code:<6} {r.name_ar:<40} {fmt(r.period_debit):>14} {fmt(r.period_credit):>14}"
                   f" {fmt(r.closing_debit):>14} {fmt(r.closing_credit):>14}")
    out.append(f"  {'':<6} {'الإجمالي':<40} {fmt(tb.period_debit):>14} {fmt(tb.period_credit):>14}"
               f" {fmt(tb.total_debit):>14} {fmt(tb.total_credit):>14}")
    out.append("  متوازن ✓" if tb.is_balanced else "  غير متوازن ✗")
    return "\n".join(out)


def render_income(s: IncomeStatement) -> str:
    out = [f"قائمة الربح أو الخسارة للفترة من {s.start} إلى {s.end}", "-" * 70]
    out += _section(s.revenue, "إجمالي الإيرادات")
    out += _section(s.cost_of_revenue, "إجمالي تكلفة الإيرادات")
    out.append(_row("مجمل الربح", s.gross_profit))
    for sec in (s.selling, s.admin, s.other_income, s.other_expenses):
        if sec.lines:
            out += _section(sec, f"إجمالي {sec.title}")
    out.append(_row("الربح التشغيلي", s.operating_profit))
    out += _section(s.finance_costs)
    out.append(_row("الربح قبل الزكاة", s.profit_before_zakat))
    out += _section(s.zakat)
    out.append(_row("صافي ربح (خسارة) الفترة", s.net_profit))
    return "\n".join(out)


def render_position(p: FinancialPosition) -> str:
    out = [f"قائمة المركز المالي كما في {p.as_of}", "-" * 70]
    out += _section(p.non_current_assets, "إجمالي الأصول غير المتداولة")
    out += _section(p.current_assets, "إجمالي الأصول المتداولة")
    out.append(_row("إجمالي الأصول", p.total_assets))
    out += _section(p.equity, "إجمالي حقوق الملكية")
    out += _section(p.non_current_liabilities, "إجمالي المطلوبات غير المتداولة")
    out += _section(p.current_liabilities, "إجمالي المطلوبات المتداولة")
    out.append(_row("إجمالي المطلوبات", p.total_liabilities))
    out.append(_row("إجمالي حقوق الملكية والمطلوبات", p.total_equity + p.total_liabilities))
    out.append("  متوازنة ✓" if p.is_balanced else "  غير متوازنة ✗")
    return "\n".join(out)


def render_cash_flow(c: CashFlowStatement) -> str:
    out = [f"قائمة التدفقات النقدية (الطريقة المباشرة) من {c.start} إلى {c.end}", "-" * 70]
    for sec in (c.operating, c.investing, c.financing):
        out += _section(sec, "صافي " + sec.title)
    out.append(_row("صافي التغير في النقد", c.net_change))
    out.append(_row("النقد في بداية الفترة", c.opening_cash))
    out.append(_row("النقد في نهاية الفترة", c.closing_cash))
    out.append("  مطابقة ✓" if c.reconciles else "  غير مطابقة ✗")
    return "\n".join(out)


def render_equity(e: ChangesInEquity) -> str:
    cols = list(EQUITY_COLUMNS)
    head = "".join(f" {EQUITY_COLUMNS[c]:>17}" for c in cols) + f" {'الإجمالي':>17}"
    out = [f"قائمة التغيرات في حقوق الملكية من {e.start} إلى {e.end}", "-" * 120,
           f"  {'':<30}{head}"]
    for r in e.rows:
        out.append(f"  {r.label:<30}" + "".join(f" {fmt(r.amounts[c]):>17}" for c in cols)
                   + f" {fmt(r.total):>17}")
    return "\n".join(out)


def render_vat(v: VatReturn) -> str:
    out = [f"إقرار ضريبة القيمة المضافة من {v.start} إلى {v.end}", "-" * 100,
           f"  {'الخانة':<60} {'المبلغ':>12} {'التعديل':>12} {'الضريبة':>12}"]

    def box(b):
        return f"  {b.number:>2}. {b.label:<56} {fmt(b.amount):>12} {fmt(b.adjustment):>12} {fmt(b.vat):>12}"

    out += [box(b) for b in v.sales] + [box(v.total_sales)]
    out += [box(b) for b in v.purchases] + [box(v.total_purchases)]
    out.append(f"  13. إجمالي ضريبة الفترة الحالية{'':<38} {fmt(v.total_vat_due):>12}")
    out.append(f"  14. تصحيحات من الفترات السابقة{'':<38} {fmt(v.prior_corrections):>12}")
    out.append(f"  15. رصيد دائن مرحّل من الفترة السابقة{'':<31} {fmt(v.credit_carried_forward):>12}")
    out.append(f"  16. صافي الضريبة المستحقة (أو المستردة){'':<29} {fmt(v.net_vat_due):>12}")
    for w in v.warnings:
        out.append(f"  تنبيه: {w}")
    return "\n".join(out)
