"""خدمات النواة المحاسبية: إنشاء القيود وترحيلها وعكسها، والأرصدة وميزان المراجعة،
والعمليات الجاهزة (رأس المال، الادخار، المصروفات اليومية والشهرية)، والموازنة مقابل الفعلي.

كل كتابة في الدفتر تمر من هنا حتى تُطبَّق قواعد القيد المزدوج دائماً.
"""
from __future__ import annotations

import datetime as dt
from collections import OrderedDict
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from typing import Iterable

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Q, Sum
from django.db.models.functions import TruncDay, TruncMonth
from django.utils import timezone

from .chart import DEFAULT_CHART
from .models import (
    Account,
    AccountType,
    EntrySequence,
    ExpenseFrequency,
    FiscalPeriod,
    JournalEntry,
    JournalLine,
    PlannedAmount,
    VatCategory,
)

ZERO = Decimal("0.00")
CENT = Decimal("0.01")
VAT_RATE = Decimal("0.15")  # النسبة الأساسية في المملكة منذ يوليو 2020

# حسابات النظام المستخدمة في العمليات الجاهزة
CASH = "1101"
PETTY_CASH = "1102"
BANK = "1110"
SAVINGS_BANK = "1120"
INPUT_VAT = "1160"
OUTPUT_VAT = "2120"
SUPPLIER_ADVANCES = "1155"
PREPAID = "1150"
OWNER_CURRENT = "3500"
CAPITAL = "3100"
CONTRACTUAL_RESERVE = "3300"
RETAINED_EARNINGS = "3400"


def money(value) -> Decimal:
    """تحويل إلى Decimal بدقة هللتين. يرفض float لتجنّب أخطاء التقريب."""
    if isinstance(value, float):
        raise TypeError("استخدم Decimal أو نصاً للمبالغ، لا float.")
    return Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class Line:
    """سطر قيد عند الإنشاء: رمز الحساب ومبلغ مدين أو دائن."""

    account: str
    debit: Decimal | str | int = 0
    credit: Decimal | str | int = 0
    description: str = ""
    vat_category: str = ""


# ---------------------------------------------------------------------------
# دليل الحسابات
# ---------------------------------------------------------------------------

@transaction.atomic
def load_default_chart() -> int:
    """تحميل دليل الحسابات الافتراضي (آمن للتكرار: يحدّث الموجود ولا يكرره)."""
    created = 0
    for code, name_ar, name_en, type_, subtype, cf, parent_code, postable, freq, note in DEFAULT_CHART:
        parent = Account.objects.get(code=parent_code) if parent_code else None
        _, was_created = Account.objects.update_or_create(
            code=code,
            defaults=dict(
                name_ar=name_ar, name_en=name_en, type=type_, subtype=subtype, cash_flow=cf,
                parent=parent, is_postable=postable, expense_frequency=freq, description=note,
            ),
        )
        created += was_created
    return created


# ---------------------------------------------------------------------------
# القيود
# ---------------------------------------------------------------------------

def _resolve_account(code_or_account) -> Account:
    if isinstance(code_or_account, Account):
        return code_or_account
    try:
        return Account.objects.get(code=code_or_account)
    except Account.DoesNotExist:
        raise ValidationError(f"الحساب {code_or_account} غير موجود في دليل الحسابات.")


def _check_period_open(date: dt.date) -> None:
    if FiscalPeriod.objects.filter(year=date.year, month=date.month, is_closed=True).exists():
        raise ValidationError(f"الفترة {date.year}-{date.month:02d} مقفلة؛ لا يمكن الترحيل فيها.")


def validate_lines(lines: Iterable[Line]) -> list[tuple[Account, Decimal, Decimal, Line]]:
    """قواعد القيد المزدوج. ترجع الأسطر بعد التحقق أو ترفع ValidationError."""
    resolved = []
    errors = []
    for i, ln in enumerate(lines, start=1):
        debit, credit = money(ln.debit or 0), money(ln.credit or 0)
        if debit < 0 or credit < 0:
            errors.append(f"السطر {i}: المبالغ السالبة غير مسموحة.")
        if (debit > 0) == (credit > 0):
            errors.append(f"السطر {i}: يجب أن يكون السطر مديناً أو دائناً فقط، وبمبلغ أكبر من صفر.")
        account = _resolve_account(ln.account)
        if not account.is_postable:
            errors.append(f"السطر {i}: الحساب {account} حساب رئيسي لا يقبل الترحيل.")
        if not account.is_active:
            errors.append(f"السطر {i}: الحساب {account} موقوف.")
        if ln.vat_category and ln.vat_category not in VatCategory.values:
            errors.append(f"السطر {i}: فئة ضريبة غير معروفة {ln.vat_category}.")
        resolved.append((account, debit, credit, ln))
    if len(resolved) < 2:
        errors.append("القيد المزدوج يحتاج سطرين على الأقل.")
    total_d = sum((d for _, d, _, _ in resolved), ZERO)
    total_c = sum((c for _, _, c, _ in resolved), ZERO)
    if total_d != total_c:
        errors.append(f"القيد غير متوازن: المدين {total_d} ≠ الدائن {total_c}.")
    if errors:
        raise ValidationError(errors)
    return resolved


def _next_number(year: int) -> str:
    seq, _ = EntrySequence.objects.select_for_update().get_or_create(year=year)
    seq.last_number += 1
    seq.save(update_fields=["last_number"])
    return f"JE-{year}-{seq.last_number:05d}"


@transaction.atomic
def create_entry(date: dt.date, description: str, lines: Iterable[Line], *, reference: str = "",
                 user=None, post: bool = True, reversal_of: JournalEntry | None = None,
                 is_closing: bool = False) -> JournalEntry:
    """إنشاء قيد (ويُرحَّل افتراضياً). القيد غير المتوازن يُرفض حتى كمسودة."""
    resolved = validate_lines(list(lines))
    entry = JournalEntry.objects.create(
        date=date, description=description, reference=reference, created_by=user,
        reversal_of=reversal_of, is_closing=is_closing,
    )
    JournalLine.objects.bulk_create([
        JournalLine(entry=entry, account=acc, debit=d, credit=c,
                    description=ln.description, vat_category=ln.vat_category)
        for acc, d, c, ln in resolved
    ])
    if post:
        entry = post_entry(entry, user=user)
    return entry


@transaction.atomic
def post_entry(entry: JournalEntry, user=None) -> JournalEntry:
    """ترحيل مسودة بعد إعادة التحقق؛ بعدها يصبح القيد غير قابل للتعديل."""
    entry = JournalEntry.objects.select_for_update().get(pk=entry.pk)
    if entry.is_posted:
        raise ValidationError("القيد مرحّل مسبقاً.")
    validate_lines(
        Line(l.account, l.debit, l.credit, l.description, l.vat_category) for l in entry.lines.all()
    )
    _check_period_open(entry.date)
    entry.number = _next_number(entry.date.year)
    entry.status = JournalEntry.Status.POSTED
    entry.posted_by = user
    entry.posted_at = timezone.now()
    entry.save()
    return entry


@transaction.atomic
def reverse_entry(entry: JournalEntry, date: dt.date | None = None, *, reason: str = "",
                  user=None) -> JournalEntry:
    """تصحيح قيد مرحّل بقيد عكسي (يبادل المدين والدائن)."""
    if not entry.is_posted:
        raise ValidationError("المسودة تُعدَّل أو تُحذف مباشرة؛ العكس للقيود المرحّلة فقط.")
    if JournalEntry.objects.filter(reversal_of=entry).exists():
        raise ValidationError("هذا القيد معكوس مسبقاً.")
    if entry.reversal_of_id:
        raise ValidationError("لا يُعكس القيد العكسي؛ أنشئ قيداً صحيحاً جديداً.")
    lines = [
        Line(l.account, debit=l.credit, credit=l.debit, description=l.description,
             vat_category=l.vat_category)
        for l in entry.lines.all()
    ]
    desc = f"عكس القيد {entry.number}" + (f": {reason}" if reason else "")
    return create_entry(date or timezone.localdate(), desc, lines, reference=entry.number or "",
                        user=user, reversal_of=entry)


# ---------------------------------------------------------------------------
# الأرصدة وميزان المراجعة
# ---------------------------------------------------------------------------

def _posted_lines(start: dt.date | None = None, end: dt.date | None = None, *,
                  exclude_closing: bool = False):
    qs = JournalLine.objects.filter(entry__status=JournalEntry.Status.POSTED)
    if start:
        qs = qs.filter(entry__date__gte=start)
    if end:
        qs = qs.filter(entry__date__lte=end)
    if exclude_closing:
        qs = qs.exclude(entry__is_closing=True)
    return qs


def _signed(account: Account, debit: Decimal, credit: Decimal) -> Decimal:
    """الرصيد بحسب طبيعة الحساب (موجب = في اتجاه طبيعته)."""
    return (debit - credit) if account.is_debit_normal else (credit - debit)


def account_balance(code_or_account, *, start=None, end=None) -> Decimal:
    """رصيد حساب (أو حساب رئيسي مع فروعه) حسب طبيعته."""
    account = _resolve_account(code_or_account)
    agg = _posted_lines(start, end).filter(
        Q(account=account) | Q(account__code__startswith=account.code, account__type=account.type)
    ).aggregate(d=Sum("debit"), c=Sum("credit"))
    return _signed(account, agg["d"] or ZERO, agg["c"] or ZERO)


@dataclass
class TrialBalanceRow:
    code: str
    name_ar: str
    type: str
    debit: Decimal
    credit: Decimal


def trial_balance(end: dt.date | None = None, *, start: dt.date | None = None) -> list[TrialBalanceRow]:
    """ميزان المراجعة بالأرصدة. مجموع المدين = مجموع الدائن دائماً."""
    rows = (
        _posted_lines(start, end)
        .values("account__code", "account__name_ar", "account__type")
        .annotate(d=Sum("debit"), c=Sum("credit"))
        .order_by("account__code")
    )
    result = []
    for r in rows:
        net = (r["d"] or ZERO) - (r["c"] or ZERO)
        if net == 0:
            continue
        result.append(TrialBalanceRow(
            r["account__code"], r["account__name_ar"], r["account__type"],
            debit=net if net > 0 else ZERO, credit=-net if net < 0 else ZERO,
        ))
    return result


def account_statement(code_or_account, *, start=None, end=None) -> dict:
    """كشف حساب: الرصيد الافتتاحي والحركات مع الرصيد الجاري."""
    account = _resolve_account(code_or_account)
    opening = ZERO
    if start:
        opening = account_balance(account, end=start - dt.timedelta(days=1))
    running = opening
    movements = []
    for l in _posted_lines(start, end).filter(account=account).select_related("entry").order_by(
            "entry__date", "entry__number", "id"):
        running += _signed(account, l.debit, l.credit)
        movements.append(dict(date=l.entry.date, number=l.entry.number,
                              description=l.description or l.entry.description,
                              debit=l.debit, credit=l.credit, balance=running))
    return dict(account=account, opening=opening, movements=movements, closing=running)


# ---------------------------------------------------------------------------
# عمليات جاهزة للموظف المختص
# ---------------------------------------------------------------------------

def record_capital_contribution(date, amount, *, to_account=BANK, description="إيداع رأس المال",
                                reference="", user=None) -> JournalEntry:
    """من حـ/ البنك  إلى حـ/ رأس المال."""
    amount = money(amount)
    return create_entry(date, description, [
        Line(to_account, debit=amount), Line(CAPITAL, credit=amount),
    ], reference=reference, user=user)


def transfer_to_savings(date, amount, *, from_account=BANK, description="تحويل إلى حساب الادخار",
                        reference="", user=None) -> JournalEntry:
    """المبالغ المدخرة: من حـ/ البنك - الادخار  إلى حـ/ البنك - الجاري."""
    amount = money(amount)
    return create_entry(date, description, [
        Line(SAVINGS_BANK, debit=amount), Line(from_account, credit=amount),
    ], reference=reference, user=user)


def appropriate_to_reserve(date, amount, *, description="تجنيب احتياطي اتفاقي بقرار الشركاء",
                           reference="", user=None) -> JournalEntry:
    """تجنيب جزء من الأرباح المبقاة كاحتياطي (ادخار محاسبي داخل حقوق الملكية)."""
    amount = money(amount)
    return create_entry(date, description, [
        Line(RETAINED_EARNINGS, debit=amount), Line(CONTRACTUAL_RESERVE, credit=amount),
    ], reference=reference, user=user)


def record_expense(date, expense_account, amount, *, paid_from=CASH, vat_inclusive=False,
                   vat_category: str = "", description="", reference="", user=None) -> JournalEntry:
    """تسجيل مصروف (يومي أو شهري) مع ضريبة المدخلات عند الحاجة.

    - vat_category=standard: تُحتسب ضريبة 15%. إن كان vat_inclusive=True فالمبلغ شامل الضريبة.
    - paid_from: حساب الدفع (الصندوق، العهدة النثرية، البنك) أو 2110/2130 للشراء الآجل/المستحق.
    """
    account = _resolve_account(expense_account)
    if account.type != AccountType.EXPENSE:
        raise ValidationError(f"{account} ليس حساب مصروفات.")
    amount = money(amount)
    if vat_category == VatCategory.STANDARD:
        if vat_inclusive:
            net = money(amount / (1 + VAT_RATE))
            vat = amount - net
        else:
            net, vat = amount, money(amount * VAT_RATE)
    elif vat_category == VatCategory.REVERSE_CHARGE:
        # خدمة من مورد غير مقيم: تُدفع بلا ضريبة، والمنشأة تحتسبها مخرجات ومدخلات معاً (أثرها الصافي صفر)
        net, vat = amount, money(amount * VAT_RATE)
        return create_entry(date, description or account.name_ar, [
            Line(account, debit=net, vat_category=vat_category),
            Line(INPUT_VAT, debit=vat),
            Line(paid_from, credit=net),
            Line(OUTPUT_VAT, credit=vat),
        ], reference=reference, user=user)
    else:
        net, vat = amount, ZERO
    lines = [Line(account, debit=net, vat_category=vat_category)]
    if vat:
        lines.append(Line(INPUT_VAT, debit=vat, vat_category=vat_category))
    lines.append(Line(paid_from, credit=net + vat))
    return create_entry(date, description or account.name_ar, lines, reference=reference, user=user)


# ---------------------------------------------------------------------------
# تقارير المصروفات والموازنة
# ---------------------------------------------------------------------------

def expense_summary(start: dt.date, end: dt.date, *, granularity: str = "month",
                    frequency: str | None = None) -> "OrderedDict[dt.date, dict[str, Decimal]]":
    """إجمالي المصروفات لكل يوم أو شهر ولكل حساب.

    granularity: "day" أو "month". frequency: daily/monthly لتصفية نوع الصرف.
    """
    if granularity not in ("day", "month"):
        raise ValueError("granularity يجب أن يكون day أو month")
    trunc = TruncDay if granularity == "day" else TruncMonth
    qs = _posted_lines(start, end, exclude_closing=True).filter(account__type=AccountType.EXPENSE)
    if frequency:
        if frequency not in ExpenseFrequency.values:
            raise ValueError("frequency يجب أن يكون daily أو monthly")
        qs = qs.filter(account__expense_frequency=frequency)
    rows = (qs.annotate(period=trunc("entry__date")).values("period", "account__code")
            .annotate(d=Sum("debit"), c=Sum("credit")).order_by("period", "account__code"))
    out: OrderedDict = OrderedDict()
    for r in rows:
        period = r["period"].date() if isinstance(r["period"], dt.datetime) else r["period"]
        bucket = out.setdefault(period, {})
        bucket[r["account__code"]] = (r["d"] or ZERO) - (r["c"] or ZERO)
    return out


def budget_vs_actual(year: int, month: int, kind: str = PlannedAmount.Kind.EXPENSE_BUDGET) -> list[dict]:
    """مقارنة المبالغ المخطط لها بالفعلي لشهر. الفرق الموجب = تحت الموازنة/لم يتحقق المستهدف."""
    start = dt.date(year, month, 1)
    end = (dt.date(year + (month == 12), month % 12 + 1, 1) - dt.timedelta(days=1))
    result = []
    for p in PlannedAmount.objects.filter(kind=kind, year=year, month=month).select_related("account"):
        lines = _posted_lines(start, end, exclude_closing=True).filter(account=p.account)
        agg = lines.aggregate(d=Sum("debit"), c=Sum("credit"))
        actual = _signed(p.account, agg["d"] or ZERO, agg["c"] or ZERO)
        result.append(dict(account=p.account.code, name_ar=p.account.name_ar, planned=p.amount,
                           actual=actual, variance=p.amount - actual))
    return result


# ---------------------------------------------------------------------------
# الإقفال
# ---------------------------------------------------------------------------

def close_period(year: int, month: int) -> FiscalPeriod:
    period, _ = FiscalPeriod.objects.get_or_create(year=year, month=month)
    period.is_closed = True
    period.closed_at = timezone.now()
    period.save()
    return period


@transaction.atomic
def close_fiscal_year(year: int, *, user=None) -> JournalEntry | None:
    """قيد إقفال الإيرادات والمصروفات في الأرباح المبقاة بتاريخ 31 ديسمبر.

    [افتراض] السنة المالية ميلادية (يناير-ديسمبر).
    """
    if JournalEntry.objects.filter(is_closing=True, date__year=year,
                                   status=JournalEntry.Status.POSTED,
                                   reversed_by__isnull=True).exists():
        raise ValidationError(f"السنة {year} مقفلة مسبقاً.")
    start, end = dt.date(year, 1, 1), dt.date(year, 12, 31)
    rows = (_posted_lines(start, end)
            .filter(account__type__in=[AccountType.REVENUE, AccountType.EXPENSE])
            .values("account__code").annotate(d=Sum("debit"), c=Sum("credit")))
    lines, net_credit = [], ZERO
    for r in rows:
        net = (r["d"] or ZERO) - (r["c"] or ZERO)  # موجب = رصيد مدين
        if net > 0:
            lines.append(Line(r["account__code"], credit=net))
        elif net < 0:
            lines.append(Line(r["account__code"], debit=-net))
        net_credit -= net
    if not lines:
        return None
    if net_credit > 0:  # ربح
        lines.append(Line(RETAINED_EARNINGS, credit=net_credit))
    elif net_credit < 0:  # خسارة
        lines.append(Line(RETAINED_EARNINGS, debit=-net_credit))
    return create_entry(end, f"قيد إقفال السنة المالية {year}", lines, user=user, is_closing=True)
