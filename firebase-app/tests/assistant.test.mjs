// اختبارات المساعد المحاسبي (نفس حالات النظام القديم): npm test
import test from "node:test";
import assert from "node:assert/strict";
import * as A from "../build/assistant.mjs";

const H = (sar) => Math.round(sar * 100);
const check = (text, code, amount = null) => {
  const s = A.classify(text, amount === null ? null : H(amount));
  assert.equal(s.code, code, `${text}: ${s.code} ${s.name}`);
  return s;
};

test("text normalisation: prefixes and spelling, no match inside a word", () => {
  const t = new A.Text("والإعلانات في سناب، فاتورة الكهرباء");
  assert.ok(t.has("اعلان")); assert.ok(t.has("فاتوره")); assert.ok(t.has("كهرباء"));
  assert.ok(!new A.Text("أسماء الموظفين").has("ماء"));
});

test("daily and monthly expenses", () => {
  assert.equal(check("بنزين السيارة", "5224").category, "مصروف يومي (متغير)");
  assert.equal(check("قهوة وماء للمكتب", "5221").category, "مصروف يومي (متغير)");
  assert.equal(check("رواتب شهر نوفمبر", "5201").category, "مصروف شهري (ثابت ومتكرر)");
  check("فاتورة الإنترنت", "5205"); check("رسوم السجل التجاري", "5206"); check("رسوم بنكية على التحويل", "5226");
});

test("owner meals are drawings; business meals stay hospitality", () => {
  const s = check("غداء الشركاء في مطعم", "3500", 240);
  assert.ok(s.category.includes("حقوق ملكية")); assert.equal(s.vat, "none"); assert.equal(s.action, "other_payment");
  check("غداء مع عميل", "5221");
});

test("supplier deposit, prepaid rent, capitalisation threshold", () => {
  assert.equal(check("دفعة 50% من طلبية المنتجات للمصنع", "1155", 40000).category, "أصل متداول");
  const r = check("إيجار المستودع لمدة سنة", "1150", 36000);
  assert.ok(r.notes.some((n) => n.includes("شهريًا")), r.notes.join(" | "));
  assert.equal(check("لابتوب للمكتب", "1240", 4500).category, "أصل غير متداول");
  check("ماوس وكيبورد للجهاز", "5222", 150);
});

test("liabilities, equity, revenue with VAT split", () => {
  assert.equal(check("قرض من البنك", "2180").category, "التزام متداول");
  check("سداد ضريبة القيمة المضافة", "2125"); check("إيداع رأس مال من الشركاء", "3100");
  const s = check("بيع منتجات لعميل", "4100", 1150);
  assert.deepEqual(s.lines.map((l) => [l.side, l.code, l.amount]), [["d", "1110", 115000], ["c", "4100", 100000], ["c", "2120", 15000]]);
});

test("inventory, unpaid invoice, foreign ads reverse charge", () => {
  check("شحن البضاعة من الصين وجمارك", "1140");
  assert.equal(check("فاتورة المصمم لم تُدفع بعد", "5231", 2000).lines.at(-1).code, "2110");
  const s = check("إعلان سناب شات", "5225", 3000);
  assert.equal(s.vat, "reverse_charge");
  assert.ok(s.lines.some((l) => l.code === "1160")); assert.ok(s.lines.some((l) => l.code === "2120"));
});

test("suggested entries balance; unknown is low confidence", () => {
  for (const [t, a] of [["غداء الشركاء", 240], ["إعلان سناب", 3000], ["بنزين", 100], ["دفعة مقدمة للمصنع", 40000], ["بيع منتجات", 1150], ["لابتوب", 4500], ["كهرباء", 333.33]]) {
    const s = A.classify(t, H(a));
    const d = s.lines.filter((l) => l.side === "d").reduce((x, l) => x + l.amount, 0);
    const c = s.lines.filter((l) => l.side === "c").reduce((x, l) => x + l.amount, 0);
    assert.equal(d, c, t);
  }
  assert.equal(A.classify("شيء غريب").confidence, "low");
  assert.equal(A.classify("   "), null);
});

test("questions and answers", () => {
  assert.ok(A.looksLikeQuestion("ما الفرق بين المصروف والأصل؟"));
  assert.ok(!A.looksLikeQuestion("بنزين 100"));
  assert.ok(A.answer("ما الفرق بين الأصول المتداولة وغير المتداولة؟")[0].q.includes("متداول"));
  assert.ok(A.answer("كيف أسجل الاحتساب العكسي؟")[0].q.includes("الاحتساب العكسي"));
  const r = A.ask("ما الفرق بين الأصول المتداولة وغير المتداولة؟");
  assert.ok(r.answers.length && r.isQuestion);
});

test("review flags a misposted entry only", () => {
  const e = (id, desc, a) => ({ id, number: "JE-2026-0000" + id, date: "2026-03-01", description: desc, lines: [{ a, d: 100, c: 0 }, { a: "1101", d: 0, c: 100 }] });
  const flags = A.reviewEntries([e("1", "غداء الشركاء في مطعم", "5221"), e("2", "بنزين", "5224")]);
  assert.equal(flags.length, 1); assert.equal(flags[0].suggestion.code, "3500"); assert.ok(flags[0].serious);
});
