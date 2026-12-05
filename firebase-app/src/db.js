// طبقة Firebase: الدخول، القراءة الحية، والكتابة عبر معاملات (transactions) تضمن الترقيم ومنع التكرار.
import { initializeApp, deleteApp } from "firebase/app";
import {
  getAuth, connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword, signOut, createUserWithEmailAndPassword,
  sendEmailVerification, updatePassword, sendPasswordResetEmail, EmailAuthProvider, reauthenticateWithCredential,
} from "firebase/auth";
import {
  initializeFirestore, connectFirestoreEmulator, persistentLocalCache, persistentMultipleTabManager, collection, doc, onSnapshot,
  runTransaction, setDoc, updateDoc, serverTimestamp, query, orderBy, limit, getDocs, writeBatch, getDoc,
} from "firebase/firestore";
import { validateEntry, reversalLines, entryTotal, fmt, today } from "./ledger.js";

export const OWNER_EMAIL = "m.alalshaikh@lucarin.com";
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
export const logout = () => signOut(auth);
export const currentUser = () => auth.currentUser;
export async function registerOwner(email, pw) {
  if (email.trim().toLowerCase() !== OWNER_EMAIL) throw new Error("إنشاء الحساب من هنا لمالك النظام فقط. حسابات الشركاء يضيفها المالك.");
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), pw);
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
    return { uid: user.uid, email: user.email, name: "محمد الشيخ (المالك)", role: "owner", verified: user.emailVerified, active: true };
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
  return runTransaction(db, async (tx) => {
    if ((await tx.get(entryRef)).exists()) throw new Error("هذا القيد محفوظ مسبقًا.");
    let original = null;
    const origRef = reversalOf ? doc(db, "entries", reversalOf) : null;
    if (origRef) {
      const o = await tx.get(origRef);
      if (!o.exists()) throw new Error("القيد الأصلي غير موجود.");
      original = o.data();
      if (original.reversedBy) throw new Error("هذا القيد معكوس مسبقًا.");
    }
    const c = await tx.get(counterRef);
    const last = (c.exists() ? c.data().last : 0) + 1;
    const number = `JE-${year}-${String(last).padStart(5, "0")}`;
    const clean = lines.map((l) => ({ a: l.a, d: l.d || 0, c: l.c || 0, vat: l.vat || "", desc: (l.desc || "").slice(0, 200) }));
    const data = {
      number, seq: last, year, date, period: date.slice(0, 7), description: description.trim().slice(0, 255),
      reference: reference.trim().slice(0, 100), lines: clean, total: entryTotal({ lines: clean }),
      createdBy: profile.uid, createdByName: profile.name, createdAt: serverTimestamp(),
      reversalOf, reversedBy: null, isClosing: false,
    };
    tx.set(counterRef, { last });
    tx.set(entryRef, data);
    if (origRef) tx.update(origRef, { reversedBy: id });
    const act = reversalOf
      ? { action: `عكس القيد ${original.number} بالقيد ${number}`, details: data.description }
      : { action: `إضافة القيد ${number}`, details: `${data.description} (${fmt(data.total)} ر.س)` };
    tx.set(doc(collection(db, "activity")), { ...act, entryId: id, uid: profile.uid, name: profile.name, at: serverTimestamp() });
    return { id, number };
  });
}
export function reverseEntry(profile, entry, date, reason) {
  const lines = reversalLines(entry);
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
/** استيراد القيود من نسخة احتياطية أو من النظام القديم. لا يستبدل قيودًا موجودة. */
export async function importEntries(profile, entries, plans = []) {
  if (profile.role !== "owner") throw new Error("الاستيراد للمالك فقط.");
  const existing = new Set((await getDocs(collection(db, "entries"))).docs.map((d) => d.id));
  const counters = {};
  let added = 0, batch = writeBatch(db), n = 0;
  const flush = async () => { if (n) { await batch.commit(); batch = writeBatch(db); n = 0; } };
  for (const e of entries) {
    const errs = validateEntry({ ...e, date: e.date > today() ? today() : e.date });
    if (errs.length) throw new Error(`القيد ${e.number}: ${errs.join(" ")}`);
    counters[e.year] = Math.max(counters[e.year] || 0, e.seq);
    if (existing.has(e.id)) continue;
    const { id, createdAt, ...rest } = e;
    batch.set(doc(db, "entries", id), { ...rest, createdByName: rest.createdByName || profile.name, imported: true, importedBy: profile.uid, createdAt: serverTimestamp() });
    added++; if (++n >= 400) await flush();
  }
  for (const p of plans) { const { id, ...rest } = p; batch.set(doc(db, "plans", id), rest); if (++n >= 400) await flush(); }
  for (const [y, last] of Object.entries(counters)) {
    const ref = doc(db, "counters", String(y));
    const cur = (await getDoc(ref)).data()?.last || 0;
    if (last > cur) { batch.set(ref, { last }); n++; }
  }
  batch.set(doc(collection(db, "activity")), { action: "استيراد بيانات", details: `${added} قيدًا و${plans.length} مبلغًا مخططًا`, uid: profile.uid, name: profile.name, at: serverTimestamp() });
  n++;
  await flush();
  return added;
}
