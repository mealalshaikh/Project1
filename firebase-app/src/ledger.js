// النواة المحاسبية: دليل الحسابات، التحقق من القيد المزدوج، بناء القيود الجاهزة، والقوائم المالية.
// كل المبالغ أعداد صحيحة بالهللة لتجنّب أخطاء الكسور العشرية.
import CHART_DATA from "./chart-data.json";

export const VAT_RATE_BP = 1500;
export const MAX_LINES = 6; // نفس الحد في قواعد الأمان // 15% بنقاط الأساس
export const CODES = {
  CASH: "1101", PETTY: "1102", BANK: "1110", SAVINGS_BANK: "1120", RECEIVABLES: "1130",
  PREPAID: "1150", SUPPLIER_ADV: "1155", INPUT_VAT: "1160", PAYABLES: "2110", ACCRUED: "2130",
  OUTPUT_VAT: "2120", CAPITAL: "3100", STATUTORY: "3200", RESERVE: "3300", RETAINED: "3400",
  PARTNERS: "3500", ZAKAT_PAYABLE: "2160", VAT_NET: "2125",
};
export const CASH_CODES = ["1101", "1102", "1110"];
const VAT_ROLE = { "1160": "input", "2120": "output" };

// ------------------------------------------------------------------ دليل الحسابات
export const ACCOUNTS = new Map();
for (const r of CHART_DATA) ACCOUNTS.set(r.code, { ...r });
for (const a of ACCOUNTS.values()) {
  a.isCash = a.cf === "cash";
  a.vatRole = VAT_ROLE[a.code] || null;
  a.contra = a.subtype === "contra";
  const parent = a.parent ? ACCOUNTS.get(a.parent) : null;
  // التصنيف المستخدم في القوائم (يرث الحساب المقابل تصنيف أبيه)
  let st = a.subtype;
  if (a.contra) st = parent && parent.subtype !== "contra" ? parent.subtype : "";
  if (a.type === "asset" || a.type === "liability") a.group = st === "non_current" ? "non_current" : (st === "current" ? "current" : (a.contra ? "non_current" : "current"));
  else if (a.type === "equity") a.group = { capital: "share_capital", retained_earnings: "retained_earnings", owner_current: "partners" }[st] || (a.code === CODES.STATUTORY ? "statutory_reserve" : "other_reserves");
  else if (a.type === "revenue") a.group = st === "other" ? "other" : "operating";
  else a.group = a.code === "5225" ? "selling" : ({ cost_of_sales: "cost_of_revenue", operating: "admin", finance: "finance", zakat: "zakat", other: "other" }[st] || "admin");
  a.debitNormal = a.type === "asset" || a.type === "expense";
  if (a.contra) a.debitNormal = !a.debitNormal;
  a.cfCategory = a.cf && a.cf !== "cash" ? a.cf
    : a.type === "asset" && a.group === "non_current" ? "investing"
    : a.type === "equity" || (a.type === "liability" && a.group === "non_current") ? "financing" : "operating";
}
export const postable = () => [...ACCOUNTS.values()].filter((a) => a.postable);
export const accountLabel = (code) => { const a = ACCOUNTS.get(code); return a ? `${a.code} - ${a.name}` : code; };

// ------------------------------------------------------------------ المبالغ
export function parseAmount(v) {
  // يقبل الأرقام العربية، والفاصلة للآلاف فقط في مجموعات من ثلاث خانات (1,500.50). يرجع هللات صحيحة أو NaN
  if (typeof v === "number") v = String(v);
  if (v == null) return NaN;
  // المسافة داخل الرقم فاصل آلاف فقط (1 500)، فـ «1 5» مرفوضة مثل «1,5»
  let s = String(v).trim().replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/٬/g, ",").replace(/٫/g, ".").replace(/[\s\u00a0\u202f\u2009]/g, ",");
  if (s === "") return 0;
  if (!/^(\d{1,3}(,\d{3})+|\d{1,13})(\.\d{1,2})?$/.test(s)) return NaN;
  s = s.replace(/,/g, "");
  const [i, f = ""] = s.split(".");
  if (i.length > 13) return NaN;
  return Number(i) * 100 + Number((f + "00").slice(0, 2));
}
export function fmt(h, { blankZero = false } = {}) {
  if (!h && blankZero) return "";
  const neg = h < 0; h = Math.abs(Math.round(h));
  const s = `${Math.floor(h / 100).toLocaleString("en-US")}.${String(h % 100).padStart(2, "0")}`;
  return neg ? `(${s})` : s;
}
export const vatOn = (net) => Math.round((net * VAT_RATE_BP) / 10000);
export function splitGross(gross) { const net = Math.round((gross * 10000) / (10000 + VAT_RATE_BP)); return [net, gross - net]; }

// ------------------------------------------------------------------ التواريخ
export function today() {
  const d = new Date(Date.now() + 3 * 3600 * 1000); // توقيت الرياض
  return d.toISOString().slice(0, 10);
}
export function monthBounds(day) {
  const [y, m] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [`${y}-${String(m).padStart(2, "0")}-01`, `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}`];
}
export function addDays(day, n) { const d = new Date(day + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
export function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

// ------------------------------------------------------------------ التحقق من القيد
// نفس القائمة في قواعد الأمان (tools/firestore.rules.tpl)
export const VAT_TAGS = new Set(["", "standard", "zero", "export", "exempt", "import", "reverse_charge", "out_of_scope"]);
export function validateEntry({ date, description, lines }, { allowFuture = false } = {}) {
  const errors = [];
  if (!validDate(date)) errors.push("التاريخ غير صحيح.");
  else {
    const y = Number(date.slice(0, 4));
    const maxDate = addDays(today(), 31);
    if (y < 2020) errors.push("لا يُقبل تاريخ قبل 2020.");
    if (!allowFuture && date > maxDate) errors.push("لا يُقبل تاريخ بعد أكثر من شهر من اليوم.");
  }
  if (typeof description !== "string" || !description.trim()) errors.push("البيان مطلوب.");
  if (!Array.isArray(lines) || lines.length < 2) errors.push("القيد المزدوج يحتاج سطرين على الأقل.");
  if (lines && lines.length > MAX_LINES) errors.push(`الحد الأقصى ${MAX_LINES} سطرًا في القيد.`);
  let td = 0, tc = 0;
  (lines || []).forEach((l, i) => {
    const n = i + 1;
    if (!l || typeof l !== "object") { errors.push(`السطر ${n}: غير صالح.`); return; }
    const a = ACCOUNTS.get(l.a);
    if (!a) errors.push(`السطر ${n}: الحساب غير موجود.`);
    else if (!a.postable) errors.push(`السطر ${n}: الحساب ${a.name} حساب رئيسي لا يقبل الترحيل.`);
    const d = l.d || 0, c = l.c || 0;
    if (l.desc != null && typeof l.desc !== "string") errors.push(`السطر ${n}: البيان غير صالح.`);
    if (!VAT_TAGS.has(l.vat || "")) errors.push(`السطر ${n}: نوع ضريبة غير معروف (${l.vat}).`);
    if (!Number.isInteger(d) || !Number.isInteger(c) || d < 0 || c < 0) errors.push(`السطر ${n}: مبلغ غير صحيح.`);
    else if ((d > 0) === (c > 0)) errors.push(`السطر ${n}: يكون السطر مدينًا أو دائنًا فقط، بمبلغ أكبر من صفر.`);
    td += d; tc += c;
  });
  if (td !== tc) errors.push(`القيد غير متوازن: المدين ${fmt(td)} لا يساوي الدائن ${fmt(tc)}.`);
  if (td > 1e13) errors.push("المبلغ كبير جدًا.");
  return errors;
}
export const entryTotal = (e) => e.lines.reduce((s, l) => s + (l.d || 0), 0);
const L = (a, d = 0, c = 0, vat = "", desc = "") => ({ a, d, c, vat, desc });

// ------------------------------------------------------------------ العمليات الجاهزة
// الضيافة والترفيه والوقود: لا تُسترد ضريبتها (المادة 50 من اللائحة التنفيذية لنظام ضريبة القيمة المضافة)
export const NON_RECOVERABLE = new Set(["5221", "5224"]);
// بنود لا تحمل ضريبة قيمة مضافة أصلًا (رواتب، تأمينات، إهلاك، زكاة، تمويل…): النموذج يختار «بلا ضريبة» تلقائيًا
export const NO_VAT = new Set(["5201", "5202", "5208", "5209", "5227", "5300", "5900"]);
export function expenseLines({ account, amount, vat, paidFrom }) {
  const a = ACCOUNTS.get(account);
  if (!a || a.type !== "expense") throw new Error("اختر بند مصروف صحيح.");
  if (NO_VAT.has(account) && vat !== "none") throw new Error(`بند «${a.name}» لا يحمل ضريبة قيمة مضافة. اختر «بلا ضريبة».`);
  if (vat === "reverse_charge") {
    const v = vatOn(amount);
    if (NON_RECOVERABLE.has(account)) return [L(account, amount + v, 0, ""), L(paidFrom, 0, amount), L(CODES.OUTPUT_VAT, 0, v)];
    return [L(account, amount, 0, "reverse_charge"), L(CODES.INPUT_VAT, v, 0), L(paidFrom, 0, amount), L(CODES.OUTPUT_VAT, 0, v)];
  }
  let net = amount, v = 0;
  if (vat === "standard_inclusive") [net, v] = splitGross(amount);
  else if (vat === "standard_exclusive") v = vatOn(amount);
  if (v && NON_RECOVERABLE.has(account)) {
    // ضريبة غير قابلة للاسترداد (المادة 50 من اللائحة التنفيذية): تُحمَّل على المصروف نفسه
    return [L(account, net + v, 0, ""), L(paidFrom, 0, net + v)];
  }
  const cat = v ? "standard" : "";
  const lines = [L(account, net, 0, cat)];
  if (v) lines.push(L(CODES.INPUT_VAT, v, 0));
  lines.push(L(paidFrom, 0, net + v));
  return lines;
}
export function otherPaymentLines({ kind, amount, vat, paidFrom }) {
  if (![CODES.PARTNERS, CODES.SUPPLIER_ADV, CODES.PREPAID, CODES.ZAKAT_PAYABLE, CODES.VAT_NET].includes(kind)) throw new Error("نوع دفعة غير معروف.");
  if ((kind === CODES.ZAKAT_PAYABLE || kind === CODES.VAT_NET) && vat !== "none") throw new Error("سداد الزكاة أو الضريبة للهيئة بلا ضريبة.");
  if (kind === CODES.PARTNERS && vat !== "none") throw new Error("مسحوبات الملاك لا تحمل ضريبة مدخلات.");
  if (kind === CODES.SUPPLIER_ADV && vat !== "none") throw new Error("الدفعة المقدمة لمورد خارجي بلا ضريبة؛ ضريبة البضاعة المستوردة تُدفع في الجمارك عند الاستلام.");
  let net = amount, v = 0;
  if (vat === "standard_inclusive") [net, v] = splitGross(amount);
  else if (vat === "standard_exclusive") v = vatOn(amount);
  const lines = [L(kind, net, 0, v ? "standard" : "")];
  if (v) lines.push(L(CODES.INPUT_VAT, v, 0));
  lines.push(L(paidFrom, 0, net + v));
  return lines;
}
export function revenueLines({ account, amount, vat, receivedIn }) {
  const a = ACCOUNTS.get(account);
  if (!a || a.type !== "revenue") throw new Error("اختر نوع إيراد صحيح.");
  const v = vat === "standard" ? vatOn(amount) : 0;
  const lines = [L(receivedIn, amount + v, 0), L(account, 0, amount, vat)];
  if (v) lines.push(L(CODES.OUTPUT_VAT, 0, v));
  return lines;
}
export const capitalLines = ({ amount, toAccount }) => [L(toAccount, amount), L(CODES.CAPITAL, 0, amount)];
export function savingsLines({ kind, amount }) {
  return kind === "reserve"
    ? [L(CODES.RETAINED, amount), L(CODES.RESERVE, 0, amount)]
    : [L(CODES.SAVINGS_BANK, amount), L(CODES.BANK, 0, amount)];
}
export function reversalLines(entry, date) {
  if (date && date < entry.date) throw new Error("تاريخ القيد العكسي لا يكون قبل تاريخ القيد الأصلي.");
  if (entry.reversalOf) throw new Error("لا يُعكس القيد العكسي؛ أنشئ قيدًا صحيحًا جديدًا.");
  if (entry.reversedBy) throw new Error("هذا القيد معكوس مسبقًا.");
  if (entry.isClosing) throw new Error("قيد الإقفال لا يُعكس من هنا.");
  return entry.lines.map((l) => L(l.a, l.c || 0, l.d || 0, l.vat || "", l.desc || ""));
}

// ------------------------------------------------------------------ الأرصدة
const net = (l) => (l.d || 0) - (l.c || 0);
const inRange = (e, start, end) => (!start || e.date >= start) && (!end || e.date <= end);
export function sortEntries(entries) {
  return [...entries].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : (x.seq || 0) - (y.seq || 0)));
}
/** صافي المدين لكل حساب في الفترة (موجب = مدين). */
export function balances(entries, { start, end } = {}) {
  const b = new Map();
  for (const e of entries) {
    if (e.isClosing || !inRange(e, start, end)) continue;
    for (const l of e.lines) b.set(l.a, (b.get(l.a) || 0) + net(l));
  }
  return b;
}
export function accountBalance(entries, code, opts) {
  const a = ACCOUNTS.get(code);
  const b = balances(entries, opts);
  let n = 0;
  for (const [c, v] of b) if (c === code || (c.startsWith(code) && ACCOUNTS.get(c)?.type === a.type)) n += v;
  return a.debitNormal ? n : -n;
}
const presented = (a, n) => (a.type === "asset" || a.type === "expense" ? n : -n);
const profitBetween = (entries, start, end) => {
  let t = 0;
  for (const [c, v] of balances(entries, { start, end })) { const t2 = ACCOUNTS.get(c)?.type; if (t2 === "revenue" || t2 === "expense") t -= v; }
  return t;
};
function section(title, b, pred) {
  const lines = [];
  for (const a of ACCOUNTS.values()) if (pred(a) && b.get(a.code)) lines.push({ code: a.code, label: a.name, amount: presented(a, b.get(a.code)) });
  return { title, lines, total: lines.reduce((s, l) => s + l.amount, 0) };
}

export function accountStatement(entries, code, start, end) {
  const a = ACCOUNTS.get(code);
  const sign = a.debitNormal ? 1 : -1;
  const opening = start ? accountBalance(entries, code, { end: addDays(start, -1) }) : 0;
  let running = opening;
  const rows = [];
  for (const e of sortEntries(entries)) {
    if (e.isClosing || !inRange(e, start, end)) continue;
    for (const l of e.lines) if (l.a === code) {
      running += sign * net(l);
      rows.push({ date: e.date, number: e.number, id: e.id, description: l.desc || e.description, d: l.d || 0, c: l.c || 0, balance: running });
    }
  }
  return { account: a, opening, rows, closing: running };
}

// ------------------------------------------------------------------ ميزان المراجعة
/** الإيرادات والمصروفات قبل بداية السنة المالية تُرحَّل إلى الأرباح المبقاة. */
export function trialBalance(entries, start, end) {
  const fyStart = end.slice(0, 4) + "-01-01";
  const rows = new Map();
  const row = (code) => rows.get(code) || rows.set(code, { code, name: ACCOUNTS.get(code)?.name || code, opening: 0, d: 0, c: 0 }).get(code);
  for (const e of entries) {
    if (e.isClosing || e.date > end) continue;
    for (const l of e.lines) {
      const a = ACCOUNTS.get(l.a);
      const pl = a && (a.type === "revenue" || a.type === "expense");
      const code = pl && e.date < fyStart ? CODES.RETAINED : l.a;
      const r = row(code);
      if (start && e.date < start) r.opening += net(l);
      else { r.d += l.d || 0; r.c += l.c || 0; }
    }
  }
  const list = [...rows.values()].filter((r) => r.opening || r.d || r.c).sort((x, y) => (x.code < y.code ? -1 : 1));
  for (const r of list) { r.closing = r.opening + r.d - r.c; r.cd = Math.max(r.closing, 0); r.cc = Math.max(-r.closing, 0); }
  const sum = (k) => list.reduce((s, r) => s + r[k], 0);
  return { rows: list, totalD: sum("cd"), totalC: sum("cc"), periodD: sum("d"), periodC: sum("c"), balanced: sum("cd") === sum("cc") && sum("d") === sum("c") };
}

// ------------------------------------------------------------------ قائمة الدخل
export function incomeStatement(entries, start, end) {
  const b = balances(entries, { start, end });
  const sec = (title, type, group) => section(title, b, (a) => a.type === type && a.group === group);
  const s = {
    revenue: sec("الإيرادات", "revenue", "operating"),
    cost: sec("تكلفة الإيرادات", "expense", "cost_of_revenue"),
    selling: sec("مصروفات البيع والتسويق", "expense", "selling"),
    admin: sec("المصروفات العمومية والإدارية", "expense", "admin"),
    otherIncome: sec("إيرادات أخرى", "revenue", "other"),
    otherExpenses: sec("مصروفات أخرى", "expense", "other"),
    finance: sec("تكاليف التمويل", "expense", "finance"),
    zakat: sec("الزكاة", "expense", "zakat"),
  };
  s.gross = s.revenue.total - s.cost.total;
  s.operating = s.gross - s.selling.total - s.admin.total + s.otherIncome.total - s.otherExpenses.total;
  s.beforeZakat = s.operating - s.finance.total;
  s.net = s.beforeZakat - s.zakat.total;
  return s;
}

// ------------------------------------------------------------------ المركز المالي
export function financialPosition(entries, asOf) {
  const fyStart = asOf.slice(0, 4) + "-01-01";
  const b = balances(entries, { end: asOf });
  const sec = (title, type, group) => section(title, b, (a) => a.type === type && a.group === group);
  const equity = section("حقوق الملكية", b, (a) => a.type === "equity");
  const prior = profitBetween(entries, null, addDays(fyStart, -1));
  const current = profitBetween(entries, fyStart, asOf);
  if (prior) equity.lines.push({ label: "أرباح (خسائر) سنوات سابقة غير مقفلة", amount: prior });
  equity.lines.push({ label: "صافي ربح (خسارة) الفترة", amount: current });
  equity.total = equity.lines.reduce((s, l) => s + l.amount, 0);
  const p = {
    ca: sec("الأصول المتداولة", "asset", "current"), nca: sec("الأصول غير المتداولة", "asset", "non_current"),
    cl: sec("المطلوبات المتداولة", "liability", "current"), ncl: sec("المطلوبات غير المتداولة", "liability", "non_current"),
    equity,
  };
  p.assets = p.ca.total + p.nca.total;
  p.liabilities = p.cl.total + p.ncl.total;
  p.balanced = p.assets === p.liabilities + equity.total;
  return p;
}

// ------------------------------------------------------------------ التدفقات النقدية (الطريقة المباشرة)
export function cashFlows(entries, start, end) {
  const buckets = { operating: new Map(), investing: new Map(), financing: new Map() };
  for (const e of entries) {
    if (e.isClosing || !inRange(e, start, end)) continue;
    const cashDelta = e.lines.reduce((s, l) => s + (ACCOUNTS.get(l.a)?.isCash ? net(l) : 0), 0);
    if (!cashDelta) continue;
    for (const l of e.lines) {
      const a = ACCOUNTS.get(l.a);
      if (!a || a.isCash) continue;
      const m = buckets[a.cfCategory];
      m.set(a.code, (m.get(a.code) || 0) - net(l));
    }
  }
  const build = (title, key) => {
    const lines = [...buckets[key]].filter(([, v]) => v).sort().map(([code, amount]) => ({ code, label: ACCOUNTS.get(code).name, amount }));
    return { title, lines, total: lines.reduce((s, l) => s + l.amount, 0) };
  };
  const cashAt = (d) => { const b = balances(entries, { end: d }); return CASH_CODES.reduce((s, c) => s + (b.get(c) || 0), 0); };
  const r = {
    operating: build("التدفقات النقدية من الأنشطة التشغيلية", "operating"),
    investing: build("التدفقات النقدية من الأنشطة الاستثمارية", "investing"),
    financing: build("التدفقات النقدية من الأنشطة التمويلية", "financing"),
    opening: cashAt(addDays(start, -1)), closing: cashAt(end),
  };
  r.netChange = r.operating.total + r.investing.total + r.financing.total;
  r.reconciles = r.opening + r.netChange === r.closing;
  return r;
}

// ------------------------------------------------------------------ التغيرات في حقوق الملكية
export const EQUITY_COLUMNS = [
  ["share_capital", "رأس المال"], ["statutory_reserve", "الاحتياطي النظامي"], ["other_reserves", "احتياطيات أخرى"],
  ["partners", "جاري الشركاء ومسحوباتهم"], ["retained_earnings", "الأرباح المبقاة"],
];
export function equityChanges(entries, start, end) {
  const empty = () => Object.fromEntries(EQUITY_COLUMNS.map(([k]) => [k, 0]));
  const opening = empty();
  for (const [c, v] of balances(entries, { end: addDays(start, -1) })) {
    const a = ACCOUNTS.get(c);
    if (a?.type === "equity") opening[a.group] -= v;
  }
  opening.retained_earnings += profitBetween(entries, null, addDays(start, -1));
  const profit = empty(); profit.retained_earnings = profitBetween(entries, start, end);
  const labels = { capital: "زيادة (تخفيض) رأس المال", partners: "مساهمات ومسحوبات الشركاء", transfer: "تحويل بين بنود حقوق الملكية", other: "حركات أخرى" };
  const mv = {};
  for (const e of entries) {
    if (e.isClosing || !inRange(e, start, end)) continue;
    const eq = e.lines.filter((l) => ACCOUNTS.get(l.a)?.type === "equity");
    if (!eq.length) continue;
    const onlyEq = eq.length === e.lines.length;
    for (const l of eq) {
      const a = ACCOUNTS.get(l.a);
      const kind = onlyEq ? "transfer" : a.group === "share_capital" ? "capital" : a.group === "partners" ? "partners" : "other";
      (mv[kind] ||= empty())[a.group] -= net(l);
    }
  }
  const rows = [{ label: "الرصيد في بداية الفترة", amounts: opening }, { label: "صافي ربح (خسارة) الفترة", amounts: profit }];
  for (const k of ["capital", "partners", "transfer", "other"]) if (mv[k]) rows.push({ label: labels[k], amounts: mv[k] });
  const closing = empty();
  for (const r of rows) for (const k in r.amounts) closing[k] += r.amounts[k];
  rows.push({ label: "الرصيد في نهاية الفترة", amounts: closing });
  for (const r of rows) r.total = Object.values(r.amounts).reduce((s, v) => s + v, 0);
  return { rows };
}

// ------------------------------------------------------------------ إقرار ضريبة القيمة المضافة
const SALES_BOXES = { standard: [1, "المبيعات الخاضعة للنسبة الأساسية"], zero: [3, "المبيعات المحلية الخاضعة للنسبة الصفرية"], export: [4, "الصادرات"], exempt: [5, "المبيعات المعفاة"] };
const PURCHASE_BOXES = { standard: [7, "المشتريات الخاضعة للنسبة الأساسية"], import: [8, "الاستيرادات الخاضعة لضريبة مدفوعة في الجمارك"], reverse_charge: [9, "الاستيرادات الخاضعة للضريبة بآلية الاحتساب العكسي"], zero: [10, "المشتريات الخاضعة للنسبة الصفرية"], exempt: [11, "المشتريات المعفاة"] };
const TAXABLE_SALES = ["standard"], TAXABLE_PURCHASES = ["standard", "import", "reverse_charge"];
export function vatReturn(entries, start, end) {
  const box = ([n, label]) => ({ n, label, amount: 0, adjustment: 0, vat: 0 });
  const sales = Object.fromEntries(Object.entries(SALES_BOXES).map(([k, v]) => [k, box(v)]));
  const purchases = Object.fromEntries(Object.entries(PURCHASE_BOXES).map(([k, v]) => [k, box(v)]));
  const warnings = [];
  const assign = (vat, bases, taxable, boxes, id, side) => {
    if (!vat) return;
    const tb = taxable.reduce((s, k) => s + (bases[k] || 0), 0);
    if (!tb) { warnings.push(`${id}: ضريبة ${side} ${fmt(vat)} بلا مبلغ خاضع في القيد`); return; }
    if (Math.abs(vatOn(tb) - vat) > 5) warnings.push(`${id}: ضريبة ${side} المقيدة ${fmt(vat)} تختلف عن 15% من الصافي (${fmt(vatOn(tb))})`);
    const keys = taxable.filter((k) => bases[k]);
    let done = 0;
    keys.forEach((k, i) => { const sh = i === keys.length - 1 ? vat - done : Math.round((vat * bases[k]) / tb); done += sh; boxes[k].vat += sh; });
  };
  for (const e of entries) {
    if (e.isClosing || !inRange(e, start, end)) continue;
    let outVat = 0, inVat = 0;
    const sb = {}, pb = {};
    for (const l of e.lines) {
      const a = ACCOUNTS.get(l.a);
      if (!a) continue;
      if (a.vatRole === "output") { outVat -= net(l); continue; }
      if (a.vatRole === "input") { inVat += net(l); continue; } // حسابات الضريبة ليست مشتريات ولا مبيعات
      if (!l.vat || l.vat === "out_of_scope") continue;
      if (a.type === "revenue") { if (SALES_BOXES[l.vat]) sb[l.vat] = (sb[l.vat] || 0) - net(l); }
      else if (PURCHASE_BOXES[l.vat]) pb[l.vat] = (pb[l.vat] || 0) + net(l);
    }
    for (const [k, v] of Object.entries(sb)) if (v) sales[k][v < 0 ? "adjustment" : "amount"] += v;
    for (const [k, v] of Object.entries(pb)) if (v) purchases[k][v < 0 ? "adjustment" : "amount"] += v;
    const rcVat = pb.reverse_charge ? vatOn(pb.reverse_charge) : 0;
    assign(outVat - rcVat, sb, TAXABLE_SALES, sales, e.number, "مخرجات");
    assign(inVat, pb, TAXABLE_PURCHASES, purchases, e.number, "مدخلات");
  }
  const total = (boxes, n, label) => { const t = { n, label, amount: 0, adjustment: 0, vat: 0 }; for (const b of Object.values(boxes)) { t.amount += b.amount; t.adjustment += b.adjustment; t.vat += b.vat; } return t; };
  const r = { sales: Object.values(sales), purchases: Object.values(purchases), warnings };
  r.totalSales = total(sales, 6, "إجمالي المبيعات");
  r.totalPurchases = total(purchases, 12, "إجمالي المشتريات");
  r.rcOutput = purchases.reverse_charge.vat;
  r.due = r.totalSales.vat + r.rcOutput - r.totalPurchases.vat;
  return r;
}

// ------------------------------------------------------------------ المصروفات والموازنة
export function expenseSummary(entries, start, end, by = "day") {
  const out = new Map();
  for (const e of entries) {
    if (e.isClosing || !inRange(e, start, end)) continue;
    for (const l of e.lines) {
      if (ACCOUNTS.get(l.a)?.type !== "expense") continue;
      const p = by === "month" ? e.date.slice(0, 7) : e.date;
      const m = out.get(p) || out.set(p, new Map()).get(p);
      m.set(l.a, (m.get(l.a) || 0) + net(l));
    }
  }
  return [...out].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([period, m]) => {
    const items = [...m].filter(([, v]) => v).sort().map(([code, v]) => ({ code, name: ACCOUNTS.get(code).name, amount: v }));
    return { period, items, total: items.reduce((s, i) => s + i.amount, 0) };
  });
}
export const PLAN_KINDS = [["expense_budget", "موازنة مصروفات"], ["revenue_budget", "موازنة إيرادات"], ["savings_target", "هدف ادخار"], ["capex", "مصروفات رأسمالية مخططة"]];
export function budgetVsActual(entries, plans, year, month, kind) {
  const mm = String(month).padStart(2, "0");
  const [start, end] = monthBounds(`${year}-${mm}-01`);
  return plans.filter((p) => p.kind === kind && p.year === year && p.month === month).map((p) => {
    const a = ACCOUNTS.get(p.account);
    let n = 0;
    for (const e of entries) if (!e.isClosing && inRange(e, start, end)) for (const l of e.lines) if (l.a === p.account) n += net(l);
    const actual = a.debitNormal ? n : -n;
    return { id: p.id, code: p.account, name: a.name, planned: p.amount, actual, variance: p.amount - actual, note: p.note || "" };
  });
}
export function dashboard(entries, plans, day) {
  const [ms, me] = monthBounds(day);
  const bal = (c) => accountBalance(entries, c);
  let monthExp = 0;
  for (const e of entries) if (!e.isClosing && inRange(e, ms, me)) for (const l of e.lines) if (ACCOUNTS.get(l.a)?.type === "expense") monthExp += net(l);
  const year = Number(day.slice(0, 4));
  const target = plans.filter((p) => p.kind === "savings_target" && p.year === year).reduce((s, p) => s + p.amount, 0);
  return {
    cash: CASH_CODES.reduce((s, c) => s + bal(c), 0), capital: bal(CODES.CAPITAL), monthExp,
    savings: bal(CODES.SAVINGS_BANK) + bal(CODES.RESERVE), savingsTarget: target,
    profitYTD: profitBetween(entries, `${year}-01-01`, day),
  };
}

// نفس فحص قواعد الأمان للمبالغ المخططة (يُستعمل قبل الاستيراد حتى لا يُكتب شيء من ملف فيه خطأ)
export function validatePlan(p) {
  const errs = [];
  if (!p || typeof p !== "object") return ["سطر غير صالح."];
  if (!PLAN_KINDS.some(([k]) => k === p.kind)) errs.push(`نوع غير معروف (${p.kind}).`);
  const a = ACCOUNTS.get(p.account);
  if (!a || !a.postable) errs.push(`الحساب ${p.account} غير موجود أو لا يقبل الترحيل.`);
  if (!Number.isInteger(p.year) || p.year < 2020 || p.year > 2100) errs.push("السنة غير صحيحة.");
  if (!Number.isInteger(p.month) || p.month < 1 || p.month > 12) errs.push("الشهر غير صحيح.");
  if (!Number.isInteger(p.amount) || p.amount < 0 || p.amount >= 1e13) errs.push("المبلغ غير صحيح.");
  if (p.note != null && typeof p.note !== "string") errs.push("الملاحظة غير صحيحة.");
  if (p.id !== undefined && p.id !== `${p.kind}_${p.account}_${p.year}_${p.month}`) errs.push("المعرّف لا يطابق النوع والحساب والفترة.");
  return errs;
}
