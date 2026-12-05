// طبقة Firebase: الدخول، القراءة الحية، والكتابة عبر معاملات (transactions) تضمن الترقيم ومنع التكرار.
import { initializeApp, deleteApp } from "firebase/app";
import {
  getAuth, connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword, signOut, createUserWithEmailAndPassword,
  sendEmailVerification, updatePassword, sendPasswordResetEmail, EmailAuthProvider, reauthenticateWithCredential,
} from "firebase/auth";
import {
  initializeFirestore, connectFirestoreEmulator, persistentLocalCache, terminate, clearIndexedDbPersistence, persistentMultipleTabManager, collection, doc, onSnapshot,
  runTransaction, setDoc, updateDoc, serverTimestamp, query, orderBy, limit, getDocs, writeBatch, getDoc,
} from "firebase/firestore";
import { validateEntry, validatePlan, reversalLines, entryTotal, fmt, today, addDays } from "./ledger.js";

import { OWNER_UID, OWNER_PIN_TIME, OWNER_EMAIL, OWNER_NAME } from "./owner.js";
export { OWNER_EMAIL };
let app, auth, db, config;

// التشغيل المحلي للاختبار (localhost) يستخدم محاكيات Firebase ولا يلمس البيانات الحقيقية
const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
export async function init() {
  if (LOCAL) config = { apiKey: "demo-key", projectId: "demo-lucarin", authDomain: "localhost" };
  else {
    const res = await fetch("/__/firebase/init.json");
    if (!res.ok) throw new Error("تعذّر تحميل إعدادات Firebase.");
    config = await res.json();
  }
  app = initializeApp(config);
  auth = getAuth(app);
  auth.languageCode = "ar";
  if (LOCAL) connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  if (LOCAL) connectFirestoreEmulator(db, "127.0.0.1", 8080);
}

// ------------------------------------------------------------------ الدخول والصلاحيات
export const onAuth = (cb) => onAuthStateChanged(auth, cb);
export const login = (email, pw) => signInWithEmailAndPassword(auth, email.trim(), pw);
/** الخروج يمسح نسخة البيانات المحفوظة على الجهاز (مهم للأجهزة المشتركة). */
export async function logout() {
  await signOut(auth);
  try { await terminate(db); await clearIndexedDbPersistence(db); } catch { /* يُمسح عند إعادة التحميل */ }
  try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* لا يوجد */ }
  location.reload();
}
export const currentUser = () => auth.currentUser;
export const ownerPinned = /^[A-Za-z0-9]{28}$/.test(OWNER_UID);
export async function registerOwner(email, pw) {
  if (email.trim().toLowerCase() !== OWNER_EMAIL) throw new Error("إنشاء الحساب من هنا لمالك النظام فقط. حسابات الشركاء يضيفها المالك.");
  let cred;
  try { cred = await createUserWithEmailAndPassword(auth, email.trim(), pw); }
  catch (e) {
    if (String(e.code).includes("email-already-in-use")) throw new Error("هذا البريد مسجّل مسبقًا. إن كانت هذه أول مرة تنشئ فيها حساب المالك فلا تكمل، وأخبر مساعد المشروع ليحذف ذلك الحساب من Firebase أولًا.");
    throw e;
  }
  await sendEmailVerification(cred.user);
  return cred.user;
}
export const resendVerification = () => sendEmailVerification(auth.currentUser);
export async function changePassword(oldPw, newPw) {
  const u = auth.currentUser;
  await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, oldPw));
  await updatePassword(u, newPw);
  const ref = doc(db, "users", u.uid);
  if ((await getDoc(ref)).exists()) await updateDoc(ref, { mustChange: false });
}
export const resetPasswordEmail = (email) => sendPasswordResetEmail(auth, email);

/** يرجع ملف المستخدم: role = owner | accountant | partner، أو null إن لم يُمنح صلاحية. */
export async function loadProfile(user) {
  if (user.email?.toLowerCase() === OWNER_EMAIL) {
    // بعد تأكيد البريد يلزم تحديث رمز الدخول حتى تعرف قواعد الأمان أن البريد مؤكَّد
    const claims = (await user.getIdTokenResult()).claims;
    if (!claims.email_verified) { await user.reload(); if (auth.currentUser.emailVerified) await auth.currentUser.getIdToken(true); }
    user = auth.currentUser;
    // صلاحية المالك مربوطة بمعرّف حساب ثابت في قواعد الأمان (لا تكفي ملكية البريد وحدها)
    // الدخول قبل لحظة التثبيت لا يعطي صلاحية المالك في القواعد؛ يلزم دخول جديد
    const stale = user.uid === OWNER_UID && Number(claims.auth_time || 0) < OWNER_PIN_TIME;
    return { uid: user.uid, email: user.email, name: OWNER_NAME, role: "owner", verified: user.emailVerified, pinned: user.uid === OWNER_UID, stale, created: user.metadata?.creationTime || "", active: true };
  }
  const snap = await getDoc(doc(db, "users", user.uid));
  if (!snap.exists() || !snap.data().active) return null;
  return { uid: user.uid, ...snap.data() };
}

// ------------------------------------------------------------------ القراءة الحية
export function subscribe(name, cb, { order, max } = {}) {
  let q = collection(db, name);
  if (order) q = query(q, orderBy(order, "desc"), ...(max ? [limit(max)] : []));
  return onSnapshot(q, (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }))), (err) => console.error(name, err));
}
export const newId = (name = "entries") => doc(collection(db, name)).id;

// ------------------------------------------------------------------ القيود
/**
 * حفظ قيد وترحيله. id يُنشأ عند فتح النموذج: الضغط مرتين على "حفظ" لا يكرر القيد.
 */
export async function saveEntry(profile, id, { date, description, reference = "", lines }, { reversalOf = null } = {}) {
  const errors = validateEntry({ date, description, lines });
  if (errors.length) throw new Error(errors.join(" "));
  const year = Number(date.slice(0, 4));
  const entryRef = doc(db, "entries", id);
  const counterRef = doc(db, "counters", String(year));
  // حفظان في نفس اللحظة: قد يرفض الخادم أحدهما لأن الرقم أُخذ للتو. نعيد المحاولة برقم جديد بدل إظهار «ليست لديك صلاحية»
  for (let attempt = 1; ; attempt++) {
    try { return await saveOnce(); } catch (e) {
      if (attempt >= 4 || !/permission-denied|aborted/.test(String(e.code || e.message))) {
        if (attempt > 1 && /permission-denied/.test(String(e.code || e.message))) throw new Error("تعذّر الحفظ بسبب حفظ آخر في نفس اللحظة. حاول مرة أخرى.");
        throw e;
      }
      await new Promise((r) => setTimeout(r, 150 * attempt + Math.random() * 250));
    }
  }
  function saveOnce() { return runTransaction(db, async (tx) => {
    if ((await tx.get(entryRef)).exists()) throw new Error("هذا القيد محفوظ مسبقًا.");
    let original = null;
    const origRef = reversalOf ? doc(db, "entries", reversalOf) : null;
    if (origRef) {
      const o = await tx.get(origRef);
      if (!o.exists()) throw new Error("القيد الأصلي غير موجود.");
      original = o.data();
      if (original.reversedBy) throw new Error("هذا القيد معكوس مسبقًا.");
    }
    if (original && date < original.date) throw new Error("تاريخ القيد العكسي لا يكون قبل تاريخ القيد الأصلي.");
    const c = await tx.get(counterRef);
    const last = (c.exists() ? c.data().last : 0) + 1;
    const number = `JE-${year}-${String(last).padStart(5, "0")}`;
    const clean = lines.map((l) => ({ a: l.a, d: l.d || 0, c: l.c || 0, vat: l.vat || "", desc: String(l.desc || "").replaceAll("|", "/").slice(0, 200) }));
    const data = {
      number, seq: last, year, date, period: date.slice(0, 7), description: description.trim().slice(0, 255),
      reference: reference.trim().slice(0, 100), lines: clean, total: entryTotal({ lines: clean }),
      createdBy: profile.uid, createdByName: profile.name, createdAt: serverTimestamp(),
      reversalOf, reversedBy: null, isClosing: false,
    };
    tx.set(counterRef, { last, entryId: id });
    tx.set(entryRef, data);
    if (origRef) tx.update(origRef, { reversedBy: id });
    const act = reversalOf
      ? { action: `عكس القيد ${original.number} بالقيد ${number}`, details: data.description }
      : { action: `إضافة القيد ${number}`, details: `${data.description} (${fmt(data.total)} ر.س)` };
    tx.set(doc(collection(db, "activity")), { ...act, entryId: id, uid: profile.uid, name: profile.name, at: serverTimestamp() });
    return { id, number };
  }); }
}
export function reverseEntry(profile, entry, date, reason) {
  const lines = reversalLines(entry, date);
  const desc = `عكس القيد ${entry.number}` + (reason ? `: ${reason}` : "");
  return saveEntry(profile, newId(), { date, description: desc, reference: entry.number, lines }, { reversalOf: entry.id });
}

// ------------------------------------------------------------------ الموازنة
export async function savePlan(profile, p) {
  const id = `${p.kind}_${p.account}_${p.year}_${p.month}`;
  const ref = doc(db, "plans", id);
  const existed = (await getDoc(ref)).exists();
  const batch = writeBatch(db);
  batch.set(ref, { ...p, updatedBy: profile.uid, updatedAt: serverTimestamp() });
  batch.set(doc(collection(db, "activity")), {
    action: (existed ? "تعديل" : "إضافة") + " مبلغ مخطط", details: `${p.account} ${p.year}-${p.month}: ${fmt(p.amount)} ر.س${p.note ? " (" + p.note + ")" : ""}`,
    uid: profile.uid, name: profile.name, at: serverTimestamp(),
  });
  await batch.commit();
  return existed;
}

// ------------------------------------------------------------------ الطلبات
export async function createRequest(profile, { kind, entryId = "", entryNumber = "", amount = 0, details }) {
  const batch = writeBatch(db);
  batch.set(doc(collection(db, "requests")), {
    kind, entryId, entryNumber, amount, details: details.slice(0, 2000), status: "pending",
    uid: profile.uid, name: profile.name, createdAt: serverTimestamp(),
  });
  batch.set(doc(collection(db, "activity")), { action: "طلب جديد", details: details.slice(0, 200), uid: profile.uid, name: profile.name, at: serverTimestamp() });
  await batch.commit();
}
export async function decideRequest(profile, req, status, note) {
  const batch = writeBatch(db);
  batch.update(doc(db, "requests", req.id), { status, note: note.slice(0, 1000), decidedBy: profile.uid, decidedByName: profile.name, decidedAt: serverTimestamp() });
  batch.set(doc(collection(db, "activity")), { action: status === "done" ? "تنفيذ طلب" : "رفض طلب", details: `${req.name}: ${req.details.slice(0, 150)}`, uid: profile.uid, name: profile.name, at: serverTimestamp() });
  await batch.commit();
}

// ------------------------------------------------------------------ الحسابات (للمالك فقط)
/** إنشاء حساب شريك بكلمة مرور مؤقتة عبر نسخة ثانية من التطبيق حتى لا يخرج المالك. */
export async function createPartner(profile, { name, email, role, tempPassword }) {
  const second = initializeApp(config, "create-" + Date.now());
  try {
    const secondAuth = getAuth(second);
    if (LOCAL) connectAuthEmulator(secondAuth, "http://127.0.0.1:9099", { disableWarnings: true });
    const cred = await createUserWithEmailAndPassword(secondAuth, email.trim(), tempPassword);
    await setDoc(doc(db, "users", cred.user.uid), { name, email: email.trim(), role, active: true, mustChange: true, createdAt: serverTimestamp() });
    await setDoc(doc(collection(db, "activity")), { action: "إضافة حساب", details: `${name} (${role === "accountant" ? "محاسب" : "شريك مطّلع"})`, uid: profile.uid, name: profile.name, at: serverTimestamp() });
    await signOut(secondAuth);
  } finally {
    await deleteApp(second);
  }
}
export async function updatePartner(profile, uid, changes, label) {
  await updateDoc(doc(db, "users", uid), changes);
  await setDoc(doc(collection(db, "activity")), { action: "تعديل حساب", details: label, uid: profile.uid, name: profile.name, at: serverTimestamp() });
}

// ------------------------------------------------------------------ النسخ الاحتياطي
const BACKUP_COLLECTIONS = ["entries", "plans", "requests", "activity", "counters", "users"];
export async function exportBackup() {
  const out = { app: "lucarin-finance", exportedAt: new Date().toISOString(), data: {} };
  for (const name of BACKUP_COLLECTIONS) {
    const snap = await getDocs(collection(db, name));
    out.data[name] = snap.docs.map((d) => {
      const v = d.data();
      for (const k in v) if (v[k] && typeof v[k].toDate === "function") v[k] = v[k].toDate().toISOString();
      return { id: d.id, ...v };
    });
  }
  return out;
}
/**
 * استيراد القيود من نسخة احتياطية أو من النظام القديم. يُفحص الملف كاملًا قبل كتابة أي شيء،
 * ولا يستبدل قيودًا موجودة ولا يكرر أرقامها. قيود الإقفال وعكسها لا تُستورد (القوائم ترحّل الأرباح عرضًا).
 */
export async function importEntries(profile, entries, plans = []) {
  if (profile.role !== "owner") throw new Error("الاستيراد للمالك فقط.");
  const existingSnap = await getDocs(collection(db, "entries"));
  const existing = new Map(existingSnap.docs.map((d) => [d.id, d.data().number]));
  const usedNumbers = new Map([...existing].map(([id, n]) => [n, id]));
  const closingIds = new Set(entries.filter((e) => e.isClosing).map((e) => e.id));
  const max = addDays(today(), 31); // نفس حد التطبيق وقواعد الأمان
  const toWrite = [], counters = {}, errors = [];
  for (const e of entries) {
    if (e.isClosing || closingIds.has(e.reversalOf)) continue;
    const errs = validateEntry({ date: e.date, description: e.description, lines: e.lines || [] }, { allowFuture: false });
    const m = /^JE-(\d{4})-(\d{5})$/.exec(e.number || "");
    if (!m || Number(m[1]) !== e.year || Number(m[2]) !== e.seq || String(e.date).slice(0, 4) !== m[1]) errs.push("رقم القيد لا يطابق سنته وتسلسله.");
    if (e.date > max) errs.push("تاريخ مستقبلي.");
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(e.id || "")) errs.push("معرّف غير صالح.");
    const owner = usedNumbers.get(e.number);
    if (owner && owner !== e.id) errs.push(`الرقم ${e.number} مستخدم لقيد آخر.`);
    if (errs.length) { errors.push(`${e.number || e.id}: ${errs.join(" ")}`); continue; }
    usedNumbers.set(e.number, e.id);
    counters[e.year] = Math.max(counters[e.year] || 0, e.seq);
    if (!existing.has(e.id)) toWrite.push(e);
  }
  if (!Array.isArray(entries) || !Array.isArray(plans)) throw new Error("الملف ليس نسخة احتياطية من هذا النظام.");
  for (const p of plans) {
    const errs = validatePlan(p);
    if (errs.length) errors.push(`المبلغ المخطط ${p?.id || ""}: ${errs.join(" ")}`);
  }
  if (errors.length) throw new Error("لم يُستورد شيء. أخطاء في الملف:\n" + errors.slice(0, 10).join("\n"));
  // العدّادات أولًا حتى لا يتكرر أي رقم لو انقطع الاستيراد في منتصفه
  let batch = writeBatch(db), n = 0;
  const flush = async () => { if (n) { await batch.commit(); batch = writeBatch(db); n = 0; } };
  for (const [y, last] of Object.entries(counters)) {
    const ref = doc(db, "counters", String(y));
    const cur = (await getDoc(ref)).data()?.last || 0;
    if (last > cur) { batch.set(ref, { last, entryId: "" }); n++; }
  }
  await flush();
  for (const e of toWrite) {
    batch.set(doc(db, "entries", e.id), {
      number: e.number, seq: e.seq, year: e.year, date: e.date, period: e.date.slice(0, 7),
      description: String(e.description).slice(0, 255), reference: String(e.reference || "").slice(0, 100),
      lines: e.lines.map((l) => ({ a: l.a, d: l.d || 0, c: l.c || 0, vat: l.vat || "", desc: String(l.desc || "").replaceAll("|", "/").slice(0, 200) })),
      total: entryTotal(e), createdBy: profile.uid, createdByName: String(e.createdByName || profile.name).slice(0, 80),
      createdAt: serverTimestamp(), reversalOf: e.reversalOf && !closingIds.has(e.reversalOf) ? e.reversalOf : null,
      reversedBy: e.reversedBy || null, isClosing: false, imported: true,
    });
    if (++n >= 400) await flush();
  }
  for (const p of plans) {
    batch.set(doc(db, "plans", p.id), { kind: p.kind, account: p.account, year: p.year, month: p.month, amount: p.amount, note: String(p.note || "").slice(0, 255) });
    if (++n >= 400) await flush();
  }
  batch.set(doc(collection(db, "activity")), { action: "استيراد بيانات", details: `${toWrite.length} قيدًا و${plans.length} مبلغًا مخططًا`, uid: profile.uid, name: profile.name, at: serverTimestamp() });
  n++;
  await flush();
  return toWrite.length;
}
