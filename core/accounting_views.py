"""صفحات العمل اليومية والتقارير، مبنية على ledger (الدفتر) و reports (القوائم)."""
import datetime as dt
from decimal import Decimal

from django.contrib import messages
from django.core.exceptions import ValidationError
from django.db.models import Sum
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from django.views.decorators.http import require_POST

from ledger import services
from ledger.models import Account, AccountType, JournalEntry, PlannedAmount
from reports import (cash_flow_statement, changes_in_equity, financial_position,
                     income_statement, trial_balance, vat_return)
from reports.adapters import load_from_django
from reports.statements import EQUITY_COLUMNS

from . import accounting_forms as f

ZERO = Decimal("0.00")


def _fail(request, exc):
    msgs = exc.messages if isinstance(exc, ValidationError) else [str(exc)]
    messages.error(request, "لم يُحفظ القيد: " + "؛ ".join(msgs))


def _saved(request, entry):
    messages.success(request, f"حُفظ ورُحّل القيد {entry.number}: {entry.description}")


def _month_bounds(day):
    start = day.replace(day=1)
    nxt = dt.date(start.year + (start.month == 12), start.month % 12 + 1, 1)
    return start, nxt - dt.timedelta(days=1)


def _balance(code):
    try:
        return services.account_balance(code)
    except Exception:  # الحساب غير موجود (دليل الحسابات لم يُحمَّل)
        return ZERO


# --------------------------------------------------------------------- لوحة المعلومات
def dashboard(request):
    today = timezone.localdate()
    m_start, m_end = _month_bounds(today)
    month_exp = (services._posted_lines(m_start, m_end, exclude_closing=True)
                 .filter(account__type=AccountType.EXPENSE)
                 .aggregate(d=Sum("debit"), c=Sum("credit")))
    target = (PlannedAmount.objects.filter(kind=PlannedAmount.Kind.SAVINGS_TARGET, year=today.year)
              .aggregate(t=Sum("amount"))["t"])
    kpis = {
        "cash": sum((_balance(c) for c in f.CASH_CODES), ZERO),
        "capital": _balance(services.CAPITAL),
        "month_expenses": (month_exp["d"] or ZERO) - (month_exp["c"] or ZERO),
        "savings": _balance(services.SAVINGS_BANK) + _balance(services.CONTRACTUAL_RESERVE),
        "savings_target": target,
    }
    recent = JournalEntry.objects.filter(status="posted").order_by("-date", "-id")[:8]
    return render(request, "core/dashboard.html", {
        "active": "dashboard", "kpis": kpis, "recent": recent,
        "chart_loaded": Account.objects.exists(),
    })


# --------------------------------------------------------------------- القيود
def journal(request):
    header = f.JournalHeaderForm(request.POST or None, prefix="h")
    lines = f.JournalLineFormSet(request.POST or None, prefix="l")
    if request.method == "POST" and header.is_valid() and lines.is_valid():
        rows = [l for l in lines.cleaned_data if l.get("account")]
        try:
            entry = services.create_entry(
                header.cleaned_data["date"], header.cleaned_data["description"],
                [services.Line(r["account"], r.get("debit") or 0, r.get("credit") or 0) for r in rows],
                reference=header.cleaned_data["reference"], user=request.user)
        except (ValidationError, ValueError) as exc:
            _fail(request, exc)
        else:
            _saved(request, entry)
            return redirect("journal")
    entries = (JournalEntry.objects.filter(status="posted").prefetch_related("lines__account")
               .select_related("reversed_by").order_by("-date", "-id")[:50])
    for e in entries:
        e.is_reversed = hasattr(e, "reversed_by")
        e.can_reverse = not (e.is_reversed or e.reversal_of_id or e.is_closing)
    return render(request, "accounting/journal.html", {
        "active": "journal", "header": header, "lines": lines, "entries": entries,
        "revenue_form": f.RevenueForm(prefix="r"),
    })


@require_POST
def revenue(request):
    form = f.RevenueForm(request.POST, prefix="r")
    if form.is_valid():
        d = form.cleaned_data
        net = services.money(d["amount"])
        vat = services.money(net * services.VAT_RATE) if d["vat"] == "standard" else ZERO
        lines = [services.Line(d["received_in"], debit=net + vat),
                 services.Line(d["account"], credit=net, vat_category=d["vat"])]
        if vat:
            lines.append(services.Line("2120", credit=vat, vat_category=d["vat"]))
        try:
            entry = services.create_entry(d["date"], d["description"], lines,
                                          reference=d["reference"], user=request.user)
        except ValidationError as exc:
            _fail(request, exc)
        else:
            _saved(request, entry)
    else:
        messages.error(request, "تحقق من بيانات الإيراد: " + "؛ ".join(
            e for errs in form.errors.values() for e in errs))
    return redirect("journal")


@require_POST
def reverse(request, pk):
    entry = get_object_or_404(JournalEntry, pk=pk)
    try:
        rev = services.reverse_entry(entry, reason=request.POST.get("reason", ""), user=request.user)
    except ValidationError as exc:
        _fail(request, exc)
    else:
        messages.success(request, f"عُكس القيد {entry.number} بالقيد {rev.number}")
    return redirect("journal")


# --------------------------------------------------------------------- المصروفات
def expenses(request):
    form = f.ExpenseForm(request.POST or None)
    if request.method == "POST" and form.is_valid():
        d = form.cleaned_data
        try:
            entry = services.record_expense(
                d["date"], d["account"], d["amount"], paid_from=d["paid_from"].code,
                vat_inclusive=d["vat"] == "standard_inclusive",
                vat_category=("standard" if d["vat"].startswith("standard")
                              else "" if d["vat"] == "none" else d["vat"]),
                description=d["description"], reference=d["reference"], user=request.user)
        except ValidationError as exc:
            _fail(request, exc)
        else:
            _saved(request, entry)
            return redirect("expenses")

    period = f.PeriodForm(request.GET or None)
    start, end = period.period()
    if not request.GET or "start" not in request.GET:
        start, end = _month_bounds(timezone.localdate())
    granularity = request.GET.get("by", "day")
    granularity = granularity if granularity in ("day", "month") else "day"
    names = dict(Account.objects.values_list("code", "name_ar"))
    summary = services.expense_summary(start, end, granularity=granularity)
    rows = [{"period": p, "items": [(c, names.get(c, c), v) for c, v in items.items()],
             "total": sum(items.values(), ZERO)} for p, items in summary.items()]
    return render(request, "accounting/expenses.html", {
        "active": "expenses", "form": form, "period": period, "start": start, "end": end,
        "rows": rows, "grand_total": sum((r["total"] for r in rows), ZERO), "by": granularity,
        "other_form": f.OtherPaymentForm(prefix="o"),
    })


@require_POST
def other_payment(request):
    form = f.OtherPaymentForm(request.POST, prefix="o")
    if form.is_valid():
        d = form.cleaned_data
        amount = services.money(d["amount"])
        if d["vat"] == "standard_inclusive":
            net = services.money(amount / (1 + services.VAT_RATE))
            vat = amount - net
        elif d["vat"] == "standard_exclusive":
            net, vat = amount, services.money(amount * services.VAT_RATE)
        else:
            net, vat = amount, ZERO
        cat = "standard" if vat else ""
        lines = [services.Line(d["kind"], debit=net, vat_category=cat)]
        if vat:
            lines.append(services.Line(services.INPUT_VAT, debit=vat, vat_category=cat))
        lines.append(services.Line(d["paid_from"], credit=net + vat))
        try:
            entry = services.create_entry(d["date"], d["description"], lines,
                                          reference=d["reference"], user=request.user)
        except ValidationError as exc:
            _fail(request, exc)
        else:
            _saved(request, entry)
    else:
        messages.error(request, "تحقق من البيانات: " + "؛ ".join(
            e for errs in form.errors.values() for e in errs))
    return redirect("expenses")


# --------------------------------------------------------------------- رأس المال
def capital(request):
    form = f.CapitalForm(request.POST or None)
    if request.method == "POST" and form.is_valid():
        d = form.cleaned_data
        try:
            entry = services.record_capital_contribution(
                d["date"], d["amount"], to_account=d["to_account"].code,
                description=d["description"], reference=d["reference"], user=request.user)
        except ValidationError as exc:
            _fail(request, exc)
        else:
            _saved(request, entry)
            return redirect("capital")
    equity = [(a, services.account_balance(a)) for a in
              Account.objects.filter(type=AccountType.EQUITY, is_postable=True)]
    stmt = services.account_statement(services.CAPITAL) if Account.objects.filter(
        code=services.CAPITAL).exists() else None
    return render(request, "accounting/capital.html", {
        "active": "capital", "form": form, "equity": equity,
        "equity_total": sum((b for _, b in equity), ZERO), "stmt": stmt,
    })


# --------------------------------------------------------------------- المدخرات
def savings(request):
    form = f.SavingsForm(request.POST or None)
    if request.method == "POST" and form.is_valid():
        d = form.cleaned_data
        fn = services.transfer_to_savings if d["kind"] == "transfer" else services.appropriate_to_reserve
        kwargs = {"description": d["description"]} if d["description"] else {}
        try:
            entry = fn(d["date"], d["amount"], user=request.user, **kwargs)
        except ValidationError as exc:
            _fail(request, exc)
        else:
            _saved(request, entry)
            return redirect("savings")
    year = timezone.localdate().year
    targets = (PlannedAmount.objects.filter(kind=PlannedAmount.Kind.SAVINGS_TARGET, year=year)
               .select_related("account"))
    by_acc = {}
    for t in targets:
        by_acc.setdefault(t.account, ZERO)
        by_acc[t.account] += t.amount
    progress = []
    for acc, target in by_acc.items():
        actual = services.account_balance(acc)
        pct = int(actual / target * 100) if target else 0
        progress.append({"account": acc, "target": target, "actual": actual, "pct": pct,
                         "bar": max(0, min(pct, 100))})
    return render(request, "accounting/savings.html", {
        "active": "savings", "form": form, "year": year, "progress": progress,
        "bank_savings": _balance(services.SAVINGS_BANK),
        "reserve": _balance(services.CONTRACTUAL_RESERVE),
    })


# --------------------------------------------------------------------- الموازنة
def budget(request):
    form = f.PlannedAmountForm(request.POST or None)
    if request.method == "POST" and form.is_valid():
        d = form.cleaned_data
        obj, created = PlannedAmount.objects.update_or_create(
            kind=d["kind"], account=d["account"], year=d["year"], month=d["month"],
            defaults={"amount": d["amount"], "note": d["note"]})
        messages.success(request, ("أُضيف" if created else "حُدِّث") + f" المبلغ المخطط: {obj}")
        return redirect(f"{request.path}?year={d['year']}&month={d['month']}&kind={d['kind']}")
    today = timezone.localdate()
    try:
        year = int(request.GET.get("year", today.year))
        month = int(request.GET.get("month", today.month))
        assert 1 <= month <= 12
    except (ValueError, AssertionError):
        year, month = today.year, today.month
    kind = request.GET.get("kind", PlannedAmount.Kind.EXPENSE_BUDGET)
    if kind not in PlannedAmount.Kind.values:
        kind = PlannedAmount.Kind.EXPENSE_BUDGET
    rows = services.budget_vs_actual(year, month, kind)
    return render(request, "accounting/budget.html", {
        "active": "budget", "form": form, "rows": rows, "year": year, "month": month,
        "kind": kind, "kinds": PlannedAmount.Kind.choices, "months": range(1, 13),
        "totals": {k: sum((r[k] for r in rows), ZERO) for k in ("planned", "actual", "variance")},
    })


# --------------------------------------------------------------------- دليل الحسابات
def accounts(request):
    balances = {r.code: r for r in services.trial_balance()}
    rows = []
    for a in Account.objects.all():
        tb = balances.get(a.code)
        rows.append({"a": a, "balance": services.account_balance(a) if not a.is_postable or tb else ZERO,
                     "depth": len(a.code) if len(a.code) <= 2 else 3})
    return render(request, "accounting/accounts.html", {"active": "accounts", "rows": rows})


def account_detail(request, code):
    account = get_object_or_404(Account, code=code)
    period = f.PeriodForm(request.GET or None)
    start, end = period.period()
    stmt = services.account_statement(account, start=start, end=end)
    return render(request, "accounting/account_detail.html", {
        "active": "accounts", "stmt": stmt, "period": period, "start": start, "end": end})


# --------------------------------------------------------------------- القوائم المالية
REPORTS = {
    "trial-balance": "ميزان المراجعة",
    "balance-sheet": "قائمة المركز المالي",
    "income-statement": "قائمة الربح أو الخسارة",
    "cash-flows": "قائمة التدفقات النقدية",
    "equity-changes": "قائمة التغيرات في حقوق الملكية",
    "vat-return": "إقرار ضريبة القيمة المضافة",
}


def report(request, slug):
    period = f.PeriodForm(request.GET or None)
    start, end = period.period()
    ledger = load_from_django()
    ctx = {"active": slug, "slug": slug, "title": REPORTS[slug], "period": period,
           "start": start, "end": end, "start_s": start.isoformat(), "end_s": end.isoformat()}
    if slug == "trial-balance":
        ctx["tb"] = trial_balance(ledger, end, start)
    elif slug == "balance-sheet":
        p = ctx["p"] = financial_position(ledger, end, dt.date(end.year, 1, 1))
        ctx["equity_and_liabilities"] = p.total_equity + p.total_liabilities
    elif slug == "income-statement":
        s = ctx["s"] = income_statement(ledger, start, end)
        ctx["extra_sections"] = [x for x in (s.selling, s.admin, s.other_income, s.other_expenses)
                                 if x.lines]
    elif slug == "cash-flows":
        ctx["c"] = cash_flow_statement(ledger, start, end)
    elif slug == "equity-changes":
        e = changes_in_equity(ledger, start, end)
        ctx["columns"] = list(EQUITY_COLUMNS.values())
        ctx["erows"] = [{"label": r.label, "cells": [r.amounts[k] for k in EQUITY_COLUMNS],
                         "total": r.total} for r in e.rows]
    elif slug == "vat-return":
        ctx["v"] = vat_return(ledger, start, end)
    return render(request, f"accounting/report_{slug.replace('-', '_')}.html", ctx)
