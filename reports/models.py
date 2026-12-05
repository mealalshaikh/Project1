"""نماذج البيانات الأساسية التي تعتمد عليها التقارير.

هذه نماذج مؤقتة ومستقلة. عندما تكتمل النواة المحاسبية (الحسابات والقيود)
يُكتفى بطبقة ربط تحوّل نماذجها إلى هذه البنى دون تغيير منطق التقارير.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Iterable, Optional

CENT = Decimal("0.01")

ACCOUNT_TYPES = ("asset", "liability", "equity", "revenue", "expense")

# التصنيف الفرعي يحدد موقع الحساب في القوائم
ASSET_SUBTYPES = ("current", "non_current")
LIABILITY_SUBTYPES = ("current", "non_current")
EQUITY_SUBTYPES = ("share_capital", "statutory_reserve", "other_reserves",
                   "retained_earnings", "dividends")
REVENUE_SUBTYPES = ("operating", "other")
EXPENSE_SUBTYPES = ("cost_of_revenue", "selling", "admin", "other",
                    "finance", "zakat")

CASH_FLOW_CATEGORIES = ("operating", "investing", "financing")

# فئات ضريبة القيمة المضافة حسب إقرار هيئة الزكاة والضريبة والجمارك
VAT_SALES_CATEGORIES = ("standard", "citizen_services", "zero_rated",
                        "export", "exempt")
VAT_PURCHASE_CATEGORIES = ("standard", "import_customs", "reverse_charge",
                           "zero_rated", "exempt")
VAT_ROLES = ("output", "input")  # حساب ضريبة مخرجات / مدخلات


def money(value) -> Decimal:
    """تحويل أي رقم إلى Decimal بهللتين مع التقريب المعتاد (نصف للأعلى)."""
    return Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class Account:
    code: str
    name_ar: str
    type: str
    subtype: str = ""
    is_cash: bool = False          # نقد وما في حكمه
    contra: bool = False           # حساب مقابل، مثل مجمع الإهلاك
    cash_flow: Optional[str] = None  # تجاوز التصنيف الافتراضي في قائمة التدفقات
    vat_role: Optional[str] = None   # output / input لحسابات الضريبة

    def __post_init__(self):
        if self.type not in ACCOUNT_TYPES:
            raise ValueError(f"نوع حساب غير معروف {self.type!r} للحساب {self.code}")
        if self.cash_flow and self.cash_flow not in CASH_FLOW_CATEGORIES:
            raise ValueError(f"تصنيف تدفق نقدي غير معروف للحساب {self.code}")
        if self.vat_role and self.vat_role not in VAT_ROLES:
            raise ValueError(f"دور ضريبي غير معروف للحساب {self.code}")

    @property
    def debit_normal(self) -> bool:
        """هل الرصيد الطبيعي للحساب مدين؟"""
        normal = self.type in ("asset", "expense") or self.subtype == "dividends"
        return not normal if self.contra else normal

    @property
    def cash_flow_category(self) -> str:
        if self.cash_flow:
            return self.cash_flow
        if self.type == "asset" and self.subtype == "non_current":
            return "investing"
        if self.type == "equity":
            return "financing"
        if self.type == "liability" and self.subtype == "non_current":
            return "financing"
        return "operating"


@dataclass(frozen=True)
class JournalLine:
    account_code: str
    debit: Decimal = Decimal("0")
    credit: Decimal = Decimal("0")
    description: str = ""
    # على سطور الإيراد أو الشراء فقط: فئة الضريبة للمبلغ الصافي
    vat_category: Optional[str] = None

    def __post_init__(self):
        object.__setattr__(self, "debit", money(self.debit))
        object.__setattr__(self, "credit", money(self.credit))
        if self.debit < 0 or self.credit < 0:
            raise ValueError("لا يُقبل مبلغ سالب في المدين أو الدائن")
        if self.debit and self.credit:
            raise ValueError("السطر الواحد إما مدين أو دائن")

    @property
    def net(self) -> Decimal:
        """مدين موجب، دائن سالب."""
        return self.debit - self.credit


@dataclass
class JournalEntry:
    entry_id: str
    date: date
    description: str
    lines: list[JournalLine] = field(default_factory=list)

    def validate(self, accounts: dict[str, Account]) -> None:
        if len(self.lines) < 2:
            raise ValueError(f"القيد {self.entry_id} يحتاج سطرين على الأقل")
        for line in self.lines:
            if line.account_code not in accounts:
                raise ValueError(f"القيد {self.entry_id}: حساب غير معرّف {line.account_code}")
        total_dr = sum((l.debit for l in self.lines), Decimal("0"))
        total_cr = sum((l.credit for l in self.lines), Decimal("0"))
        if total_dr != total_cr:
            raise ValueError(
                f"القيد {self.entry_id} غير متوازن: مدين {total_dr} دائن {total_cr}")


class Ledger:
    """دفتر أستاذ بسيط: دليل حسابات + قيود متوازنة."""

    def __init__(self, accounts: Iterable[Account], entries: Iterable[JournalEntry] = ()):
        self.accounts: dict[str, Account] = {}
        for acc in accounts:
            if acc.code in self.accounts:
                raise ValueError(f"رمز حساب مكرر {acc.code}")
            self.accounts[acc.code] = acc
        self.entries: list[JournalEntry] = []
        for e in entries:
            self.post(e)

    def post(self, entry: JournalEntry) -> None:
        entry.validate(self.accounts)
        self.entries.append(entry)

    def entries_between(self, start: Optional[date], end: date) -> list[JournalEntry]:
        return [e for e in self.entries
                if (start is None or e.date >= start) and e.date <= end]

    def balances(self, end: date, start: Optional[date] = None) -> dict[str, Decimal]:
        """صافي الحركة (مدين - دائن) لكل حساب بين التاريخين شاملين."""
        result = {code: Decimal("0") for code in self.accounts}
        for e in self.entries_between(start, end):
            for l in e.lines:
                result[l.account_code] += l.net
        return result
