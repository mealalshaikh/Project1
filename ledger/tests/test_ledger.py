import datetime as dt
from decimal import Decimal as D

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.test import TestCase

from ledger import services as s
from ledger.chart import DEFAULT_CHART
from ledger.models import Account, JournalEntry, JournalLine, PlannedAmount
from ledger.services import Line

DAY = dt.date(2026, 1, 15)


class ChartTests(TestCase):
    def setUp(self):
        s.load_default_chart()

    def test_chart_loads_and_is_idempotent(self):
        self.assertEqual(Account.objects.count(), len(DEFAULT_CHART))
        self.assertEqual(s.load_default_chart(), 0)

    def test_children_share_parent_type_and_codes_unique(self):
        for acc in Account.objects.exclude(parent=None):
            self.assertEqual(acc.type, acc.parent.type, acc.code)
            self.assertTrue(acc.code.startswith(acc.parent.code), acc.code)

    def test_required_accounts_exist(self):
        for code in ["3100", "3300", "3400", "1120", "1102", "1160", "2120", "2160", "2210"]:
            self.assertTrue(Account.objects.filter(code=code, is_postable=True).exists(), code)
        self.assertTrue(Account.objects.filter(expense_frequency="daily").exists())
        self.assertTrue(Account.objects.filter(expense_frequency="monthly").exists())


class DoubleEntryTests(TestCase):
    def setUp(self):
        s.load_default_chart()

    def test_balanced_entry_posts_with_sequential_number(self):
        e1 = s.record_capital_contribution(DAY, "100000")
        e2 = s.record_capital_contribution(DAY, "5000")
        self.assertEqual(e1.number, "JE-2026-00001")
        self.assertEqual(e2.number, "JE-2026-00002")
        self.assertEqual(e1.totals(), (D("100000.00"), D("100000.00")))
        self.assertEqual(s.account_balance("3100"), D("105000.00"))
        self.assertEqual(s.account_balance("1110"), D("105000.00"))

    def test_unbalanced_entry_rejected_and_nothing_saved(self):
        with self.assertRaises(ValidationError):
            s.create_entry(DAY, "خطأ", [Line("1101", debit="100"), Line("3100", credit="90")])
        self.assertEqual(JournalEntry.objects.count(), 0)

    def test_line_rules(self):
        cases = [
            [Line("1101", debit="100")],                                          # سطر واحد
            [Line("1101", debit="100", credit="100"), Line("3100", credit="0")],  # طرفان
            [Line("1101", debit="-5"), Line("3100", credit="-5")],                # سالب
            [Line("11", debit="10"), Line("3100", credit="10")],                  # حساب رئيسي
            [Line("9999", debit="10"), Line("3100", credit="10")],                # غير موجود
        ]
        for lines in cases:
            with self.assertRaises(ValidationError):
                s.create_entry(DAY, "x", lines)

    def test_float_rejected(self):
        with self.assertRaises(TypeError):
            s.money(0.1)

    def test_db_constraint_blocks_two_sided_line(self):
        e = JournalEntry.objects.create(date=DAY, description="مسودة")
        with self.assertRaises(IntegrityError), transaction.atomic():
            JournalLine.objects.create(entry=e, account=Account.objects.get(code="1101"),
                                       debit=D("1"), credit=D("1"))

    def test_posted_entry_is_immutable(self):
        e = s.record_capital_contribution(DAY, "1000")
        e.description = "تعديل"
        with self.assertRaises(ValidationError):
            e.save()
        with self.assertRaises(ValidationError):
            e.delete()
        line = e.lines.first()
        line.debit = D("5")
        with self.assertRaises(ValidationError):
            line.save()

    def test_reversal(self):
        e = s.record_capital_contribution(DAY, "1000")
        r = s.reverse_entry(e, DAY, reason="خطأ في المبلغ")
        self.assertEqual(r.reversal_of, e)
        self.assertEqual(s.account_balance("3100"), D("0"))
        with self.assertRaises(ValidationError):
            s.reverse_entry(e, DAY)
        with self.assertRaises(ValidationError):
            s.reverse_entry(r, DAY)

    def test_closed_period_blocks_posting(self):
        s.close_period(2026, 1)
        with self.assertRaises(ValidationError):
            s.record_capital_contribution(DAY, "1000")
        s.record_capital_contribution(dt.date(2026, 2, 1), "1000")

    def test_draft_then_post(self):
        e = s.create_entry(DAY, "مسودة", [Line("1101", debit="50"), Line("3100", credit="50")], post=False)
        self.assertIsNone(e.number)
        self.assertEqual(s.account_balance("1101"), D("0"))
        s.post_entry(e)
        self.assertEqual(s.account_balance("1101"), D("50"))


class OperationsTests(TestCase):
    def setUp(self):
        s.load_default_chart()
        s.record_capital_contribution(dt.date(2026, 1, 1), "200000")
        s.create_entry(dt.date(2026, 1, 1), "تغذية الصندوق والعهدة", [
            Line("1101", debit="5000"), Line("1102", debit="2000"), Line("1110", credit="7000")])

    def test_savings_transfer(self):
        s.transfer_to_savings(DAY, "50000")
        self.assertEqual(s.account_balance("1120"), D("50000"))
        self.assertEqual(s.account_balance("1110"), D("143000"))

    def test_expense_with_vat_exclusive_and_inclusive(self):
        s.record_expense(DAY, "5222", "100", vat_category="standard", paid_from="1102")
        self.assertEqual(s.account_balance("5222"), D("100"))
        self.assertEqual(s.account_balance("1160"), D("15"))
        self.assertEqual(s.account_balance("1102"), D("1885"))
        s.record_expense(DAY, "5221", "115", vat_category="standard", vat_inclusive=True)
        self.assertEqual(s.account_balance("5221"), D("100"))
        self.assertEqual(s.account_balance("1160"), D("30"))

    def test_expense_rejects_non_expense_account(self):
        with self.assertRaises(ValidationError):
            s.record_expense(DAY, "1101", "10")

    def test_trial_balance_balances(self):
        s.record_expense(DAY, "5201", "30000", paid_from="1110")
        s.record_expense(DAY, "5220", "75", vat_category="standard", paid_from="1102")
        tb = s.trial_balance()
        self.assertEqual(sum(r.debit for r in tb), sum(r.credit for r in tb))

    def test_daily_and_monthly_expense_summary(self):
        s.record_expense(dt.date(2026, 1, 5), "5220", "50")
        s.record_expense(dt.date(2026, 1, 5), "5221", "20")
        s.record_expense(dt.date(2026, 1, 6), "5220", "30")
        s.record_expense(dt.date(2026, 1, 31), "5203", "8000", paid_from="1110")
        s.record_expense(dt.date(2026, 2, 28), "5203", "8000", paid_from="1110")
        daily = s.expense_summary(dt.date(2026, 1, 1), dt.date(2026, 1, 31), granularity="day",
                                  frequency="daily")
        self.assertEqual(daily[dt.date(2026, 1, 5)], {"5220": D("50"), "5221": D("20")})
        self.assertEqual(daily[dt.date(2026, 1, 6)], {"5220": D("30")})
        monthly = s.expense_summary(dt.date(2026, 1, 1), dt.date(2026, 2, 28))
        self.assertEqual(sum(monthly[dt.date(2026, 1, 1)].values()), D("8100"))
        self.assertEqual(monthly[dt.date(2026, 2, 1)], {"5203": D("8000")})

    def test_budget_vs_actual(self):
        rent = Account.objects.get(code="5203")
        PlannedAmount.objects.create(kind="expense_budget", account=rent, year=2026, month=1, amount=D("9000"))
        PlannedAmount.objects.create(kind="savings_target", account=Account.objects.get(code="1120"),
                                     year=2026, month=1, amount=D("20000"))
        s.record_expense(DAY, "5203", "8000", paid_from="1110")
        s.transfer_to_savings(DAY, "15000")
        [b] = s.budget_vs_actual(2026, 1)
        self.assertEqual((b["planned"], b["actual"], b["variance"]), (D("9000"), D("8000"), D("1000")))
        [t] = s.budget_vs_actual(2026, 1, "savings_target")
        self.assertEqual(t["variance"], D("5000"))

    def test_year_end_closing_and_reserve(self):
        s.create_entry(DAY, "إيراد خدمات", [Line("1110", debit="20000"), Line("4200", credit="20000")])
        s.record_expense(DAY, "5201", "12000", paid_from="1110")
        closing = s.close_fiscal_year(2026)
        self.assertTrue(closing.is_closing)
        self.assertEqual(s.account_balance("3400"), D("8000"))
        self.assertEqual(s.account_balance("4200"), D("0"))
        self.assertEqual(s.account_balance("5201"), D("0"))
        with self.assertRaises(ValidationError):
            s.close_fiscal_year(2026)
        # المصروفات قبل الإقفال تظل ظاهرة في التقارير
        self.assertEqual(sum(s.expense_summary(dt.date(2026, 1, 1), dt.date(2026, 12, 31))
                             [dt.date(2026, 1, 1)].values()), D("12000"))
        s.appropriate_to_reserve(dt.date(2027, 1, 10), "3000")
        self.assertEqual(s.account_balance("3300"), D("3000"))
        self.assertEqual(s.account_balance("3400"), D("5000"))

    def test_account_statement_running_balance(self):
        s.record_expense(dt.date(2026, 1, 10), "5220", "100")
        s.record_expense(dt.date(2026, 1, 20), "5220", "50")
        st = s.account_statement("1101", start=dt.date(2026, 1, 10))
        self.assertEqual(st["opening"], D("5000"))
        self.assertEqual([m["balance"] for m in st["movements"]], [D("4900"), D("4850")])
        self.assertEqual(s.account_balance("1"), D("199850"))  # الأصول بعد المصروفات
