"""نماذج الإدخال للموظف المحاسب. كل حفظ يمر عبر ledger.services لتطبيق قواعد القيد المزدوج."""
import datetime as dt
from decimal import Decimal

from django import forms
from django.utils import timezone

from ledger.models import Account, AccountType, PlannedAmount

DATE = forms.DateInput(attrs={"type": "date"}, format="%Y-%m-%d")
CASH_CODES = ["1101", "1102", "1110"]


def _accounts(**filters):
    return Account.objects.filter(is_postable=True, is_active=True, **filters).order_by("code")


class AccountChoice(forms.ModelChoiceField):
    def label_from_instance(self, obj):
        return f"{obj.code} - {obj.name_ar}"


def _money_field(label="المبلغ (ر.س)"):
    return forms.DecimalField(label=label, min_value=Decimal("0.01"), max_digits=18, decimal_places=2)


class _Base(forms.Form):
    date = forms.DateField(label="التاريخ", widget=DATE)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["date"].initial = timezone.localdate()


class ExpenseForm(_Base):
    account = AccountChoice(label="بند المصروف", queryset=Account.objects.none())
    amount = _money_field()
    vat = forms.ChoiceField(label="ضريبة القيمة المضافة", choices=[
        ("standard_exclusive", "خاضع 15% والمبلغ قبل الضريبة"),
        ("standard_inclusive", "خاضع 15% والمبلغ شامل الضريبة"),
        ("reverse_charge", "مورد خارج المملكة (احتساب عكسي)"),
        ("none", "بلا ضريبة (معفى أو خارج النطاق)"),
    ])
    paid_from = AccountChoice(label="دُفع من", queryset=Account.objects.none())
    description = forms.CharField(label="البيان", required=False, max_length=255)
    reference = forms.CharField(label="رقم الفاتورة/السند", required=False, max_length=100)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["account"].queryset = _accounts(type=AccountType.EXPENSE)
        self.fields["paid_from"].queryset = _accounts(code__in=CASH_CODES + ["2110", "2130"])
        self.fields["paid_from"].initial = Account.objects.filter(code="1101").first()


class OtherPaymentForm(_Base):
    """مدفوعات ليست مصروفاً: مسحوبات الملاك، دفعة مقدمة لمورد، مصروف مدفوع مقدماً."""
    KINDS = [
        ("3500", "مسحوبات الملاك (مصروف شخصي للملاك)"),
        ("1155", "دفعة مقدمة لمورد (قبل استلام البضاعة)"),
        ("1150", "مصروف مدفوع مقدماً عن فترة قادمة (إيجار مثلاً)"),
    ]
    kind = forms.ChoiceField(label="نوع الدفعة", choices=KINDS)
    amount = _money_field()
    vat = forms.ChoiceField(label="ضريبة القيمة المضافة", choices=[
        ("none", "بلا ضريبة"),
        ("standard_exclusive", "فاتورة ضريبية 15% والمبلغ قبل الضريبة"),
        ("standard_inclusive", "فاتورة ضريبية 15% والمبلغ شامل الضريبة"),
    ], help_text="المسحوبات الشخصية بلا ضريبة دائماً.")
    paid_from = AccountChoice(label="دُفع من", queryset=Account.objects.none())
    description = forms.CharField(label="البيان", max_length=255)
    reference = forms.CharField(label="المرجع", required=False, max_length=100)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["paid_from"].queryset = _accounts(code__in=CASH_CODES)
        self.fields["paid_from"].initial = Account.objects.filter(code="1110").first()

    def clean(self):
        d = super().clean()
        if d.get("kind") == "3500" and d.get("vat", "none") != "none":
            self.add_error("vat", "مسحوبات الملاك لا تحمل ضريبة مدخلات.")
        return d


class RevenueForm(_Base):
    account = AccountChoice(label="نوع الإيراد", queryset=Account.objects.none())
    amount = _money_field("المبلغ قبل الضريبة (ر.س)")
    vat = forms.ChoiceField(label="ضريبة القيمة المضافة", choices=[
        ("standard", "خاضع 15%"), ("zero", "نسبة صفرية"), ("exempt", "معفى"),
    ])
    received_in = AccountChoice(label="استُلم في", queryset=Account.objects.none())
    description = forms.CharField(label="البيان", max_length=255)
    reference = forms.CharField(label="رقم الفاتورة", required=False, max_length=100)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["account"].queryset = _accounts(type=AccountType.REVENUE)
        self.fields["received_in"].queryset = _accounts(code__in=CASH_CODES + ["1130"])
        self.fields["received_in"].initial = Account.objects.filter(code="1110").first()


class JournalHeaderForm(_Base):
    description = forms.CharField(label="البيان", max_length=255)
    reference = forms.CharField(label="المرجع", required=False, max_length=100)


class JournalLineForm(forms.Form):
    account = AccountChoice(label="الحساب", queryset=Account.objects.none(), required=False)
    debit = forms.DecimalField(label="مدين", required=False, min_value=0, max_digits=18, decimal_places=2)
    credit = forms.DecimalField(label="دائن", required=False, min_value=0, max_digits=18, decimal_places=2)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["account"].queryset = _accounts()


JournalLineFormSet = forms.formset_factory(JournalLineForm, extra=6, max_num=30)


class CapitalForm(_Base):
    amount = _money_field()
    to_account = AccountChoice(label="أُودع في", queryset=Account.objects.none())
    description = forms.CharField(label="البيان", initial="إيداع رأس المال", max_length=255)
    reference = forms.CharField(label="المرجع", required=False, max_length=100)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["to_account"].queryset = _accounts(code__in=CASH_CODES)
        self.fields["to_account"].initial = Account.objects.filter(code="1110").first()


class SavingsForm(_Base):
    kind = forms.ChoiceField(label="نوع الادخار", choices=[
        ("transfer", "تحويل نقدي إلى حساب الادخار البنكي"),
        ("reserve", "تجنيب احتياطي من الأرباح (بقرار الشركاء)"),
    ])
    amount = _money_field()
    description = forms.CharField(label="البيان", required=False, max_length=255)


class PlannedAmountForm(forms.Form):
    kind = forms.ChoiceField(label="النوع", choices=PlannedAmount.Kind.choices)
    account = AccountChoice(label="البند", queryset=Account.objects.none())
    year = forms.IntegerField(label="السنة", min_value=2000, max_value=2100)
    month = forms.IntegerField(label="الشهر", min_value=1, max_value=12)
    amount = forms.DecimalField(label="المبلغ المخطط (ر.س)", min_value=0, max_digits=18, decimal_places=2)
    note = forms.CharField(label="ملاحظة", required=False, max_length=255)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["account"].queryset = _accounts()
        today = timezone.localdate()
        self.fields["year"].initial = today.year
        self.fields["month"].initial = today.month


class PeriodForm(forms.Form):
    """فلتر الفترة لصفحات التقارير."""
    start = forms.DateField(label="من", widget=DATE, required=False)
    end = forms.DateField(label="إلى", widget=DATE, required=False)

    def period(self):
        today = timezone.localdate()
        start = end = None
        if self.is_valid():
            start, end = self.cleaned_data.get("start"), self.cleaned_data.get("end")
        end = end or today
        start = start or dt.date(end.year, 1, 1)
        if start > end:
            start, end = end, start
        return start, end
