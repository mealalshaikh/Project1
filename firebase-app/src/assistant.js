// المساعد المحاسبي: يقرأ وصف العملية ويقترح الحساب والتصنيف والقيد، ويجيب عن أسئلة محاسبية شائعة.
// يعمل داخل المتصفح بالكامل، بلا إنترنت ولا أي خدمة مدفوعة. الاقتراح للمساعدة فقط، والقرار للمحاسب.
// منقول من النظام القديم (assistant/ في Django): نفس القواعد والكلمات والإجابات (assistant-data.json).
import DATA from "./assistant-data.json";
import { ACCOUNTS, fmt } from "./ledger.js";

const W = DATA.words;
export const RULES = DATA.rules;
const RULES_BY_KEY = Object.fromEntries(RULES.map((r) => [r.key, r]));
const PERIODIC_EXPENSES = new Set(["5203", "5204", "5205", "5206", "5207", "5210"]);
// [افتراض] حد الرسملة: ما دونه يُصرف مباشرة. سياسة تقررها الشركة؛ الافتراضي 2,000 ر.س
export const CAPITALIZATION_THRESHOLD = 200000; // بالهللة
export const OTHER_PAYMENT_KINDS = new Set(["3500", "1155", "1150"]);

// ------------------------------------------------------------------ تطبيع النص العربي
const TASHKEEL = /[ؐ-ًؚ-ٰٟـ]/g;
const TRANS = { "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ة": "ه", "ى": "ي", "ؤ": "و", "ئ": "ي", "٫": ".", "٬": ",", "،": " ", "؛": " ", "؟": " " };
const TOKEN = /[0-9a-zء-ي%]+/g;
const PREFIXES = ["وبال", "وال", "بال", "فال", "كال", "ولل", "لل", "ال", "ب", "ل", "ك"];

export function normalize(text) {
  return String(text || "").toLowerCase().replace(TASHKEEL, "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[أإآٱةىؤئ٫٬،؛؟]/g, (c) => TRANS[c]);
}
function variants(token) {
  const forms = new Set([token]);
  if ((token[0] === "و" || token[0] === "ف") && token.length > 3) forms.add(token.slice(1));
  for (const form of [...forms]) for (const p of PREFIXES) if (form.startsWith(p) && form.length - p.length >= 2) forms.add(form.slice(p.length));
  return [...forms];
}
const tokensOf = (s) => s.match(TOKEN) || [];

// نص مُطبَّع: المطابقة على بداية الكلمة بعد حذف السوابق، فتطابق «اعلان» كلمة «والإعلانات» ولا تطابق «ماء» كلمة «أسماء»
export class Text {
  constructor(raw) {
    this.raw = raw || "";
    this.norm = normalize(this.raw);
    this.tokens = tokensOf(this.norm).map(variants);
  }
  has(phrase) {
    const words = tokensOf(normalize(phrase));
    if (!words.length) return false;
    for (let i = 0; i + words.length <= this.tokens.length; i++) {
      if (words.every((w, j) => this.tokens[i + j].some((v) => v.startsWith(w)))) return true;
    }
    return false;
  }
  any(phrases) { return phrases.some((p) => this.has(p)); }
  matched(phrases) { return phrases.filter((p) => this.has(p)); }
}

// ------------------------------------------------------------------ الحسابات وتصنيفها
const acc = (code) => ACCOUNTS.get(code) || { code, name: code, type: "", subtype: "", freq: "" };
export const accountName = (code) => acc(code).name;
export function category(code) {
  const a = acc(code);
  if (a.type === "expense") {
    if (code === "5100") return ["تكلفة المبيعات", "قائمة الدخل"];
    if (code === "5900") return ["مصروف زكاة", "قائمة الدخل"];
    if (code === "5300") return ["مصروف تمويلي", "قائمة الدخل"];
    if (a.freq === "daily") return ["مصروف يومي (متغير)", "قائمة الدخل"];
    if (a.freq === "monthly") return ["مصروف شهري (ثابت ومتكرر)", "قائمة الدخل"];
    return ["مصروف تشغيلي غير متكرر", "قائمة الدخل"];
  }
  if (a.type === "asset") return [a.subtype === "non_current" ? "أصل غير متداول" : "أصل متداول", "قائمة المركز المالي"];
  if (a.type === "liability") return [a.subtype === "non_current" ? "التزام غير متداول" : "التزام متداول", "قائمة المركز المالي"];
  if (a.type === "equity") return [a.subtype === "owner_current" ? "حقوق ملكية (مسحوبات/جاري الشركاء)" : "حقوق ملكية", "قائمة المركز المالي والتغيرات في حقوق الملكية"];
  if (a.type === "revenue") return ["إيراد", "قائمة الدخل"];
  return ["", ""];
}

const MONTH_WORDS = [
  [/سنتين|عامين|24 شهر/, 24], [/(?:12|اثني عشر|اثنا عشر) ?(?:شهر|اشهر)|سنوي|لمده سنه|سنه كامله|عن سنه|لسنه|عام كامل/, 12],
  [/(?:سته|ست|6) ?(?:اشهر|شهور)|نص سنه|نصف سنه/, 6], [/(?:ثلاثه|ثلاث|3) ?(?:اشهر|شهور)|ربع سنه/, 3], [/شهرين/, 2],
];
export function monthsCovered(text) {
  const m = text.norm.match(/(\d+)\s*(?:شهر|اشهر|شهور)/);
  if (m && Number(m[1]) > 0 && Number(m[1]) <= 120) return Number(m[1]);
  for (const [re, n] of MONTH_WORDS) if (re.test(text.norm)) return n;
  return null;
}

function source(text, def = "1101") {
  if (text.any(W.PETTY_WORDS)) return "1102";
  if (text.any(W.CASH_WORDS)) return "1101";
  if (text.any(W.BANK_WORDS)) return "1110";
  return def;
}
const CONF_LABEL = { high: "واثق", medium: "مرجّح", low: "غير متأكد" };

// ------------------------------------------------------------------ التصنيف
// amount بالهللة (عدد صحيح) أو null. يرجع الاقتراح، أو null إن كان النص فارغًا
export function classify(description, amount = null) {
  const text = new Text(description);
  if (!text.tokens.length) return null;
  amount = Number.isInteger(amount) && amount > 0 ? amount : null;

  const scored = RULES.map((r) => { const hits = text.matched(r.keywords); return [hits.reduce((s, h) => s + h.length, 0), hits, r]; })
    .filter((s) => s[0] > 0).sort((a, b) => b[0] - a[0]);
  let notes = [], rule, hits, confidence;
  if (scored.length) {
    const [top, h, r] = scored[0];
    const second = scored.length > 1 ? scored[1][0] : 0;
    rule = r; hits = h;
    confidence = top >= 4 && top >= second * 1.5 ? "high" : "medium";
  } else {
    rule = RULES_BY_KEY.other_expense; hits = []; confidence = "low";
    notes.push("لم أتعرف على البند من الوصف. اكتب وصفًا أوضح (ما الذي اشتُري ولأي غرض)، أو اسأل المحاسب.");
  }
  let { account: code, why, ref, pattern, vat } = rule;
  notes.push(...rule.notes);
  let otherKind = "";
  const months = monthsCovered(text);
  const baseType = acc(code).type;

  // 1) مصروف شخصي للشريك = مسحوبات
  const personalMeal = text.any(W.FOOD_WORDS) && text.any(W.OWNER_WORDS) && !text.any(W.BUSINESS_MEAL_WORDS);
  if (rule.key !== "drawings" && pattern === "pay" && (personalMeal || text.any(["شخصي", "مسحوبات"]))) {
    code = "3500"; pattern = "pay"; vat = "none"; otherKind = "3500";
    why = RULES_BY_KEY.drawings.why; ref = "IAS 1";
    notes = ["إن كانت ضيافة عمل موثقة (اجتماع مع عميل أو مورد) فهي مصروف ضيافة 5221 لا مسحوبات."];
    if (personalMeal) confidence = "high";
  } else if (rule.key === "drawings") otherKind = "3500";

  const advance = text.any(W.ADVANCE_WORDS);
  if (code !== "3500" && pattern === "pay" && advance && ["expense", "asset"].includes(baseType)
      && (text.any(W.GOODS_WORDS) || code === "1140") && code !== "1170") {
    // 2) دفعة مقدمة لمورد قبل استلام البضاعة أو الخدمة
    code = "1155"; otherKind = "1155";
    why = "ما يُدفع للمورد قبل استلام البضاعة أصل متداول (دفعة مقدمة)، وعند الاستلام يُقفل في المخزون أو المصروف المناسب.";
    ref = "IAS 2 / إطار المفاهيم"; confidence = "high";
    notes = ["عند استلام البضاعة يُحوَّل المبلغ من 1155 إلى المخزون 1140 مع باقي القيمة.", "إن صدرت فاتورة ضريبية بالدفعة المقدمة تُسجَّل ضريبة المدخلات عليها."];
  } else if (PERIODIC_EXPENSES.has(code) && pattern === "pay" && ((months && months > 1) || text.any(["مقدم", "مقدما", "سنوي", "سنويا"]))) {
    // 3) مصروف دوري مدفوع عن فترة قادمة = مدفوع مقدمًا
    const exp = code;
    code = "1150"; otherKind = "1150";
    why = `الدفع عن فترة قادمة أصل متداول (مصروف مدفوع مقدمًا)، ويُحمَّل على «${accountName(exp)}» شهريًا بقدر ما يخص كل شهر.`;
    ref = "إطار المفاهيم / IAS 1"; confidence = "high";
    const perMonth = amount && months ? ` أي ${fmt(Math.round(amount / months))} ر.س شهريًا` : "";
    notes = [`كل شهر: مدين ${exp} ${accountName(exp)} / دائن 1150${perMonth}.`, ...rule.notes.filter((n) => n.includes("IFRS 16") && months && months > 12)];
  } else if (baseType === "expense" && pattern === "pay" && code !== "3500" && text.any(["عربون", "دفعه مقدمه", "دفعه اولى", "دفعه اولي", "50%", "نصف قيمه"])) {
    // 4) دفعة مقدمة لمورد خدمة قبل التنفيذ
    const exp = code;
    code = "1155"; otherKind = "1155";
    why = `ما يُدفع مقدمًا لمورد خدمة قبل تنفيذها أصل متداول (دفعة مقدمة)، ويصبح مصروف «${accountName(exp)}» عند استلام الخدمة.`;
    ref = "إطار المفاهيم"; confidence = "medium"; notes = [];
  } else if (rule.capitalizable && pattern === "pay") {
    // 5) حد الرسملة للأجهزة والأثاث
    const t = fmt(CAPITALIZATION_THRESHOLD).replace(".00", "");
    if (amount !== null && amount < CAPITALIZATION_THRESHOLD) {
      code = rule.expense_alt;
      why = `المبلغ أقل من حد الرسملة (${t} ر.س) فيُصرف مباشرة بدل تسجيله أصلًا، وهذا أبسط ولا يؤثر جوهريًا على القوائم.`;
      ref = "IAS 16 / الأهمية النسبية";
      notes = [`[افتراض] حد الرسملة ${t} ر.س سياسة تقررها الشركة، ويمكن تغييره.`];
    } else {
      notes = [...notes, "يُهلك على عمره الإنتاجي (مثلًا 3 سنوات للأجهزة، 5 للأثاث)؛ الإهلاك الشهري مصروف 5209.", `[افتراض] ما قيمته أقل من ${t} ر.س يُصرف مباشرة.`];
    }
  }

  // الطرف المقابل ومصدر الدفع
  let src;
  const onCredit = pattern === "pay" && text.any(W.CREDIT_WORDS) && !["3500", "1155", "1150", "1170"].includes(code);
  if (onCredit) {
    src = { 5201: "2140", 5202: "2150" }[code] || (acc(code).type !== "expense" || code === "1140" ? "2110" : "2130");
    if (["5230", "5231", "5232", "5225", "5210"].includes(code) || text.any(W.GOODS_WORDS)) src = "2110";
    notes.push(`لم يُدفع بعد، فيُسجَّل المبلغ التزامًا على الشركة (${accountName(src)} ${src}) ويُثبت المصروف الآن (أساس الاستحقاق).`);
  } else if (pattern === "receive") {
    src = code === "4100" && text.any(W.CREDIT_WORDS) ? "1130" : source(text, "1110");
    if (src === "1130") notes.push("بيع بالأجل: يُسجَّل على العميل (ذمم مدينة 1130) حتى يُحصَّل.");
  } else {
    const bankDefault = PERIODIC_EXPENSES.has(code) || ["5201", "5202"].includes(code) || (amount || 0) >= 100000;
    src = source(text, bankDefault ? "1110" : "1101");
  }

  // ضريبة القيمة المضافة
  let vatMode = "none";
  if (vat === "standard" && (pattern === "pay" || pattern === "receive")) {
    vatMode = pattern === "pay" && text.any(W.FOREIGN_WORDS) ? "reverse_charge" : "standard_inclusive";
  }
  if (["3500", "1170", "1120", "1102"].includes(code)) vatMode = "none";

  const lines = entryLines(code, pattern, src, amount, vatMode);
  if (vatMode === "standard_inclusive") notes.push("افترضت أن المبلغ شامل ضريبة 15% وعليه فاتورة ضريبية باسم الشركة؛ بدون فاتورة ضريبية لا تُسترد الضريبة ويُسجَّل المبلغ كاملًا.");
  else if (vatMode === "reverse_charge") notes.push("مورد خارج المملكة: احتساب عكسي، تُسجَّل ضريبة مدخلات ومخرجات بنفس المبلغ فلا أثر نقدي (اختر «مورد خارج المملكة» في نموذج المصروف).");
  if (pattern === "pay" && !onCredit && !text.any([...W.CASH_WORDS, ...W.BANK_WORDS, ...W.PETTY_WORDS])) notes.push(`افترضت الدفع من «${accountName(src)}»؛ غيّره حسب الواقع (الصندوق، البنك، العهدة).`);

  const alternatives = [];
  for (const [, , r] of scored.slice(1)) {
    if (r.account !== code && !alternatives.some((a) => a.code === r.account)) alternatives.push({ code: r.account, name: accountName(r.account), category: category(r.account)[0] });
    if (alternatives.length === 2) break;
  }
  let action = "journal";
  if (code === "3500" || code === "1155" || code === "1150") { action = "other_payment"; otherKind = otherKind || code; }
  else if (acc(code).type === "expense" && pattern === "pay") action = "expense";

  const [cat, statement] = category(code);
  return {
    text: String(description).trim(), code, name: accountName(code), category: cat, statement, confidence, confidenceLabel: CONF_LABEL[confidence],
    why, ref, lines, notes: [...new Set(notes)], alternatives, matched: hits, action, otherKind, vat: vatMode, paidFrom: src, amount,
    isExpense: acc(code).type === "expense",
  };
}

// أسطر القيد المقترح: { side: "d"|"c", code, amount (هللة أو null), note }
function entryLines(code, pattern, src, amount, vatMode) {
  let net = null, v = null;
  if (amount !== null) {
    if (vatMode === "standard_inclusive") { net = Math.round(amount * 100 / 115); v = amount - net; }
    else { net = amount; v = vatMode === "reverse_charge" ? Math.round(amount * 15 / 100) : null; }
  }
  const l = (side, c, a, note = "") => ({ side, code: c, name: accountName(c), amount: a, note });
  if (pattern === "pay") {
    const out = [l("d", code, net)];
    if (vatMode === "standard_inclusive") out.push(l("d", "1160", v, "ضريبة المدخلات 15%"), l("c", src, amount));
    else if (vatMode === "reverse_charge") out.push(l("d", "1160", v, "احتساب عكسي"), l("c", "2120", v, "احتساب عكسي"), l("c", src, amount));
    else out.push(l("c", src, amount));
    return out;
  }
  if (pattern === "receive") {
    const out = [l("d", src, amount), l("c", code, net)];
    if (vatMode === "standard_inclusive") out.push(l("c", "2120", v, "ضريبة المخرجات 15%"));
    return out;
  }
  return [l("d", code, amount), l("c", "1110", amount)]; // settle / transfer
}

// ------------------------------------------------------------------ الأسئلة الشائعة
export const FAQ = DATA.faq;
export function looksLikeQuestion(raw) {
  raw = raw || "";
  const words = new Text(raw).norm.split(/\s+/).filter(Boolean);
  return raw.includes("؟") || raw.includes("?") || (words.length > 0 && DATA.question_words.includes(words[0]));
}
export function answer(raw, limit = 2) {
  const text = new Text(raw);
  return FAQ.map((item) => [text.matched(item.keys).reduce((s, h) => s + h.length, 0), item])
    .filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, item]) => item);
}

// سؤال أو وصف عملية: يرجع { answers, suggestion, isQuestion } كما في صفحة المساعد القديمة
export function ask(q, amount = null) {
  const isQuestion = looksLikeQuestion(q);
  const answers = answer(q);
  let suggestion = classify(q, amount);
  // سؤال عام لا يصف عملية: لا داعي لاقتراح حساب «غير متأكد»
  if (suggestion && suggestion.confidence === "low" && (answers.length || isQuestion)) suggestion = null;
  if (suggestion && isQuestion && answers.length && !amount) suggestion.secondary = true;
  return { answers, suggestion, isQuestion };
}

// ------------------------------------------------------------------ مراجعة القيود المسجّلة
// إن كان بيان القيد يدل بثقة على حساب غير الذي سُجّل فيه، ينبّه المحاسب
export function reviewEntries(entries, limit = 300) {
  const list = entries.filter((e) => !e.isClosing && !e.reversalOf && !e.reversedBy)
    .sort((a, b) => (a.date === b.date ? (b.number > a.number ? 1 : -1) : b.date > a.date ? 1 : -1)).slice(0, limit);
  const flags = [];
  for (const e of list) {
    const codes = new Set(e.lines.map((l) => l.a));
    const debit = e.lines.filter((l) => l.d > 0 && ["expense", "asset", "equity"].includes(acc(l.a).type) && !["1160", "1101", "1102", "1110"].includes(l.a));
    if (!debit.length) continue;
    const s = classify(e.description);
    if (!s || s.confidence !== "high" || codes.has(s.code)) continue;
    const posted = debit[0].a;
    flags.push({ entry: e, posted, postedName: accountName(posted), suggestion: s, serious: acc(posted).type !== acc(s.code).type });
  }
  flags.sort((a, b) => Number(!a.serious) - Number(!b.serious));
  return flags.slice(0, 20);
}

export const EXAMPLES = [
  ["غداء الشركاء في مطعم", "240"], ["إعلان سناب شات", "3000"], ["إيجار المستودع لمدة سنة", "36000"],
  ["دفعة 50% من طلبية المنتجات للمصنع", "40000"], ["لابتوب للمكتب", "4500"], ["فاتورة المصمم لم تُدفع بعد", "2000"],
  ["ما الفرق بين الأصول المتداولة وغير المتداولة؟", ""], ["كيف أسجل الاحتساب العكسي؟", ""],
];
