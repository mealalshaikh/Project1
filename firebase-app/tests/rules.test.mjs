// اختبارات قواعد أمان Firestore على المحاكي: npm run test:rules
// القواعد مولَّدة في build/test بمعرّف المالك "owner" ولحظة تثبيت 1000 (tools/gen-rules.mjs --test owner build/test 1000).
import test from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, setDoc, getDoc, updateDoc, deleteDoc, runTransaction, serverTimestamp, collection, writeBatch } from "firebase/firestore";

const OWNER_TOKEN = { email: "m.alalshaikh@lucarin.com", email_verified: true, auth_time: 2000 };
const OWNER_NAME = "محمد الشيخ (المالك)";
let env;
const as = (uid, token = {}) => env.authenticatedContext(uid, token).firestore();
const owner = () => as("owner", OWNER_TOKEN);
const ln = (a, d, c, vat = "", desc = "") => ({ a, d, c, vat, desc });
const L2 = [{ a: "1110", d: 100, c: 0, vat: "", desc: "" }, { a: "3100", d: 0, c: 100, vat: "", desc: "" }];
const NAMES = { acc: "عبدالله", par: "عبدالعزيز", owner: "محمد الشيخ (المالك)" };
const entry = (uid, seq, over = {}) => ({
  number: `JE-2026-${String(seq).padStart(5, "0")}`, seq, year: 2026, date: "2026-03-01", period: "2026-03",
  description: "اختبار", reference: "", lines: L2, total: 100, createdBy: uid, createdByName: NAMES[uid] || "x",
  createdAt: serverTimestamp(), reversalOf: null, reversedBy: null, isClosing: false, ...over,
});
const post = (fs, uid, id, seq, over = {}, counter = { last: seq, entryId: id }) => runTransaction(fs, async (tx) => {
  tx.set(doc(fs, "counters", String(over.year || 2026)), counter);
  tx.set(doc(fs, "entries", id), entry(uid, seq, over));
});
let seqNow = 0;
const next = () => seqNow + 1;

test.before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-lucarin", firestore: { rules: readFileSync("build/test/firestore.rules", "utf8") } });
  await env.withSecurityRulesDisabled(async (c) => {
    const fs = c.firestore();
    await setDoc(doc(fs, "users", "acc"), { name: "عبدالله", role: "accountant", active: true, mustChange: false });
    await setDoc(doc(fs, "users", "par"), { name: "عبدالعزيز", role: "partner", active: true, mustChange: false });
    await setDoc(doc(fs, "users", "tmp"), { name: "جديد", role: "accountant", active: true, mustChange: true });
    await setDoc(doc(fs, "users", "off"), { name: "موقوف", role: "accountant", active: false, mustChange: false });
  });
});
test.after(async () => env && env.cleanup());

test("strangers, unverified, impostor owner, inactive and temp-password users see nothing", async () => {
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "entries", "x")));
  await assertFails(getDoc(doc(as("rnd"), "entries", "x")));
  await assertFails(getDoc(doc(as("owner", { ...OWNER_TOKEN, email_verified: false }), "entries", "x")));
  await assertFails(getDoc(doc(as("attacker", OWNER_TOKEN), "entries", "x"))); // سجّل ببريد المالك مسبقًا
  await assertFails(getDoc(doc(as("owner", { ...OWNER_TOKEN, auth_time: 500 }), "entries", "x"))); // جلسة أقدم من التثبيت
  await assertFails(getDoc(doc(as("off"), "entries", "x")));
  await assertFails(getDoc(doc(as("tmp"), "entries", "x")));
  await assertSucceeds(getDoc(doc(as("tmp"), "users", "tmp")));
});

test("accountant posts next number; malformed entries rejected", async () => {
  const fs = as("acc");
  await assertSucceeds(post(fs, "acc", "e1", 1)); seqNow = 1;
  const bad = async (over, label) => assertFails(post(fs, "acc", "bad" + label, next(), over));
  await bad({ lines: [ln("1110", 100, 0), ln("3100", 0, 90)], total: 100 }, "unbal");
  await bad({ lines: [ln("9999", 100, 0), ln("3100", 0, 100)] }, "acct");
  await bad({ lines: [ln("11", 100, 0), ln("3100", 0, 100)] }, "parent");
  const five = [...L2, ln("1101", 5, 0), ln("1101", 0, 5), ln("1101", -5, 0)];
  await bad({ lines: five, total: 105 }, "neg5");
  await bad({ lines: [...L2, ln("1101", 1, 0), ln("1101", 0, 1), ln("1101", 0, 0)], total: 101 }, "zero");
  await bad({ date: "2026-02-31", period: "2026-02" }, "feb31");
  await bad({ date: "2026-13-01", period: "2026-13" }, "m13");
  await bad({ createdBy: "someone" }, "who");
  await bad({ extra: 1 }, "keys");
  await bad({ description: { x: 1 } }, "descmap");
  // لا انزلاق للنص بين الحساب ونوع الضريبة والبيان
  await bad({ lines: [{ a: "1110 standard", d: 100, c: 0, vat: "", desc: "" }, ln("3100", 0, 100)] }, "shiftA");
  await bad({ lines: [ln("1110", 100, 0, "standard extra"), ln("3100", 0, 100)] }, "shiftV");
  await bad({ lines: [{ a: "1110|standard", d: 100, c: 0, vat: "", desc: "" }, ln("3100", 0, 100)] }, "shiftP");
  await bad({ lines: [ln("1110", 100, 0, "", "x".repeat(201)), ln("3100", 0, 100)] }, "longdesc");
  await bad({ lines: [ln("1110", 100, 0, "", "a|b"), ln("3100", 0, 100)] }, "pipedesc");
  await bad({ lines: [{ a: "1110|", d: 100, c: 0, vat: "", desc: "" }, ln("3100", 0, 100)] }, "shiftP2");
  await bad({ reference: ["a"] }, "reflist");
  await bad({ createdByName: "المالك" }, "forgedname");
  await bad({ lines: [ln("1110", 100, 0), { ...ln("3100", 0, 100), desc: { a: 1 } }] }, "linedescmap");
  // حد التاريخ: حتى شهر للأمام مقبول (ولو في السنة التالية)، وأبعد مرفوض
  const ahead = (days, seq) => { const d = new Date(Date.now() + days * 864e5).toISOString().slice(0, 10); return { date: d, period: d.slice(0, 7), year: Number(d.slice(0, 4)), number: `JE-${d.slice(0, 4)}-${String(seq).padStart(5, "0")}` }; };
  const y28 = ahead(28, 1).year, y40 = ahead(40, 1).year;
  const s28 = y28 === 2026 ? next() : 1;
  await assertSucceeds(post(fs, "acc", "soon", s28, ahead(28, s28)));
  if (y28 === 2026) seqNow++;
  const s40 = y40 === 2026 ? next() : y40 === y28 ? s28 + 1 : 1;
  await assertFails(post(fs, "acc", "far", s40, ahead(40, s40)));
  await bad({ lines: [ln("1110", 100, 0, "bogus"), ln("3100", 0, 100)] }, "vat");
  await bad({ lines: [ln("1110", 100, 0), { ...ln("3100", 0, 100), x: 1 }] }, "linekeys");
  await bad({ lines: [ln("1110", 50.5, 0), ln("1110", 49.5, 0), ln("3100", 0, 100)] }, "float");
  await bad({ lines: Array(8).fill(0).map((_, i) => (i % 2 ? ln("3100", 0, 1) : ln("1110", 1, 0))), total: 4 }, "8lines");
  const six = Array(6).fill(0).map((_, i) => (i % 2 ? ln("3100", 0, 1) : ln("1110", 1, 0, "standard")));
  await assertSucceeds(post(fs, "acc", "e6", next(), { lines: six, total: 3 })); seqNow++;
  await assertFails(updateDoc(doc(fs, "entries", "e1"), { description: "تغيير" }));
  await assertFails(deleteDoc(doc(fs, "entries", "e1")));
});

test("numbering cannot be reused, skipped, duplicated or bumped alone", async () => {
  const fs = as("acc");
  // نفس الرقم الحالي دون رفع العداد
  await assertFails(setDoc(doc(fs, "entries", "dupA"), entry("acc", seqNow)));
  // قفز
  await assertFails(post(fs, "acc", "skip", seqNow + 5));
  // قيدان بنفس الرقم في دفعة واحدة
  await assertFails((async () => { const b = writeBatch(fs); b.set(doc(fs, "counters", "2026"), { last: next(), entryId: "twinA" }); b.set(doc(fs, "entries", "twinA"), entry("acc", next())); b.set(doc(fs, "entries", "twinB"), entry("acc", next())); await b.commit(); })());
  // رفع العداد بلا قيد
  await assertFails(setDoc(doc(fs, "counters", "2026"), { last: next(), entryId: "nothing" }));
  await assertFails(setDoc(doc(fs, "counters", "2031"), { last: 1, entryId: "nothing" }));
  // إعادة الحفظ بنفس المعرّف (ضغط حفظ مرتين)
  await assertFails(post(fs, "acc", "e1", next()));
});

test("reversal must mirror the original, not precede it, and happen once", async () => {
  const fs = as("acc");
  const rev = (id, of, over = {}) => runTransaction(fs, async (tx) => {
    const seq = next();
    tx.set(doc(fs, "counters", "2026"), { last: seq, entryId: id });
    tx.set(doc(fs, "entries", id), entry("acc", seq, { reversalOf: of, lines: [{ a: "1110", d: 0, c: 100, vat: "", desc: "" }, { a: "3100", d: 100, c: 0, vat: "", desc: "" }], ...over }));
    tx.update(doc(fs, "entries", of), { reversedBy: id });
  });
  await assertFails(rev("rx", "e1", { lines: [ln("1101", 0, 100), ln("3100", 100, 0)] }));
  await assertFails(rev("ry", "e1", { date: "2026-02-01", period: "2026-02" }));
  await assertSucceeds(rev("r1", "e1")); seqNow++;
  await assertFails(rev("r2", "e1"));
  await assertFails(rev("r3", "r1"));
  // أسوأ حالة لحد التقييم: عكس قيد من 6 أسطر
  const six = Array(6).fill(0).map((_, i) => (i % 2 ? ln("3100", 1, 0) : ln("1110", 0, 1, "standard")));
  await assertFails(rev("r6bad", "e6", { lines: six.map((l, i) => (i === 5 ? { ...l, desc: "x" } : l)), total: 3 }));
  await assertSucceeds(rev("r6", "e6", { lines: six, total: 3 })); seqNow++;
  // المالك أيضًا: قيد من 6 أسطر وعكسه (أعلى كلفة تقييم للقواعد)
  const own = owner();
  const six2 = Array(6).fill(0).map((_, i) => (i % 2 ? ln("3100", 0, 1, "", "بيان سطر طويل نسبيًا للاختبار") : ln("1110", 1, 0, "standard", "بيان")));
  await assertSucceeds(post(own, "owner", "o6", next(), { lines: six2, total: 3 })); seqNow++;
  await assertSucceeds(runTransaction(own, async (tx) => {
    const seq = next();
    tx.set(doc(own, "counters", "2026"), { last: seq, entryId: "o6r" });
    tx.set(doc(own, "entries", "o6r"), entry("owner", seq, { reversalOf: "o6", lines: six2.map((l) => ({ ...l, d: l.c, c: l.d })), total: 3 }));
    tx.update(doc(own, "entries", "o6"), { reversedBy: "o6r" });
  })); seqNow++;
});

test("partner reads and requests but cannot post; names cannot be forged", async () => {
  const fs = as("par");
  await assertSucceeds(getDoc(doc(fs, "entries", "e1")));
  await assertFails(post(fs, "par", "p1", next()));
  const req = (over) => setDoc(doc(collection(fs, "requests")), { uid: "par", name: "عبدالعزيز", kind: "add", entryId: "", entryNumber: "", amount: 0, details: "أضف فاتورة", status: "pending", createdAt: serverTimestamp(), ...over });
  await assertSucceeds(req({}));
  await assertFails(req({ name: "عبدالله" }));
  await assertFails(req({ status: "done" }));
  await assertFails(req({ entryId: { a: 1 } }));
  await assertFails(req({ entryNumber: ["x"] }));
  await assertFails(req({ amount: "5" }));
  await assertFails(setDoc(doc(collection(fs, "activity")), { uid: "par", name: "المالك", action: "a", details: "", at: serverTimestamp() }));
  await assertFails(updateDoc(doc(fs, "users", "par"), { role: "accountant" }));
});

test("accountant cannot decide own request", async () => {
  const fs = as("acc");
  const ref = doc(collection(fs, "requests"));
  await assertSucceeds(setDoc(ref, { uid: "acc", name: "عبدالله", kind: "other", entryId: "", entryNumber: "", amount: 0, details: "x", status: "pending", createdAt: serverTimestamp() }));
  await assertFails(updateDoc(ref, { status: "done", note: "", decidedBy: "acc", decidedByName: "عبدالله", decidedAt: serverTimestamp() }));
});

test("only the pinned verified owner manages accounts", async () => {
  const acc = as("acc");
  await assertFails(updateDoc(doc(acc, "users", "par"), { role: "accountant" }));
  await assertFails(setDoc(doc(acc, "users", "new"), { name: "n", role: "accountant", active: true, mustChange: true }));
  await assertFails(setDoc(doc(as("attacker", OWNER_TOKEN), "users", "new"), { name: "n", role: "accountant", active: true, mustChange: true }));
  const own = owner();
  await assertSucceeds(setDoc(doc(own, "users", "new"), { name: "n", email: "n@x.com", role: "partner", active: true, mustChange: true, createdAt: serverTimestamp() }));
  await assertFails(setDoc(doc(own, "users", "new2"), { name: "n", role: "owner", active: true, mustChange: true }));
  await assertSucceeds(updateDoc(doc(own, "users", "new"), { active: false }));
  await assertFails(updateDoc(doc(own, "users", "new"), { name: "غيّر" }));
});

test("activity log is append-only with own identity", async () => {
  const fs = as("acc");
  const ref = doc(collection(fs, "activity"));
  await assertSucceeds(setDoc(ref, { uid: "acc", name: "عبدالله", action: "a", details: "", at: serverTimestamp() }));
  await assertSucceeds(setDoc(doc(collection(owner(), "activity")), { uid: "owner", name: OWNER_NAME, action: "a", details: "", at: serverTimestamp() }));
  await assertFails(updateDoc(ref, { action: "b" }));
  await assertFails(deleteDoc(ref));
});

test("plans validated; owner import validated", async () => {
  const fs = as("acc");
  await assertSucceeds(setDoc(doc(fs, "plans", "expense_budget_5225_2026_1"), { kind: "expense_budget", account: "5225", year: 2026, month: 1, amount: 5000000, note: "" }));
  await assertFails(setDoc(doc(fs, "plans", "expense_budget_9999_2026_1"), { kind: "expense_budget", account: "9999", year: 2026, month: 1, amount: 1 }));
  await assertFails(setDoc(doc(as("par"), "plans", "expense_budget_5225_2026_2"), { kind: "expense_budget", account: "5225", year: 2026, month: 2, amount: 1 }));
  const own = owner();
  await assertSucceeds(setDoc(doc(own, "entries", "old-1"), { ...entry("owner", 90), imported: true, reversedBy: "old-2" }));
  await assertFails(setDoc(doc(own, "entries", "old-3"), { ...entry("owner", 91), imported: true, lines: [ln("1110", 100, 0), ln("3100", 0, 50)] }));
  await assertFails(setDoc(doc(own, "entries", "old-4"), { ...entry("owner", 92), imported: true, isClosing: true }));
  await assertFails(setDoc(doc(as("acc"), "entries", "old-5"), { ...entry("acc", 93), imported: true }));
  await assertSucceeds(setDoc(doc(own, "counters", "2025"), { last: 40, entryId: "" }));
});
