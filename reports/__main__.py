"""تشغيل تجريبي: python -m reports"""
from datetime import date

from . import (cash_flow_statement, changes_in_equity, financial_position,
               income_statement, trial_balance, vat_return)
from .demo import demo_ledger
from .render import (render_cash_flow, render_equity, render_income,
                     render_position, render_trial_balance, render_vat)


def main():
    led = demo_ledger()
    start, end = date(2026, 1, 1), date(2026, 12, 31)
    print(render_trial_balance(trial_balance(led, end, start)), end="\n\n")
    print(render_income(income_statement(led, start, end)), end="\n\n")
    print(render_position(financial_position(led, end, start)), end="\n\n")
    print(render_cash_flow(cash_flow_statement(led, start, end)), end="\n\n")
    print(render_equity(changes_in_equity(led, start, end)), end="\n\n")
    print(render_vat(vat_return(led, start, end)))


if __name__ == "__main__":
    main()
