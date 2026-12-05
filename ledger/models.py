"""نماذج النواة المحاسبية لشركة لوكارين.

المبادئ:
- القيد المزدوج: كل قيد مرحّل يجب أن يتساوى فيه مجموع المدين مع مجموع الدائن.
- القيود المرحّلة لا تُعدَّل ولا تُحذف؛ التصحيح يكون بقيد عكسي (مسار تدقيق كامل).
- المبالغ بالريال السعودي بدقة هللتين (Decimal، لا float).
"""
from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models


class AccountType(models.TextChoices):
    ASSET = "asset", "أصول"
    LIABILITY = "liability", "التزامات"
    EQUITY = "equity", "حقوق ملكية"
    REVENUE = "revenue", "إيرادات"
    EXPENSE = "expense", "مصروفات"


# الحسابات ذات الطبيعة المدينة؛ البقية طبيعتها دائنة
DEBIT_NORMAL_TYPES = {AccountType.ASSET, AccountType.EXPENSE}


class AccountSubtype(models.TextChoices):
    CURRENT = "current", "متداول"
    NON_CURRENT = "non_current", "غير متداول"
    CONTRA = "contra", "حساب مقابل (مخصص/مجمع)"
    CAPITAL = "capital", "رأس المال"
    RESERVE = "reserve", "احتياطيات"
    RETAINED_EARNINGS = "retained_earnings", "أرباح مبقاة"
    OWNER_CURRENT = "owner_current", "جاري الشركاء"
    OPERATING = "operating", "تشغيلي"
    COST_OF_SALES = "cost_of_sales", "تكلفة المبيعات"
    FINANCE = "finance", "تمويلي"
    ZAKAT = "zakat", "زكاة"
    OTHER = "other", "أخرى"


class CashFlowCategory(models.TextChoices):
    """تصنيف الحساب في قائمة التدفقات النقدية (IAS 7)."""

    CASH = "cash", "نقد وما في حكمه"
    OPERATING = "operating", "أنشطة تشغيلية"
    INVESTING = "investing", "أنشطة استثمارية"
    FINANCING = "financing", "أنشطة تمويلية"


class ExpenseFrequency(models.TextChoices):
    DAILY = "daily", "صرف يومي (نثري ومتغير)"
    MONTHLY = "monthly", "صرف شهري (ثابت ومتكرر)"


class VatCategory(models.TextChoices):
    """فئات ضريبة القيمة المضافة وفق هيئة الزكاة والضريبة والجمارك."""

    STANDARD = "standard", "خاضع للنسبة الأساسية 15%"
    ZERO = "zero", "خاضع للنسبة الصفرية"
    EXPORT = "export", "صادرات"
    EXEMPT = "exempt", "معفى"
    IMPORT = "import", "استيراد"
    REVERSE_CHARGE = "reverse_charge", "احتساب عكسي"
    OUT_OF_SCOPE = "out_of_scope", "خارج النطاق"


class Account(models.Model):
    """حساب في دليل الحسابات. الحسابات الرئيسية (is_postable=False) للتجميع فقط."""

    code = models.CharField("رمز الحساب", max_length=10, unique=True)
    name_ar = models.CharField("اسم الحساب", max_length=150)
    name_en = models.CharField("Account name", max_length=150, blank=True)
    type = models.CharField("النوع", max_length=10, choices=AccountType.choices)
    subtype = models.CharField(
        "التصنيف الفرعي", max_length=20, choices=AccountSubtype.choices, blank=True
    )
    cash_flow = models.CharField(
        "تصنيف التدفق النقدي", max_length=10, choices=CashFlowCategory.choices, blank=True
    )
    expense_frequency = models.CharField(
        "دورية الصرف", max_length=10, choices=ExpenseFrequency.choices, blank=True
    )
    parent = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT,
        related_name="children", verbose_name="الحساب الأب",
    )
    is_postable = models.BooleanField("يقبل الترحيل", default=True)
    is_active = models.BooleanField("نشط", default=True)
    description = models.TextField("ملاحظات", blank=True)

    class Meta:
        ordering = ["code"]
        verbose_name = "حساب"
        verbose_name_plural = "دليل الحسابات"

    def __str__(self):
        return f"{self.code} - {self.name_ar}"

    @property
    def is_debit_normal(self) -> bool:
        return self.type in DEBIT_NORMAL_TYPES

    def clean(self):
        if self.parent_id and self.parent.type != self.type:
            raise ValidationError("نوع الحساب يجب أن يطابق نوع الحساب الأب.")
        if self.expense_frequency and self.type != AccountType.EXPENSE:
            raise ValidationError("دورية الصرف تخص حسابات المصروفات فقط.")


class FiscalPeriod(models.Model):
    """فترة محاسبية شهرية. لا يُسمح بالترحيل في فترة مقفلة."""

    year = models.PositiveIntegerField("السنة")
    month = models.PositiveSmallIntegerField("الشهر")
    is_closed = models.BooleanField("مقفلة", default=False)
    closed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        unique_together = [("year", "month")]
        ordering = ["year", "month"]
        verbose_name = "فترة محاسبية"
        verbose_name_plural = "الفترات المحاسبية"

    def __str__(self):
        return f"{self.year}-{self.month:02d}"


class EntrySequence(models.Model):
    """عدّاد تسلسلي لأرقام القيود لكل سنة (ترقيم متصل بلا فجوات)."""

    year = models.PositiveIntegerField(unique=True)
    last_number = models.PositiveIntegerField(default=0)


class JournalEntry(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "مسودة"
        POSTED = "posted", "مرحّل"

    number = models.CharField("رقم القيد", max_length=20, unique=True, null=True, blank=True)
    date = models.DateField("تاريخ القيد")
    description = models.CharField("البيان", max_length=255)
    reference = models.CharField("المرجع (فاتورة/سند)", max_length=100, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    reversal_of = models.OneToOneField(
        "self", null=True, blank=True, on_delete=models.PROTECT,
        related_name="reversed_by", verbose_name="قيد عكسي لـ",
    )
    is_closing = models.BooleanField("قيد إقفال", default=False)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT,
        related_name="+", verbose_name="أنشأه",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    posted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT,
        related_name="+", verbose_name="رحّله",
    )
    posted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["date", "number", "id"]
        verbose_name = "قيد يومية"
        verbose_name_plural = "قيود اليومية"

    def __str__(self):
        return f"{self.number or 'مسودة'} | {self.date} | {self.description}"

    @property
    def is_posted(self) -> bool:
        return self.status == self.Status.POSTED

    def totals(self) -> tuple[Decimal, Decimal]:
        agg = self.lines.aggregate(d=models.Sum("debit"), c=models.Sum("credit"))
        return agg["d"] or Decimal("0"), agg["c"] or Decimal("0")

    def save(self, *args, **kwargs):
        if self.pk:
            stored = JournalEntry.objects.filter(pk=self.pk).values_list("status", flat=True).first()
            if stored == self.Status.POSTED:
                raise ValidationError("لا يمكن تعديل قيد مرحّل. استخدم قيداً عكسياً.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        if self.is_posted:
            raise ValidationError("لا يمكن حذف قيد مرحّل. استخدم قيداً عكسياً.")
        return super().delete(*args, **kwargs)


class JournalLine(models.Model):
    entry = models.ForeignKey(JournalEntry, on_delete=models.CASCADE, related_name="lines")
    account = models.ForeignKey(Account, on_delete=models.PROTECT, related_name="lines")
    debit = models.DecimalField("مدين", max_digits=18, decimal_places=2, default=Decimal("0"))
    credit = models.DecimalField("دائن", max_digits=18, decimal_places=2, default=Decimal("0"))
    description = models.CharField("بيان السطر", max_length=255, blank=True)
    vat_category = models.CharField(
        "فئة ضريبة القيمة المضافة", max_length=20, choices=VatCategory.choices, blank=True
    )

    class Meta:
        ordering = ["id"]
        verbose_name = "سطر قيد"
        verbose_name_plural = "أسطر القيود"
        constraints = [
            models.CheckConstraint(
                condition=models.Q(debit__gte=0) & models.Q(credit__gte=0),
                name="journalline_non_negative",
            ),
            models.CheckConstraint(
                condition=(models.Q(debit__gt=0, credit=0) | models.Q(debit=0, credit__gt=0)),
                name="journalline_one_side_only",
            ),
        ]

    def __str__(self):
        return f"{self.account.code} مدين {self.debit} دائن {self.credit}"

    def _entry_is_posted(self) -> bool:
        return JournalEntry.objects.filter(pk=self.entry_id, status=JournalEntry.Status.POSTED).exists()

    def save(self, *args, **kwargs):
        if self._entry_is_posted():
            raise ValidationError("لا يمكن تعديل أسطر قيد مرحّل.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        if self._entry_is_posted():
            raise ValidationError("لا يمكن حذف أسطر قيد مرحّل.")
        return super().delete(*args, **kwargs)


class PlannedAmount(models.Model):
    """المبالغ المخطط لها: موازنة مصروفات/إيرادات أو مستهدف ادخار لحساب في شهر.

    هذه أرقام تخطيطية للمقارنة (الموازنة مقابل الفعلي) ولا تُرحَّل إلى دفتر الأستاذ،
    لأن المعايير الدولية لا تعترف بالمبالغ المخطط لها كأصول أو التزامات.
    """

    class Kind(models.TextChoices):
        EXPENSE_BUDGET = "expense_budget", "موازنة مصروفات"
        REVENUE_BUDGET = "revenue_budget", "موازنة إيرادات"
        SAVINGS_TARGET = "savings_target", "مستهدف ادخار"
        CAPEX = "capex", "مصروفات رأسمالية مخططة"

    kind = models.CharField("النوع", max_length=20, choices=Kind.choices)
    account = models.ForeignKey(Account, on_delete=models.PROTECT, related_name="planned_amounts")
    year = models.PositiveIntegerField("السنة")
    month = models.PositiveSmallIntegerField("الشهر")
    amount = models.DecimalField("المبلغ المخطط", max_digits=18, decimal_places=2)
    note = models.CharField("ملاحظة", max_length=255, blank=True)

    class Meta:
        unique_together = [("kind", "account", "year", "month")]
        ordering = ["year", "month", "account__code"]
        verbose_name = "مبلغ مخطط"
        verbose_name_plural = "المبالغ المخطط لها"

    def __str__(self):
        return f"{self.get_kind_display()} {self.account.code} {self.year}-{self.month:02d}: {self.amount}"
