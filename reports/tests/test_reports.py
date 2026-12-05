import unittest
from datetime import date
from decimal import Decimal as D

from reports import (JournalEntry, JournalLine as L, Ledger, cash_flow_statement,
                     changes_in_equity, financial_position, income_statement,
                     sale_entry, split_gross, trial_balance, vat_on, vat_return)
from reports.chart import DEFAULT_CHART
from reports.demo import demo_ledger

Y1, Y1_END = date(2026, 1, 1), date(2026, 12, 31)


class LedgerTests(unittest.TestCase):
    def test_rejects_unbalanced_entry(self):
        led = Ledger(DEFAULT_CHART)
        with self.assertRaises(ValueError):
            led.post(JournalEntry("X", Y1, "", [L("1102", debit=100), L("3101", credit=90)]))

    def test_rejects_unknown_account(self):
        led = Ledger(DEFAULT_CHART)
        with self.assertRaises(ValueError):
            led.post(JournalEntry("X", Y1, "", [L("9999", debit=1), L("3101", credit=1)]))

    def test_line_cannot_be_both_sides(self):
        with self.assertRaises(ValueError):
            L("1102", debit=1, credit=1)


class StatementsTests(unittest.TestCase):
    def setUp(self):
        self.led = demo_ledger()

    def test_trial_balance_balanced(self):
        tb = trial_balance(self.led, Y1_END, Y1)
        self.assertTrue(tb.is_balanced)
        self.assertEqual(tb.total_debit, D("978000.00"))

    def test_income_statement(self):
        s = income_statement(self.led, Y1, Y1_END)
        self.assertEqual(s.revenue.total, D("260000"))
        self.assertEqual(s.gross_profit, D("140000"))
        self.assertEqual(s.net_profit, D("-51500"))

    def test_financial_position_balances(self):
        p = financial_position(self.led, Y1_END, Y1)
        self.assertTrue(p.is_balanced)
        self.assertEqual(p.total_assets, D("645500"))
        # مجمع الإهلاك يظهر سالباً تحت الأصول غير المتداولة
        self.assertEqual(p.non_current_assets.total, D("64000"))

    def test_cash_flow_reconciles(self):
        c = cash_flow_statement(self.led, Y1, Y1_END)
        self.assertTrue(c.reconciles)
        self.assertEqual(c.investing.total, D("-80000"))
        self.assertEqual(c.financing.total, D("655000"))

    def test_equity_closing_matches_position(self):
        e = changes_in_equity(self.led, Y1, Y1_END)
        p = financial_position(self.led, Y1_END, Y1)
        self.assertEqual(e.closing.total, p.total_equity)

    def test_second_year_carries_profit_to_retained_earnings(self):
        led = demo_ledger()
        y2 = date(2027, 1, 1)
        led.post(sale_entry("Y2-1", date(2027, 3, 1), "مبيعات", 1000, "4101", "1102", "2301"))
        p = financial_position(led, date(2027, 12, 31), y2)
        self.assertTrue(p.is_balanced)
        labels = {l.label: l.amount for l in p.equity.lines}
        self.assertEqual(labels["أرباح (خسائر) سنوات سابقة غير مقفلة"], D("-51500"))
        self.assertEqual(labels["صافي ربح (خسارة) الفترة"], D("1000"))
        e = changes_in_equity(led, y2, date(2027, 12, 31))
        self.assertEqual(e.opening.total, D("443500"))
        self.assertEqual(e.closing.total, p.total_equity)
        c = cash_flow_statement(led, y2, date(2027, 12, 31))
        self.assertEqual(c.opening_cash, D("453500"))
        self.assertTrue(c.reconciles)


class VatTests(unittest.TestCase):
    def test_rate_helpers(self):
        self.assertEqual(vat_on(100), D("15.00"))
        self.assertEqual(split_gross(115), (D("100.00"), D("15.00")))
        net, vat = split_gross("99.99")
        self.assertEqual(net + vat, D("99.99"))

    def test_demo_return(self):
        r = vat_return(demo_ledger(), Y1, Y1_END)
        self.assertEqual(r.warnings, [])
        boxes = {b.number: b for b in r.sales + r.purchases}
        self.assertEqual(boxes[1].amount, D("220000"))
        self.assertEqual(boxes[1].vat, D("33000"))
        self.assertEqual(boxes[4].amount, D("40000"))
        self.assertEqual(boxes[9].vat, D("1500"))
        self.assertEqual(r.total_purchases.vat, D("45000"))
        # صافي الإقرار = رصيد المخرجات - رصيد المدخلات في الدفاتر
        self.assertEqual(r.total_vat_due, D("-10500"))

    def test_credit_note_goes_to_adjustments(self):
        led = Ledger(DEFAULT_CHART)
        led.post(sale_entry("S1", Y1, "بيع", 1000, "4101", "1201", "2301"))
        led.post(JournalEntry("CN1", Y1, "إشعار دائن", [
            L("4101", debit=200, vat_category="standard"), L("2301", debit=30),
            L("1201", credit=230)]))
        r = vat_return(led, Y1, Y1_END)
        b1 = r.sales[0]
        self.assertEqual((b1.amount, b1.adjustment, b1.vat), (D("1000"), D("-200"), D("120")))
        self.assertEqual(r.net_vat_due, D("120"))

    def test_wrong_vat_amount_warns(self):
        led = Ledger(DEFAULT_CHART)
        led.post(JournalEntry("S1", Y1, "بيع", [
            L("1201", debit=1110), L("4101", credit=1000, vat_category="standard"),
            L("2301", credit=110)]))
        self.assertTrue(vat_return(led, Y1, Y1_END).warnings)

    def test_carry_forward_and_corrections(self):
        r = vat_return(demo_ledger(), Y1, Y1_END, prior_corrections=6000,
                       credit_carried_forward=1000)
        self.assertEqual(r.net_vat_due, D("-10500") + 6000 - 1000)
        self.assertTrue(any("5,000" in w for w in r.warnings))


if __name__ == "__main__":
    unittest.main()
