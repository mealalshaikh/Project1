import test from "node:test";
import assert from "node:assert/strict";
import * as L from "../build/ledger.mjs";

let seq = 0;
const E = (date, lines, extra = {}) => ({ id: "e" + ++seq, seq, number: "JE-" + seq, date, description: "x", lines, ...extra });
const H = (s) => L.parseAmount(s);

test("parseAmount", () => {
  assert.ok(Number.isNaN(L.parseAmount("1,5")), "1,5 must not become 15");
  assert.equal(L.parseAmount("1,500.25"), 150025);
  assert.equal(L.parseAmount("١٬٥٠٠٫٥"), 150050);
  assert.ok(Number.isNaN(L.parseAmount("12,34")));
  assert.ok(Number.isNaN(L.parseAmount("1 5")), "1 5 must not become 15");
  assert.equal(L.parseAmount("1 500"), 150000);
  assert.equal(L.parseAmount(" 250 "), 25000);
  assert.equal(H("1,234.5"), 123450);
  assert.equal(H("١٠٠"), 10000);
  assert.ok(Number.isNaN(H("abc")));
  assert.ok(Number.isNaN(H("1.234")));
  assert.equal(L.fmt(-123450), "(1,234.50)");
});

test("validateEntry rejects unbalanced, header, future", () => {
  assert.ok(L.validateEntry({ date: "2026-01-01", description: "a", lines: [{ a: "1110", d: 100 }, { a: "3100", c: 90 }] }).length);
  assert.ok(L.validateEntry({ date: "2026-01-01", description: "a", lines: [{ a: "11", d: 100 }, { a: "3100", c: 100 }] }).length);
  assert.ok(L.validateEntry({ date: "2099-01-01", description: "a", lines: [{ a: "1110", d: 100 }, { a: "3100", c: 100 }] }).length);
  assert.deepEqual(L.validateEntry({ date: "2026-01-01", description: "a", lines: [{ a: "1110", d: 100 }, { a: "3100", c: 100 }] }), []);
});

function scenario() {
  seq = 0;
  return [
    E("2026-01-05", L.capitalLines({ amount: H("185000"), toAccount: "1110" })),
    E("2026-01-10", L.expenseLines({ account: "5203", amount: H("1000"), vat: "standard_exclusive", paidFrom: "1110" })),
    E("2026-01-12", L.expenseLines({ account: "5210", amount: H("200"), vat: "reverse_charge", paidFrom: "1110" })),
    E("2026-01-15", L.otherPaymentLines({ kind: "3500", amount: H("300"), vat: "none", paidFrom: "1110" })),
    E("2026-01-20", L.revenueLines({ account: "4100", amount: H("5000"), vat: "standard", receivedIn: "1110" })),
    E("2026-01-25", L.savingsLines({ kind: "transfer", amount: H("10000") })),
    E("2026-01-26", L.otherPaymentLines({ kind: "1155", amount: H("20000"), vat: "none", paidFrom: "1110" })),
  ];
}

test("entries balance and statements tie", () => {
  const es = scenario();
  for (const e of es) assert.deepEqual(L.validateEntry(e), [], e.number);
  const tb = L.trialBalance(es, "2026-01-01", "2026-01-31");
  assert.ok(tb.balanced);
  const is = L.incomeStatement(es, "2026-01-01", "2026-01-31");
  assert.equal(is.net, H("5000") - H("1000") - H("200"));
  const p = L.financialPosition(es, "2026-01-31");
  assert.ok(p.balanced, JSON.stringify([p.assets, p.liabilities, p.equity.total]));
  const cf = L.cashFlows(es, "2026-01-01", "2026-01-31");
  assert.ok(cf.reconciles);
  const ec = L.equityChanges(es, "2026-01-01", "2026-01-31");
  const close = ec.rows.at(-1);
  assert.equal(close.amounts.share_capital, H("185000"));
  assert.equal(close.amounts.partners, -H("300"));
  assert.equal(close.total, p.equity.total);
});

test("VAT return: box 7 excludes VAT lines (audit fix)", () => {
  const v = L.vatReturn(scenario(), "2026-01-01", "2026-01-31");
  const b7 = v.purchases.find((b) => b.n === 7), b9 = v.purchases.find((b) => b.n === 9), b1 = v.sales.find((b) => b.n === 1);
  assert.equal(b7.amount, H("1000")); assert.equal(b7.vat, H("150"));
  assert.equal(b9.amount, H("200")); assert.equal(b9.vat, H("30"));
  assert.equal(b1.amount, H("5000")); assert.equal(b1.vat, H("750"));
  assert.equal(v.due, H("750") - H("150"));
  assert.deepEqual(v.warnings, []);
});

test("inclusive VAT split and reversal", () => {
  const lines = L.expenseLines({ account: "5222", amount: H("115"), vat: "standard_inclusive", paidFrom: "1101" });
  assert.equal(lines[0].d, H("100")); assert.equal(lines[1].d, H("15"));
  const rev = L.reversalLines({ lines });
  const es = [E("2026-02-01", lines), E("2026-02-02", rev)];
  assert.equal(L.accountBalance(es, "5222"), 0);
  assert.throws(() => L.reversalLines({ lines, reversedBy: "x" }));
});

test("trial balance rolls prior-year P&L into retained earnings", () => {
  seq = 0;
  const es = [E("2025-03-01", L.revenueLines({ account: "4100", amount: H("1000"), vat: "zero", receivedIn: "1110" })),
              E("2026-02-01", L.expenseLines({ account: "5203", amount: H("100"), vat: "none", paidFrom: "1110" }))];
  const tb = L.trialBalance(es, "2026-01-01", "2026-12-31");
  assert.ok(!tb.rows.find((r) => r.code === "4100"));
  assert.equal(tb.rows.find((r) => r.code === "3400").closing, -H("1000"));
  assert.ok(tb.balanced);
});

test("budget vs actual", () => {
  const es = scenario();
  const rows = L.budgetVsActual(es, [{ id: "p", kind: "expense_budget", account: "5203", year: 2026, month: 1, amount: H("1500") }], 2026, 1, "expense_budget");
  assert.equal(rows[0].actual, H("1000")); assert.equal(rows[0].variance, H("500"));
});

test("non-recoverable VAT on hospitality and no VAT on supplier advance", () => {
  const lines = L.expenseLines({ account: "5221", amount: H("100"), vat: "standard_exclusive", paidFrom: "1101" });
  assert.equal(lines.length, 2); assert.equal(lines[0].d, H("115"));
  assert.throws(() => L.otherPaymentLines({ kind: "1155", amount: H("100"), vat: "standard_exclusive", paidFrom: "1110" }));
});

test("plans validated like the security rules before import", () => {
  assert.deepEqual(L.validatePlan({ id: "expense_budget_5225_2026_1", kind: "expense_budget", account: "5225", year: 2026, month: 1, amount: 100, note: "" }), []);
  assert.ok(L.validatePlan({ kind: "expense_budget", account: "9999", year: 2026, month: 1, amount: 1 }).length);
  assert.ok(L.validatePlan({ kind: "bogus", account: "5225", year: 2026, month: 1, amount: 1 }).length);
  assert.ok(L.validatePlan({ kind: "capex", account: "5225", year: 2026, month: 13, amount: 1 }).length);
  assert.ok(L.validatePlan({ kind: "capex", account: "5225", year: 2026, month: 1, amount: 1 }).length, "plan without id rejected");
  assert.ok(L.validatePlan({ id: "x", kind: "capex", account: "5225", year: 2026, month: 1, amount: 1 }).length);
  assert.ok(L.validateEntry({ date: "2026-03-01", description: { a: 1 }, lines: [{ a: "1110", d: 1, c: 0 }, { a: "3100", d: 0, c: 1 }] }).length);
  assert.ok(L.validateEntry({ date: "2026-03-01", description: "x", lines: [{ a: "1110", d: 1, c: 0, vat: "bogus" }, { a: "3100", d: 0, c: 1 }] }).length);
});
