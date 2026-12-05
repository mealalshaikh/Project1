// اختبارات قواعد أمان Firestore. تُشغَّل داخل المحاكي: npm run test:rules
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, setDoc, getDoc, updateDoc, deleteDoc, runTransaction, serverTimestamp, collection, addDoc } from "firebase/firestore";

const OWNER = { email: "m.alalshaikh@lucarin.com", email_verified: true };
let env;
const as = (uid, token = {}) => env.authenticatedContext(uid, token).firestore();
const entry = (uid, seq, over = {}) => ({
  number: `JE-2026-${String(seq).padStart(5, "0")}`, seq, year: 2026, date: "2026-03-01", period: "2026-03",
  description: "اختبار", reference: "", lines: [{ a: "1110", d: 100, c: 0, vat: "", desc: "" }, { a: "3100", d: 0, c: 100, vat: "", desc: "" }],
  total: 100, createdBy: uid, createdByName: "x", createdAt: serverTimestamp(), reversalOf: null, reversedBy: null, isClosing: false, ...over,
});
async function post(fs, uid, id, seq, over) {
  return runTransaction(fs, async (tx) => {
    tx.set(doc(fs, "counters", "2026"), { last: seq });
    tx.set(doc(fs, "entries", id), entry(uid, seq, over));
  });
}

test.before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-lucarin", firestore: { rules: readFileSync("firestore.rules", "utf8") } });
  await env.withSecurityRulesDisabled(async (c) => {
    const fs = c.firestore();
    await setDoc(doc(fs, "users", "acc"), { name: "عبدالله", role: "accountant", active: true, mustChange: false });
    await setDoc(doc(fs, "users", "par"), { name: "عبدالعزيز", role: "partner", active: true, mustChange: true });
    await setDoc(doc(fs, "users", "off"), { name: "موقوف", role: "accountant", active: false });
  });
});
test.after(async () => env && env.cleanup());

test("strangers and unverified owner see nothing", async () => {
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "entries", "x")));
  await assertFails(getDoc(doc(as("rnd"), "entries", "x")));
  await assertFails(getDoc(doc(as("fake", { email: OWNER.email, email_verified: false }), "entries", "x")));
  await assertFails(getDoc(doc(as("off"), "entries", "x")));
});

test("accountant posts with counter; numbering enforced; no edit/delete", async () => {
  const fs = as("acc");
  await assertSucceeds(post(fs, "acc", "e1", 1));
  await assertFails(post(fs, "acc", "e2", 5)); // قفز في الترقيم
  await assertFails(post(fs, "acc", "e1", 2)); // نفس المعرّف = حفظ مكرر
  await assertFails(updateDoc(doc(fs, "entries", "e1"), { description: "تغيير" }));
  await assertFails(deleteDoc(doc(fs, "entries", "e1")));
  await assertFails(post(fs, "acc", "e3", 2, { createdBy: "someone" }));
  await assertFails(post(fs, "acc", "e3", 2, { date: "2099-01-01", period: "2099-01", year: 2099, number: "JE-2099-00002" }));
  await assertFails(post(fs, "acc", "e3", 2, { lines: [{ a: "1110", d: 100, c: 100 }, { a: "3100", d: 0, c: 100 }] }));
});

test("reversal links both entries once", async () => {
  const fs = as("acc");
  const rev = (id, seq, of) => runTransaction(fs, async (tx) => {
    tx.set(doc(fs, "counters", "2026"), { last: seq });
    tx.set(doc(fs, "entries", id), entry("acc", seq, { reversalOf: of }));
    tx.update(doc(fs, "entries", of), { reversedBy: id });
  });
  await assertSucceeds(rev("r1", 2, "e1"));
  await assertFails(rev("r2", 3, "e1")); // معكوس مسبقًا
  await assertFails(rev("r3", 3, "r1")); // لا يُعكس القيد العكسي
});

test("partner reads and requests but cannot post", async () => {
  const fs = as("par");
  await assertSucceeds(getDoc(doc(fs, "entries", "e1")));
  await assertFails(post(fs, "par", "p1", 3));
  await assertSucceeds(addDoc(collection(fs, "requests"), { uid: "par", name: "x", kind: "add", details: "أضف فاتورة", status: "pending", createdAt: serverTimestamp() }));
  await assertFails(addDoc(collection(fs, "requests"), { uid: "par", name: "x", kind: "add", details: "x", status: "done" }));
  await assertSucceeds(updateDoc(doc(fs, "users", "par"), { mustChange: false }));
  await assertFails(updateDoc(doc(fs, "users", "par"), { role: "accountant" }));
});

test("only the verified owner manages accounts (audit fix)", async () => {
  const acc = as("acc");
  await assertFails(updateDoc(doc(acc, "users", "par"), { role: "accountant" }));
  await assertFails(setDoc(doc(acc, "users", "new"), { name: "n", role: "accountant", active: true }));
  await assertFails(updateDoc(doc(acc, "users", "acc"), { role: "owner" }));
  const own = as("owner", OWNER);
  await assertSucceeds(setDoc(doc(own, "users", "new"), { name: "n", role: "partner", active: true, mustChange: true }));
  await assertFails(setDoc(doc(own, "users", "new2"), { name: "n", role: "owner", active: true }));
  await assertSucceeds(updateDoc(doc(own, "users", "new"), { active: false }));
});

test("activity log is append-only with own identity", async () => {
  const fs = as("acc");
  const ref = doc(collection(fs, "activity"));
  await assertSucceeds(setDoc(ref, { uid: "acc", name: "x", action: "a", at: serverTimestamp() }));
  await assertFails(setDoc(doc(collection(fs, "activity")), { uid: "par", name: "x", action: "a", at: serverTimestamp() }));
  await assertFails(updateDoc(ref, { action: "b" }));
  await assertFails(deleteDoc(ref));
});

test("plans validated; owner can import", async () => {
  const fs = as("acc");
  await assertSucceeds(setDoc(doc(fs, "plans", "expense_budget_5225_2026_1"), { kind: "expense_budget", account: "5225", year: 2026, month: 1, amount: 5000000 }));
  await assertFails(setDoc(doc(fs, "plans", "bad"), { kind: "expense_budget", account: "5225", year: 2026, month: 1, amount: 1 }));
  await assertFails(setDoc(doc(as("par"), "plans", "expense_budget_5225_2026_2"), { kind: "expense_budget", account: "5225", year: 2026, month: 2, amount: 1 }));
  await assertSucceeds(setDoc(doc(as("owner", OWNER), "entries", "imp1"), { ...entry("x", 99), imported: true, reversedBy: "imp2" }));
  await assertFails(setDoc(doc(as("acc"), "entries", "imp3"), { ...entry("x", 99), imported: true }));
});
