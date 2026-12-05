"""ضريبة القيمة المضافة (15%) وإقرار الضريبة حسب نموذج هيئة الزكاة والضريبة
والجمارك (ZATCA).

طريقة العمل:
- سطور الإيراد (المبيعات) وسطور المشتريات (مصروف أو أصل) تحمل vat_category
  وتمثل المبلغ الصافي قبل الضريبة.
- سطور الضريبة تُقيد على حساب له vat_role = "output" (ضريبة مخرجات مستحقة)
  أو "input" (ضريبة مدخلات قابلة للاسترداد).
- الإقرار يجمع الصافي والضريبة لكل خانة، ويقارن الضريبة المقيدة بـ 15% من
  الصافي ويُظهر أي فرق كتنبيه.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Optional

from .models import (JournalEntry, JournalLine, Ledger, money,
                     VAT_PURCHASE_CATEGORIES, VAT_SALES_CATEGORIES)

ZERO = Decimal("0")
VAT_RATE = Decimal("0.15")
# الحد المسموح لتصحيح أخطاء الفترات السابقة داخل الإقرار (خانة 14)
# افتراض: 5,000 ريال صافي الفرق، وما زاد يُقدَّم عنه إقرار معدّل.
PRIOR_CORRECTION_LIMIT = Decimal("5000")


def vat_on(net) -> Decimal:
    """الضريبة على مبلغ صافٍ."""
    return money(Decimal(str(net)) * VAT_RATE)


def split_gross(gross) -> tuple[Decimal, Decimal]:
    """فصل مبلغ شامل الضريبة إلى (صافي، ضريبة)."""
    gross = money(gross)
    net = money(gross / (1 + VAT_RATE))
    return net, gross - net


# الخانات بترتيب نموذج الإقرار
SALES_BOXES = {
    "standard": (1, "المبيعات الخاضعة للنسبة الأساسية"),
    "citizen_services": (2, "المبيعات للمواطنين (خدمات صحية خاصة / تعليم أهلي)"),
    "zero_rated": (3, "المبيعات المحلية الخاضعة للنسبة الصفرية"),
    "export": (4, "الصادرات"),
    "exempt": (5, "المبيعات المعفاة"),
}
PURCHASE_BOXES = {
    "standard": (7, "المشتريات الخاضعة للنسبة الأساسية"),
    "import_customs": (8, "الاستيرادات الخاضعة لضريبة مدفوعة في الجمارك"),
    "reverse_charge": (9, "الاستيرادات الخاضعة للضريبة بآلية الاحتساب العكسي"),
    "zero_rated": (10, "المشتريات الخاضعة للنسبة الصفرية"),
    "exempt": (11, "المشتريات المعفاة"),
}
TAXABLE_SALES = ("standard", "citizen_services")
TAXABLE_PURCHASES = ("standard", "import_customs", "reverse_charge")


@dataclass
class VatBox:
    number: int
    label: str
    amount: Decimal = ZERO       # المبلغ (ريال)
    adjustment: Decimal = ZERO   # التعديلات (إشعارات دائنة/مدينة)
    vat: Decimal = ZERO          # مبلغ الضريبة


@dataclass
class VatReturn:
    start: date
    end: date
    sales: list[VatBox]
    purchases: list[VatBox]
    prior_corrections: Decimal = ZERO      # خانة 14
    credit_carried_forward: Decimal = ZERO  # خانة 15
    warnings: list[str] = field(default_factory=list)

    @property
    def total_sales(self) -> VatBox:  # خانة 6
        return VatBox(6, "إجمالي المبيعات",
                      sum((b.amount for b in self.sales), ZERO),
                      sum((b.adjustment for b in self.sales), ZERO),
                      sum((b.vat for b in self.sales), ZERO))

    @property
    def total_purchases(self) -> VatBox:  # خانة 12
        return VatBox(12, "إجمالي المشتريات",
                      sum((b.amount for b in self.purchases), ZERO),
                      sum((b.adjustment for b in self.purchases), ZERO),
                      sum((b.vat for b in self.purchases), ZERO))

    @property
    def reverse_charge_output(self) -> Decimal:
        """ضريبة الاحتساب العكسي المستحقة على المنشأة (تُضاف للمخرجات)."""
        return next(b.vat for b in self.purchases if b.number == 9)

    @property
    def total_vat_due(self) -> Decimal:  # خانة 13
        return (self.total_sales.vat + self.reverse_charge_output
                - self.total_purchases.vat)

    @property
    def net_vat_due(self) -> Decimal:  # خانة 16 (سالب = رصيد دائن للمنشأة)
        return self.total_vat_due + self.prior_corrections - self.credit_carried_forward


def vat_return(ledger: Ledger, start: date, end: date,
               prior_corrections=ZERO, credit_carried_forward=ZERO) -> VatReturn:
    accounts = ledger.accounts
    sales = {k: VatBox(*SALES_BOXES[k]) for k in SALES_BOXES}
    purchases = {k: VatBox(*PURCHASE_BOXES[k]) for k in PURCHASE_BOXES}
    warnings: list[str] = []

    for e in ledger.entries_between(start, end):
        out_vat = sum((-l.net for l in e.lines
                       if accounts[l.account_code].vat_role == "output"), ZERO)
        in_vat = sum((l.net for l in e.lines
                      if accounts[l.account_code].vat_role == "input"), ZERO)
        sale_base = {k: ZERO for k in SALES_BOXES}
        purch_base = {k: ZERO for k in PURCHASE_BOXES}
        for l in e.lines:
            if not l.vat_category:
                continue
            acc = accounts[l.account_code]
            if acc.type == "revenue":
                if l.vat_category not in VAT_SALES_CATEGORIES:
                    warnings.append(f"{e.entry_id}: فئة ضريبة مبيعات غير معروفة {l.vat_category}")
                    continue
                sale_base[l.vat_category] += -l.net
            else:
                if l.vat_category not in VAT_PURCHASE_CATEGORIES:
                    warnings.append(f"{e.entry_id}: فئة ضريبة مشتريات غير معروفة {l.vat_category}")
                    continue
                purch_base[l.vat_category] += l.net

        for k, base in sale_base.items():
            if not base:
                continue
            target = "adjustment" if base < 0 else "amount"
            setattr(sales[k], target, getattr(sales[k], target) + base)
        for k, base in purch_base.items():
            if not base:
                continue
            target = "adjustment" if base < 0 else "amount"
            setattr(purchases[k], target, getattr(purchases[k], target) + base)

        # ضريبة المخرجات تُنسب لخانات المبيعات الخاضعة نسبياً
        _assign(out_vat - _reverse_charge_vat(purch_base),
                sale_base, TAXABLE_SALES, sales, e.entry_id, warnings, "مخرجات")
        _assign(in_vat, purch_base, TAXABLE_PURCHASES, purchases, e.entry_id,
                warnings, "مدخلات")

    prior = money(prior_corrections)
    if abs(prior) > PRIOR_CORRECTION_LIMIT:
        warnings.append("تصحيحات الفترات السابقة تتجاوز 5,000 ريال: يلزم تقديم إقرار معدّل للفترة الأصلية")
    return VatReturn(start, end, list(sales.values()), list(purchases.values()),
                     prior, money(credit_carried_forward), warnings)


def _reverse_charge_vat(purch_base) -> Decimal:
    """في الاحتساب العكسي تُقيَّد الضريبة مخرجات ومدخلات معاً في نفس القيد.

    نستبعد ضريبة المخرجات المقابلة لها من خانات المبيعات لأنها تُحسب
    من خانة 9 (انظر VatReturn.reverse_charge_output).
    """
    base = purch_base.get("reverse_charge", ZERO)
    return vat_on(base) if base else ZERO


def _assign(vat_amount, bases, taxable, boxes, entry_id, warnings, side):
    if not vat_amount:
        return
    taxable_base = sum((bases[k] for k in taxable), ZERO)
    if not taxable_base:
        warnings.append(f"{entry_id}: ضريبة {side} {vat_amount} بلا مبلغ خاضع في القيد")
        return
    expected = vat_on(taxable_base)
    if abs(expected - vat_amount) > Decimal("0.05"):
        warnings.append(
            f"{entry_id}: ضريبة {side} المقيدة {vat_amount} تختلف عن 15% من الصافي ({expected})")
    allocated = ZERO
    keys = [k for k in taxable if bases[k]]
    for i, k in enumerate(keys):
        share = vat_amount - allocated if i == len(keys) - 1 else money(
            vat_amount * bases[k] / taxable_base)
        allocated += share
        boxes[k].vat += share


# ---------------------------------------------------------------- أدوات إنشاء القيود
def sale_entry(entry_id: str, on: date, description: str, net, revenue_code: str,
               receivable_code: str, output_vat_code: str,
               category: str = "standard") -> JournalEntry:
    """قيد فاتورة مبيعات: من ح/ العميل أو النقدية إلى ح/ الإيراد وح/ ضريبة المخرجات."""
    net = money(net)
    vat = vat_on(net) if category in TAXABLE_SALES else ZERO
    lines = [JournalLine(receivable_code, debit=net + vat, description=description),
             JournalLine(revenue_code, credit=net, description=description,
                         vat_category=category)]
    if vat:
        lines.append(JournalLine(output_vat_code, credit=vat, description="ضريبة مخرجات"))
    return JournalEntry(entry_id, on, description, lines)


def purchase_entry(entry_id: str, on: date, description: str, net, expense_code: str,
                   payable_code: str, input_vat_code: str,
                   category: str = "standard",
                   output_vat_code: Optional[str] = None) -> JournalEntry:
    """قيد فاتورة مشتريات. للاحتساب العكسي يلزم output_vat_code."""
    net = money(net)
    vat = vat_on(net) if category in TAXABLE_PURCHASES else ZERO
    lines = [JournalLine(expense_code, debit=net, description=description,
                         vat_category=category)]
    if category == "reverse_charge":
        if not output_vat_code:
            raise ValueError("الاحتساب العكسي يحتاج حساب ضريبة المخرجات")
        lines += [JournalLine(input_vat_code, debit=vat, description="ضريبة مدخلات - احتساب عكسي"),
                  JournalLine(output_vat_code, credit=vat, description="ضريبة مخرجات - احتساب عكسي"),
                  JournalLine(payable_code, credit=net, description=description)]
    else:
        if vat:
            lines.append(JournalLine(input_vat_code, debit=vat, description="ضريبة مدخلات"))
        lines.append(JournalLine(payable_code, credit=net + vat, description=description))
    return JournalEntry(entry_id, on, description, lines)
