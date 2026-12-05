"""طبقة الربط بين تطبيق Django ledger/ ووحدة التقارير.

تعتمد على أسماء الحقول فقط (duck typing)، فيمكن تمرير كائنات Django
أو أي كائنات مشابهة. الاستيراد من Django يحدث داخل load_from_django فقط.
"""
from __future__ import annotations

from collections import OrderedDict
from typing import Iterable, Optional

from .models import Account, JournalEntry, JournalLine, Ledger

# مطابقة التصنيفات الفرعية في ledger/ مع تصنيفات التقارير.
# (افتراض) "reserve" = الاحتياطي النظامي، و"owner_current" (جاري الشركاء)
# يظهر ضمن الاحتياطيات الأخرى، و"operating" في المصروفات = عمومية وإدارية.
EQUITY_SUBTYPES = {
    "capital": "share_capital",
    "reserve": "statutory_reserve",
    "retained_earnings": "retained_earnings",
    "owner_current": "other_reserves",
}
EXPENSE_SUBTYPES = {
    "cost_of_sales": "cost_of_revenue",
    "operating": "admin",
    "selling": "selling",
    "finance": "finance",
    "zakat": "zakat",
    "other": "other",
}
VAT_CATEGORIES = {
    "standard": "standard",
    "zero": "zero_rated",
    "export": "export",
    "exempt": "exempt",
    "import": "import_customs",
    "reverse_charge": "reverse_charge",
    "out_of_scope": None,
}
DEFAULT_VAT_ACCOUNTS = {"1160": "input", "2120": "output"}


def _subtype(acc) -> tuple[str, bool]:
    """(التصنيف الفرعي للتقارير، هل الحساب مقابل)."""
    t, st = acc.type, acc.subtype or ""
    contra = st == "contra"
    if contra:
        parent = getattr(acc, "parent", None)
        st = parent.subtype if parent is not None and parent.subtype != "contra" else ""
    if t in ("asset", "liability"):
        return (st if st in ("current", "non_current") else "non_current" if contra else "current"), contra
    if t == "equity":
        return EQUITY_SUBTYPES.get(st, "other_reserves"), contra
    if t == "revenue":
        return ("other" if st == "other" else "operating"), contra
    return EXPENSE_SUBTYPES.get(st, "admin"), contra


def convert_account(acc, vat_accounts: dict[str, str] = DEFAULT_VAT_ACCOUNTS) -> Account:
    subtype, contra = _subtype(acc)
    cf = acc.cash_flow or None
    return Account(
        code=str(acc.code), name_ar=acc.name_ar, type=acc.type, subtype=subtype,
        is_cash=(cf == "cash"), contra=contra,
        cash_flow=None if cf in (None, "", "cash") else cf,
        vat_role=vat_accounts.get(str(acc.code)),
    )


def convert_lines(lines: Iterable) -> list[JournalEntry]:
    """تجميع سطور القيود في قيود. يُستبعد غير المرحّل وقيود الإقفال،
    لأن التقارير ترحّل أرصدة الإيرادات والمصروفات إلى حقوق الملكية عرضاً."""
    entries: "OrderedDict[object, JournalEntry]" = OrderedDict()
    for l in lines:
        e = l.entry
        if getattr(e, "status", "posted") != "posted" or getattr(e, "is_closing", False):
            continue
        if e.id not in entries:
            entries[e.id] = JournalEntry(str(getattr(e, "number", e.id)), e.date,
                                         e.description or "")
        entries[e.id].lines.append(JournalLine(
            str(l.account.code), debit=l.debit, credit=l.credit,
            description=l.description or "",
            vat_category=VAT_CATEGORIES.get(l.vat_category) if l.vat_category else None))
    return sorted(entries.values(), key=lambda x: x.date)


def build_ledger(accounts: Iterable, lines: Iterable,
                 vat_accounts: Optional[dict[str, str]] = None) -> Ledger:
    vat_accounts = DEFAULT_VAT_ACCOUNTS if vat_accounts is None else vat_accounts
    return Ledger([convert_account(a, vat_accounts) for a in accounts], convert_lines(lines))


def load_from_django(vat_accounts: Optional[dict[str, str]] = None) -> Ledger:
    """قراءة دليل الحسابات والقيود المرحّلة من تطبيق ledger/."""
    from ledger.models import Account as DjAccount, JournalLine as DjLine  # noqa: WPS433

    accounts = DjAccount.objects.select_related("parent").all()
    lines = (DjLine.objects.select_related("entry", "account")
             .filter(entry__status="posted", entry__is_closing=False)
             .order_by("entry__date", "entry__id", "id"))
    return build_ledger(accounts, lines, vat_accounts)
