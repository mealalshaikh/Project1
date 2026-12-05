"""اختبار شامل للدورة المحاسبية عبر صفحات النظام كما يستخدمها الموظف."""
import datetime as dt
from decimal import Decimal

from django.core.management import call_command
from django.test import TestCase
from django.urls import reverse

from ledger import services
from ledger.models import Account, JournalEntry, PlannedAmount


class AccountingFlowTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        null = open("/dev/null", "w")
        call_command("load_chart", stdout=null)
        call_command("create_accountant", "mohasib", password="Lokarin-Test-2026", stdout=null)

    def setUp(self):
        self.client.login(username="mohasib", password="Lokarin-Test-2026")
        self.today = dt.date.today().isoformat()

    def acc(self, code):
        return Account.objects.get(code=code).pk

    def post_ok(self, name, data):
        resp = self.client.post(reverse(name), data, follow=True)
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, "حُفظ ورُحّل القيد")
        return resp

    def run_cycle(self):
        self.post_ok("capital", {"date": self.today, "amount": "100000", "to_account": self.acc("1110"),
                                 "description": "إيداع رأس المال"})
        self.post_ok("expenses", {"date": self.today, "account": self.acc("5203"), "amount": "1000",
                                  "vat": "standard_exclusive", "paid_from": self.acc("1110")})
        self.post_ok("expenses", {"date": self.today, "account": self.acc("5221"), "amount": "115",
                                  "vat": "standard_inclusive", "paid_from": self.acc("1101")})
        self.client.post(reverse("revenue"), {"r-date": self.today, "r-account": self.acc("4200"),
                                              "r-amount": "20000", "r-vat": "standard",
                                              "r-received_in": self.acc("1110"),
                                              "r-description": "فاتورة خدمات"})
        self.post_ok("savings", {"date": self.today, "kind": "transfer", "amount": "5000"})
        data = {"h-date": self.today, "h-description": "شراء جهاز حاسب", "h-reference": "",
                "l-TOTAL_FORMS": "6", "l-INITIAL_FORMS": "0", "l-MIN_NUM_FORMS": "0", "l-MAX_NUM_FORMS": "30",
                "l-0-account": self.acc("1240"), "l-0-debit": "4000",
                "l-1-account": self.acc("1110"), "l-1-credit": "4000"}
        self.post_ok("journal", data)

    def test_full_cycle_and_reports(self):
        self.run_cycle()
        self.assertEqual(JournalEntry.objects.filter(status="posted").count(), 6)
        self.assertEqual(services.account_balance("1160"), Decimal("165.00"))  # 150 + 15
        self.assertEqual(services.account_balance("2120"), Decimal("3000.00"))
        # 100000 - 1150 + 23000 - 5000 - 4000
        self.assertEqual(services.account_balance("1110"), Decimal("112850.00"))

        for slug in ("trial-balance", "balance-sheet", "income-statement", "cash-flows",
                     "equity-changes", "vat-return"):
            resp = self.client.get(reverse("report", args=[slug]))
            self.assertEqual(resp.status_code, 200, slug)
            self.assertNotContains(resp, "✗", msg_prefix=slug)
        resp = self.client.get(reverse("report", args=["income-statement"]))
        self.assertContains(resp, "18,900.00")  # 20000 - 1000 - 100
        resp = self.client.get(reverse("report", args=["vat-return"]))
        self.assertContains(resp, "2,835.00")  # 3000 - 165

        for name in ("dashboard", "journal", "expenses", "capital", "savings", "budget", "accounts"):
            self.assertEqual(self.client.get(reverse(name)).status_code, 200, name)
        self.assertContains(self.client.get(reverse("account_detail", args=["1110"])), "112,850.00")

    def test_unbalanced_entry_rejected(self):
        data = {"h-date": self.today, "h-description": "خطأ",
                "l-TOTAL_FORMS": "6", "l-INITIAL_FORMS": "0", "l-MIN_NUM_FORMS": "0", "l-MAX_NUM_FORMS": "30",
                "l-0-account": self.acc("1240"), "l-0-debit": "4000",
                "l-1-account": self.acc("1110"), "l-1-credit": "3000"}
        resp = self.client.post(reverse("journal"), data, follow=True)
        self.assertContains(resp, "لم يُحفظ القيد")
        self.assertFalse(JournalEntry.objects.exists())

    def test_reverse_entry(self):
        self.run_cycle()
        entry = JournalEntry.objects.get(description="شراء جهاز حاسب")
        self.client.post(reverse("reverse_entry", args=[entry.pk]), follow=True)
        self.assertEqual(services.account_balance("1240"), Decimal("0.00"))

    def test_budget_vs_actual(self):
        self.run_cycle()
        today = dt.date.today()
        self.client.post(reverse("budget"), {"kind": "expense_budget", "account": self.acc("5203"),
                                             "year": today.year, "month": today.month, "amount": "1500"})
        self.assertTrue(PlannedAmount.objects.exists())
        resp = self.client.get(reverse("budget"), {"year": today.year, "month": today.month,
                                                   "kind": "expense_budget"})
        self.assertContains(resp, "500.00")


class StartupCostsTests(TestCase):
    """أنواع مدفوعات شركة ناشئة: مسحوبات الملاك، دفعة مقدمة لمورد، اشتراك أجنبي بالاحتساب العكسي."""

    @classmethod
    def setUpTestData(cls):
        null = open("/dev/null", "w")
        call_command("load_chart", stdout=null)
        call_command("create_accountant", "mohasib", password="Lokarin-Test-2026", stdout=null)

    def setUp(self):
        self.client.login(username="mohasib", password="Lokarin-Test-2026")
        self.today = dt.date.today().isoformat()
        services.record_capital_contribution(dt.date.today(), "185000")

    def acc(self, code):
        return Account.objects.get(code=code).pk

    def other(self, kind, amount, vat="none"):
        return self.client.post(reverse("other_payment"), {
            "o-date": self.today, "o-kind": kind, "o-amount": amount, "o-vat": vat,
            "o-paid_from": self.acc("1110"), "o-description": "اختبار"}, follow=True)

    def test_new_accounts_exist(self):
        for code in ("1155", "5210", "5230", "5231", "5232"):
            self.assertTrue(Account.objects.filter(code=code, is_postable=True).exists(), code)

    def test_owner_drawings_do_not_hit_profit(self):
        self.assertContains(self.other("3500", "300"), "حُفظ ورُحّل القيد")
        self.assertEqual(services.account_balance("3500"), Decimal("-300.00"))
        resp = self.client.get(reverse("report", args=["income-statement"]))
        self.assertNotContains(resp, "جاري الشركاء")

    def test_owner_drawings_reject_vat(self):
        self.assertContains(self.other("3500", "300", "standard_exclusive"), "لا تحمل ضريبة")
        self.assertEqual(JournalEntry.objects.count(), 1)

    def test_supplier_advance_is_asset_with_input_vat(self):
        self.other("1155", "20000", "standard_exclusive")
        self.assertEqual(services.account_balance("1155"), Decimal("20000.00"))
        self.assertEqual(services.account_balance("1160"), Decimal("3000.00"))
        self.assertNotContains(self.client.get(reverse("report", args=["balance-sheet"])), "✗")

    def test_reverse_charge_subscription(self):
        resp = self.client.post(reverse("expenses"), {
            "date": self.today, "account": self.acc("5210"), "amount": "100",
            "vat": "reverse_charge", "paid_from": self.acc("1110")}, follow=True)
        self.assertContains(resp, "حُفظ ورُحّل القيد")
        self.assertEqual(services.account_balance("1110"), Decimal("184900.00"))
        self.assertEqual(services.account_balance("1160"), Decimal("15.00"))
        self.assertEqual(services.account_balance("2120"), Decimal("15.00"))
        resp = self.client.get(reverse("report", args=["vat-return"]))
        self.assertNotContains(resp, "تنبيه")
        self.assertContains(resp, "9. ")
