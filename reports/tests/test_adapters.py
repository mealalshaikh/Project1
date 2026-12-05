import unittest
from datetime import date
from decimal import Decimal as D
from types import SimpleNamespace as NS

from reports import financial_position, income_statement, vat_return
from reports.adapters import build_ledger

Y, YE = date(2026, 1, 1), date(2026, 12, 31)


def acc(code, type, subtype, cash_flow="operating", parent=None):
    return NS(code=code, name_ar=code, type=type, subtype=subtype,
              cash_flow=cash_flow, parent=parent)


class AdapterTests(unittest.TestCase):
    def test_django_shaped_records(self):
        ppe = acc("1210", "asset", "non_current", "investing")
        accounts = [acc("1110", "asset", "current", "cash"), ppe,
                    acc("1290", "asset", "contra", "investing", parent=ppe),
                    acc("1160", "asset", "current"), acc("2120", "liability", "current"),
                    acc("3100", "equity", "capital", "financing"),
                    acc("3400", "equity", "retained_earnings", "financing"),
                    acc("4100", "revenue", "operating"), acc("5900", "expense", "zakat"),
                    acc("5200", "expense", "operating")]
        e1 = NS(id=1, number="JV-1", date=Y, description="", status="posted", is_closing=False)
        e2 = NS(id=2, number="JV-2", date=YE, description="", status="posted", is_closing=False)
        closing = NS(id=3, number="CL", date=YE, description="", status="posted", is_closing=True)
        draft = NS(id=4, number="D", date=YE, description="", status="draft", is_closing=False)
        a = {x.code: x for x in accounts}

        def line(e, code, dr=0, cr=0, vat=None):
            return NS(entry=e, account=a[code], debit=D(dr), credit=D(cr),
                      description="", vat_category=vat)

        lines = [line(e1, "1110", dr=1150), line(e1, "4100", cr=1000, vat="standard"),
                 line(e1, "2120", cr=150),
                 line(e2, "5200", dr=100), line(e2, "1290", cr=100),
                 line(closing, "4100", dr=1000), line(closing, "5200", cr=100),
                 line(closing, "3400", cr=900),
                 line(draft, "1110", dr=5), line(draft, "3100", cr=5)]
        led = build_ledger(accounts, lines)
        self.assertEqual(len(led.entries), 2)
        self.assertTrue(led.accounts["1110"].is_cash)
        self.assertTrue(led.accounts["1290"].contra)
        self.assertEqual(led.accounts["1290"].subtype, "non_current")
        self.assertEqual(led.accounts["3100"].subtype, "share_capital")
        self.assertEqual(income_statement(led, Y, YE).net_profit, D("900"))
        self.assertTrue(financial_position(led, YE, Y).is_balanced)
        r = vat_return(led, Y, YE)
        self.assertEqual(r.sales[0].vat, D("150"))
        self.assertEqual(r.warnings, [])


if __name__ == "__main__":
    unittest.main()
