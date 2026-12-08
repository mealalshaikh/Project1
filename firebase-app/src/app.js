// واجهة النظام المالي لشركة لوكارين (صفحة واحدة على Firebase Hosting).
import * as db from "./db.js";
import * as L from "./ledger.js";
import * as A from "./assistant.js";

const S = { profile: null, entries: [], plans: [], requests: [], activity: [], users: [], ready: { entries: false } };
let unsubs = [];
const app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (h) => `<span class="num">${L.fmt(h)}</span>`;
const canEdit = () => S.profile && (S.profile.role === "owner" || S.profile.role === "accountant");
const isOwner = () => S.profile?.role === "owner";
const ROLE = { owner: "المالك", accountant: "محاسب", partner: "شريك مطّلع" };

// ------------------------------------------------------------------ التنبيهات
let flash = null, flashKeep = false;
function notify(type, text) { flash = { type, text }; showFlash(); }
function showFlash() {
  const box = document.getElementById("flash");
  if (!box) return;
  box.innerHTML = flash ? `<div class="alert alert-${flash.type}" role="status">${esc(flash.text)}</div>` : "";
}
const friendly = (e) => {
  const m = e?.code || "";
  if (m.includes("invalid-credential") || m.includes("wrong-password") || m.includes("user-not-found")) return "البريد أو كلمة المرور غير صحيحة.";
  if (m.includes("too-many-requests")) return "محاولات كثيرة. انتظر قليلًا ثم حاول مرة أخرى.";
  if (m.includes("weak-password")) return "كلمة المرور ضعيفة: 8 أحرف على الأقل.";
  if (m.includes("email-already-in-use")) return "هذا البريد مسجّل مسبقًا.";
  if (m.includes("permission-denied")) return "ليست لديك صلاحية لهذه العملية.";
  if (m.includes("unavailable") || m.includes("network")) return "لا يوجد اتصال بالإنترنت. حاول مرة أخرى.";
  if (m.includes("invalid-email")) return "البريد الإلكتروني غير صحيح.";
  if (m.includes("missing-password")) return "اكتب كلمة المرور.";
  if (m.includes("requires-recent-login")) return "سجّل الدخول من جديد ثم أعد المحاولة.";
  if (m.includes("resource-exhausted") || /quota/i.test(e?.message || "")) return "تجاوز النظام الحد اليومي المجاني من العمليات. يعود العمل تلقائيًا غدًا.";
  if (m.includes("user-disabled")) return "هذا الحساب موقوف.";
  if (m.startsWith("auth/") || m.startsWith("firestore/")) return `تعذّرت العملية (${m}).`;
  return e?.message || "حدث خطأ غير متوقع.";
};

// ------------------------------------------------------------------ القائمة
const NAV = [
  ["الرئيسية", [["dashboard", "لوحة المعلومات", "▦"], ["assistant", "المساعد المحاسبي", "✦"], ["requests", "طلبات الإضافة والتعديل", "✉"], ["activity", "سجل التعديلات", "⟲"], ["users", "حسابات الشركاء", "👤", "owner"], ["backup", "النسخ الاحتياطي والاستيراد", "⛁", "owner"]]],
  ["العمليات اليومية", [["journal", "القيود اليومية", "✎"], ["expenses", "المصروفات اليومية والشهرية", "⇣"]]],
  ["رأس المال والتخطيط", [["capital", "رأس المال وحقوق الملكية", "◆"], ["savings", "المبالغ المدخرة", "◎"], ["budget", "الموازنة المخططة", "▤"]]],
  ["الحسابات والقوائم", [["accounts", "دليل الحسابات", "☰"], ["report/trial-balance", "ميزان المراجعة", "⚖"], ["report/balance-sheet", "قائمة المركز المالي", "①"], ["report/income-statement", "قائمة الدخل", "②"], ["report/cash-flows", "قائمة التدفقات النقدية", "③"], ["report/equity-changes", "قائمة التغيرات في حقوق الملكية", "④"], ["report/vat-return", "إقرار ضريبة القيمة المضافة", "%"]]],
];
function shell(route, body) {
  const nav = NAV.map(([title, items]) => `<div class="section-title">${title}</div>` + items
    .filter((i) => !i[3] || isOwner())
    .map(([slug, label, icon]) => `<a href="#/${slug}" class="${route === slug ? "active" : ""}"><span class="icon" aria-hidden="true">${icon}</span><span>${label}</span></a>`).join("")).join("");
  return `<div class="layout">
  <input type="checkbox" id="nav-toggle" class="nav-toggle">
  <aside class="sidebar">
    <div class="brand"><strong>لوكارين</strong><small>النظام المالي والمحاسبي</small>
      <label for="nav-toggle" class="nav-button" tabindex="0" role="button" aria-label="القائمة">☰ القائمة</label></div>
    <nav class="nav-items">${nav}</nav>
  </aside>
  <div class="main">
    <header class="topbar"><div></div><div class="user">
      <span>${esc(S.profile.name)} · ${ROLE[S.profile.role]}</span>
      <a href="#/password">تغيير كلمة المرور</a>
      <button type="button" class="btn-link" data-act="logout">تسجيل الخروج</button></div></header>
    <main class="content"><div id="flash"></div>${body}</main>
  </div></div>`;
}
const readOnlyNote = () => `<div class="card read-only-note"><p class="muted">أنت شريك مطّلع: تشاهد كل شيء، والإضافة والتعديل للمحاسب. تحتاج شيئًا؟ <a href="#/requests">أرسل طلبًا للمحاسب</a>.</p></div>`;

// ------------------------------------------------------------------ عناصر النماذج
const field = (label, input, help = "") => `<div class="field"><label>${label}${input}</label>${help ? `<small class="muted">${help}</small>` : ""}</div>`;
const dateInput = (name = "date", value = L.today()) => `<input type="date" name="${name}" value="${value}" required class="form-control">`;
const amountInput = (name = "amount", label = "المبلغ (ر.س)", value = "") => field(label, `<input name="${name}" inputmode="decimal" required class="form-control num" placeholder="0.00" autocomplete="off" value="${esc(value)}">`);
const textInput = (name, label, required = false, value = "") => field(label, `<input name="${name}" maxlength="255" ${required ? "required" : ""} value="${esc(value)}" class="form-control">`);
const select = (name, options, selected = "") => `<select name="${name}" class="form-control">${options.map(([v, t]) => `<option value="${esc(v)}" ${v === selected ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
const accountOptions = (pred) => L.postable().filter(pred).map((a) => [a.code, `${a.code} - ${a.name}`]);
const CASH_OPTS = () => accountOptions((a) => L.CASH_CODES.includes(a.code));
const form = (id, title, inner, button, extra = "") => `<form class="card" data-form="${id}" data-id="${db.newId()}" novalidate>${title ? `<h2>${title}</h2>` : ""}${extra}<div class="form-grid">${inner}</div><button class="btn" type="submit">${button}</button></form>`;

function periodFilter(start, end, extra = "") {
  return `<form class="filters no-print" data-form="period"><label>من <input type="date" name="start" value="${start}" class="form-control"></label><label>إلى <input type="date" name="end" value="${end}" class="form-control"></label>${extra}<button class="btn btn-sm">عرض</button> <button type="button" class="btn btn-light btn-sm" data-act="print">طباعة</button></form>`;
}
function params() {
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  let end = q.get("end"); let start = q.get("start");
  if (!L.validDate(end || "")) end = L.today();
  if (!L.validDate(start || "")) start = end.slice(0, 4) + "-01-01";
  if (start > end) [start, end] = [end, start];
  return { q, start, end };
}
function entriesTable(list, { actions = true } = {}) {
  const rows = list.map((e) => {
    const lines = e.lines.map((l) => {
      const name = esc(L.ACCOUNTS.get(l.a)?.name || l.a);
      return l.d ? `من حـ/ ${name} ${money(l.d)}` : `&nbsp;&nbsp;&nbsp;إلى حـ/ ${name} ${money(l.c)}`;
    }).join("<br>");
    let act = "";
    if (actions) {
      if (e.reversalOf) act = `<small class="muted">قيد عكسي</small>`;
      else if (e.reversedBy) act = `<small class="muted">معكوس</small>`;
      else if (canEdit()) act = `<button class="btn-link" data-act="reverse" data-id="${esc(e.id)}">عكس</button>`;
      else act = `<a href="#/requests?entry=${esc(e.id)}"><small>طلب تعديل</small></a>`;
    }
    return `<tr><td class="nowrap">${esc(e.number)}</td><td class="nowrap">${esc(e.date)}</td><td>${esc(e.description)}${e.reference ? `<br><small class="muted">${esc(e.reference)}</small>` : ""}<br><small class="muted">${esc(e.createdByName || "")}</small></td><td><small>${lines}</small></td><td class="num">${L.fmt(e.total)}</td>${actions ? `<td class="no-print">${act}</td>` : ""}</tr>`;
  }).join("");
  return `<div class="card table-wrap"><table><thead><tr><th>رقم القيد</th><th>التاريخ</th><th>البيان</th><th>الحسابات</th><th class="num">المبلغ</th>${actions ? "<th class=\"no-print\"></th>" : ""}</tr></thead><tbody>${rows || `<tr><td colspan="6" class="muted">لا توجد قيود بعد.</td></tr>`}</tbody></table></div>`;
}
const recent = (n) => L.sortEntries(S.entries).reverse().slice(0, n);

// ------------------------------------------------------------------ الصفحات
const PAGES = {
  dashboard() {
    const k = L.dashboard(S.entries, S.plans, L.today());
    const pending = S.requests.filter((r) => r.status === "pending").length;
    return `<h1>مرحبًا ${esc(S.profile.name)}</h1><p class="subtitle">ملخص الوضع المالي لشركة لوكارين حتى اليوم.</p>
    ${pending && canEdit() ? `<div class="alert alert-info">لديك ${pending} طلب بانتظار قرارك. <a href="#/requests">اعرض الطلبات</a></div>` : ""}
    <div class="grid">
      <div class="card kpi"><div class="label">رصيد النقدية والبنوك</div><div class="value">${money(k.cash)}</div></div>
      <div class="card kpi"><div class="label">رأس المال المدفوع</div><div class="value">${money(k.capital)}</div></div>
      <div class="card kpi"><div class="label">مصروفات هذا الشهر (قبل الضريبة)</div><div class="value">${money(k.monthExp)}</div></div>
      <div class="card kpi"><div class="label">المبالغ المدخرة${k.savingsTarget ? " / المستهدف" : ""}</div><div class="value">${money(k.savings)}${k.savingsTarget ? ` <small>/ ${money(k.savingsTarget)}</small>` : ""}</div></div>
      <div class="card kpi"><div class="label">صافي الربح (الخسارة) منذ بداية السنة</div><div class="value">${money(k.profitYTD)}</div></div>
    </div>
    ${canEdit() ? `<h2>إجراءات سريعة</h2><div class="quick no-print"><a class="btn" href="#/expenses">+ تسجيل مصروف</a><a class="btn" href="#/journal">+ تسجيل إيراد أو قيد</a><a class="btn btn-light" href="#/capital">+ إيداع رأس مال</a><a class="btn btn-light" href="#/savings">+ مبلغ مدخر</a></div>` : ""}
    <h2>آخر القيود</h2>${entriesTable(recent(8), { actions: false })}`;
  },

  journal() {
    const lineRows = Array.from({ length: 6 }, (_, i) => `<tr><td>${select("acc" + i, [["", "اختر الحساب"], ...accountOptions(() => true)])}</td><td><input name="d${i}" inputmode="decimal" class="form-control num" aria-label="مدين"></td><td><input name="c${i}" inputmode="decimal" class="form-control num" aria-label="دائن"></td></tr>`).join("");
    const manual = `<form class="card" data-form="journal" data-id="${db.newId()}" novalidate><h2>قيد يومية عام (مدين / دائن)</h2><div class="form-grid">${field("التاريخ", dateInput())}${textInput("description", "البيان", true)}${textInput("reference", "المرجع")}</div>
      <div class="table-wrap"><table class="lines"><thead><tr><th>الحساب</th><th>مدين</th><th>دائن</th></tr></thead><tbody>${lineRows}</tbody><tfoot><tr><td>الإجمالي</td><td class="num" data-sum="d">0.00</td><td class="num" data-sum="c">0.00</td></tr></tfoot></table></div>
      <p class="hint" data-balance></p><button type="button" class="btn btn-light btn-sm" data-act="addline">+ سطر</button> <button class="btn" type="submit">حفظ وترحيل القيد</button></form>`;
    const revenue = form("revenue", "تسجيل إيراد / مبيعات",
      field("التاريخ", dateInput()) + field("نوع الإيراد", select("account", accountOptions((a) => a.type === "revenue" && !a.contra))) + amountInput("amount", "المبلغ قبل الضريبة (ر.س)")
      + field("ضريبة القيمة المضافة", select("vat", [["standard", "خاضع 15%"], ["zero", "نسبة صفرية"], ["export", "صادرات"], ["exempt", "معفى"]]))
      + field("استُلم في", select("receivedIn", [...CASH_OPTS(), ...accountOptions((a) => a.code === "1130")], "1110")) + textInput("description", "البيان", true) + textInput("reference", "رقم الفاتورة"),
      "حفظ الإيراد", `<p class="hint">يُنشأ القيد تلقائيًا مع ضريبة المخرجات 15%.</p>`);
    return `<h1>✎ القيود اليومية</h1><p class="subtitle">كل قيد يُرحَّل فور حفظه ولا يُعدَّل ولا يُحذف. للتصحيح استخدم «عكس» ثم أدخل القيد الصحيح.</p>
      ${canEdit() ? `<div class="two-col">${manual}${revenue}</div>` : readOnlyNote()}
      <h2>القيود المرحّلة</h2>${entriesTable(recent(200))}`;
  },

  expenses() {
    const { q, start: s0, end: e0 } = params();
    let [start, end] = q.get("start") ? [s0, e0] : L.monthBounds(L.today());
    const by = q.get("by") === "month" ? "month" : "day";
    const rows = L.expenseSummary(S.entries, start, end, by);
    const grand = rows.reduce((s, r) => s + r.total, 0);
    const vatOpts = [["standard_exclusive", "خاضع 15% والمبلغ قبل الضريبة"], ["standard_inclusive", "خاضع 15% والمبلغ شامل الضريبة"], ["reverse_charge", "مورد خارج المملكة (احتساب عكسي)"], ["none", "بلا ضريبة (معفى أو خارج النطاق)"]];
    // تعبئة مسبقة من المساعد المحاسبي (form=other لنموذج «مدفوعات ليست مصروفًا»)
    const pre = Object.fromEntries(q);
    const pe = pre.form === "other" ? {} : pre, po = pre.form === "other" ? pre : {};
    const expense = form("expense", "تسجيل مصروف",
      field("التاريخ", dateInput()) + field("بند المصروف", select("account", accountOptions((a) => a.type === "expense"), pe.account || ""))
      + amountInput("amount", "المبلغ (ر.س)", pe.amount || "") + field("ضريبة القيمة المضافة", select("vat", vatOpts, pe.vat || "standard_exclusive"), "ضريبة الضيافة والوقود لا تُسترد وتُضاف للمصروف تلقائيًا.")
      + field("دُفع من", select("paidFrom", [...CASH_OPTS(), ...accountOptions((a) => ["2110", "2130"].includes(a.code))], pe.paidFrom || "1101"))
      + textInput("description", "البيان", false, pe.description || "") + textInput("reference", "رقم الفاتورة/السند"), "حفظ المصروف",
      `<p class="hint">مو متأكد وين يروح البند؟ اكتب البيان والمساعد يقترح الحساب، أو <a href="#/assistant">اسأل المساعد</a>.</p><div class="assist-hint" data-hint hidden></div>`);
    const other = form("other", "مدفوعات ليست مصروفًا",
      field("التاريخ", dateInput()) + field("نوع الدفعة", select("kind", [["3500", "مسحوبات الملاك (مصروف شخصي للملاك)"], ["1155", "دفعة مقدمة لمورد (عربون قبل استلام البضاعة)"], ["1150", "مصروف مدفوع مقدمًا عن فترة قادمة (إيجار مثلًا)"], ["2160", "سداد الزكاة المستحقة للهيئة"], ["2125", "سداد ضريبة القيمة المضافة المستحقة للهيئة"]], po.kind || "3500"))
      + amountInput("amount", "المبلغ (ر.س)", po.amount || "") + field("ضريبة القيمة المضافة", select("vat", [["none", "بلا ضريبة"], ["standard_exclusive", "فاتورة ضريبية 15% والمبلغ قبل الضريبة"], ["standard_inclusive", "فاتورة ضريبية 15% والمبلغ شامل الضريبة"]], po.vat || "none"), "المسحوبات الشخصية وعربون المورد الخارجي بلا ضريبة.")
      + field("دُفع من", select("paidFrom", CASH_OPTS(), po.paidFrom || "1110")) + textInput("description", "البيان", true, po.description || "") + textInput("reference", "المرجع"), "حفظ الدفعة",
      `<p class="hint">الإيجار المدفوع مقدمًا: سجّل كل شهر مصروف الإيجار من حساب «مصروفات مدفوعة مقدمًا» (1150) بقيد يومية حتى يظهر الربح صحيحًا.</p>`);
    const table = rows.map((r) => `<tr class="subtotal"><td>${r.period}</td><td class="num">${L.fmt(r.total)}</td></tr>` + r.items.map((i) => `<tr><td class="indent"><a href="#/account/${i.code}">${esc(i.name)}</a></td><td class="num">${L.fmt(i.amount)}</td></tr>`).join("")).join("");
    return `<h1>⇣ المصروفات اليومية والشهرية</h1><p class="subtitle">تسجيل المصروفات مع ضريبة المدخلات 15%، وتجميعها يوميًا أو شهريًا حسب البند.</p>
      ${canEdit() ? `<div class="two-col">${expense}${other}</div>` : readOnlyNote()}
      <h2>ملخص المصروفات</h2>${periodFilter(start, end, `<label>التجميع ${select("by", [["day", "يومي"], ["month", "شهري"]], by)}</label>`)}
      <div class="card table-wrap"><table><thead><tr><th>الفترة / البند</th><th class="num">المبلغ</th></tr></thead><tbody>${table || `<tr><td colspan="2" class="muted">لا مصروفات في هذه الفترة.</td></tr>`}</tbody><tfoot><tr><td>الإجمالي</td><td class="num">${L.fmt(grand)}</td></tr></tfoot></table></div>`;
  },

  capital() {
    const eq = L.postable().filter((a) => a.type === "equity").map((a) => ({ a, b: L.accountBalance(S.entries, a.code) }));
    const st = L.accountStatement(S.entries, L.CODES.CAPITAL);
    const f = form("capital", "إيداع رأس المال", field("التاريخ", dateInput()) + amountInput() + field("أُودع في", select("toAccount", CASH_OPTS(), "1110")) + textInput("description", "البيان", true, "إيداع رأس المال") + textInput("reference", "المرجع"), "حفظ الإيداع");
    return `<h1>◆ رأس المال وحقوق الملكية</h1><p class="subtitle">رأس المال المدفوع وحسابات حقوق الملكية.</p>
      <div class="two-col">${canEdit() ? f : readOnlyNote()}<div class="card"><h2>أرصدة حقوق الملكية</h2><table><tbody>${eq.map(({ a, b }) => `<tr><td><a href="#/account/${a.code}">${a.code} ${esc(a.name)}</a></td><td class="num">${L.fmt(b)}</td></tr>`).join("")}</tbody><tfoot><tr><td>الإجمالي (قبل أرباح الفترة)</td><td class="num">${L.fmt(eq.reduce((s, x) => s + x.b, 0))}</td></tr></tfoot></table></div></div>
      <h2>حركة حساب رأس المال</h2><div class="card table-wrap">${statementTable(st)}</div>`;
  },

  savings() {
    const year = Number(L.today().slice(0, 4));
    const targets = new Map();
    for (const p of S.plans) if (p.kind === "savings_target" && p.year === year) targets.set(p.account, (targets.get(p.account) || 0) + p.amount);
    const progress = [...targets].map(([code, target]) => {
      const actual = L.accountBalance(S.entries, code); const pct = target ? Math.floor((actual / target) * 100) : 0;
      return `<div class="progress-row"><div><strong>${esc(L.ACCOUNTS.get(code).name)}</strong> ${money(actual)} من ${money(target)} (${pct}%)</div><div class="bar"><span style="width:${Math.max(0, Math.min(pct, 100))}%"></span></div></div>`;
    }).join("");
    const f = form("savings", "تسجيل مبلغ مدخر", field("التاريخ", dateInput()) + field("نوع الادخار", select("kind", [["transfer", "تحويل نقدي إلى حساب الادخار البنكي"], ["reserve", "تجنيب احتياطي من الأرباح (بقرار الشركاء)"]])) + amountInput() + textInput("description", "البيان"), "حفظ");
    return `<h1>◎ المبالغ المدخرة</h1><p class="subtitle">أهداف الادخار والمبالغ المجنّبة. حدّد الأهداف من صفحة <a href="#/budget">الموازنة</a> بنوع «هدف ادخار».</p>
      <div class="grid"><div class="card kpi"><div class="label">رصيد حساب الادخار البنكي</div><div class="value">${money(L.accountBalance(S.entries, L.CODES.SAVINGS_BANK))}</div></div><div class="card kpi"><div class="label">الاحتياطي الاتفاقي المجنّب</div><div class="value">${money(L.accountBalance(S.entries, L.CODES.RESERVE))}</div></div></div>
      <div class="two-col">${canEdit() ? f : readOnlyNote()}<div class="card"><h2>أهداف ${year}</h2>${progress || `<p class="muted">لا أهداف ادخار لهذه السنة.</p>`}</div></div>`;
  },

  budget() {
    const { q } = params();
    const t = L.today();
    let year = Number(q.get("year")) || Number(t.slice(0, 4)); let month = Number(q.get("month")) || Number(t.slice(5, 7));
    if (year < 2020 || year > 2100) year = Number(t.slice(0, 4));
    if (month < 1 || month > 12) month = Number(t.slice(5, 7));
    const kind = L.PLAN_KINDS.some(([k]) => k === q.get("kind")) ? q.get("kind") : "expense_budget";
    const rows = L.budgetVsActual(S.entries, S.plans, year, month, kind);
    const tot = (k) => rows.reduce((s, r) => s + r[k], 0);
    const months = Array.from({ length: 12 }, (_, i) => [String(i + 1), String(i + 1)]);
    const f = form("plan", "إضافة أو تعديل مبلغ مخطط", field("النوع", select("kind", L.PLAN_KINDS, kind)) + field("البند", select("account", accountOptions(() => true), "5225"))
      + field("السنة", `<input type="number" name="year" min="2020" max="2100" value="${year}" class="form-control num">`) + field("الشهر", select("month", months, String(month)))
      + amountInput("amount", "المبلغ المخطط (ر.س)") + textInput("note", "ملاحظة"), "حفظ");
    return `<h1>▤ الموازنة المخططة</h1><p class="subtitle">المبالغ المخطط لها لكل بند ومقارنتها بالفعلي شهريًا.</p>
      ${canEdit() ? f : readOnlyNote()}
      <form class="filters no-print" data-form="budgetfilter"><label>النوع ${select("kind", L.PLAN_KINDS, kind)}</label><label>السنة <input type="number" name="year" min="2020" max="2100" value="${year}" class="form-control num"></label><label>الشهر ${select("month", months, String(month))}</label><button class="btn btn-sm">عرض</button></form>
      <div class="card table-wrap"><table><thead><tr><th>البند</th><th class="num">المخطط</th><th class="num">الفعلي</th><th class="num">الفرق</th><th>ملاحظة</th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="${r.variance < 0 ? "row-warn" : ""}"><td>${r.code} ${esc(r.name)}</td><td class="num">${L.fmt(r.planned)}</td><td class="num">${L.fmt(r.actual)}</td><td class="num">${L.fmt(r.variance)}</td><td>${esc(r.note)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">لا مبالغ مخططة لهذا الشهر.</td></tr>`}
      </tbody><tfoot><tr><td>الإجمالي</td><td class="num">${L.fmt(tot("planned"))}</td><td class="num">${L.fmt(tot("actual"))}</td><td class="num">${L.fmt(tot("variance"))}</td><td></td></tr></tfoot></table></div>`;
  },

  accounts() {
    const rows = [...L.ACCOUNTS.values()].map((a) => {
      const b = L.accountBalance(S.entries, a.code);
      const depth = a.code.length <= 2 ? a.code.length - 1 : 2;
      return `<tr class="${a.postable ? "" : "subtotal"}"><td style="padding-inline-start:${depth * 1.2 + 0.5}rem">${a.postable ? `<a href="#/account/${a.code}">${a.code} ${esc(a.name)}</a>` : `${a.code} ${esc(a.name)}`}${a.note ? `<br><small class="muted">${esc(a.note)}</small>` : ""}</td><td class="num">${b ? L.fmt(b) : ""}</td></tr>`;
    }).join("");
    return `<h1>☰ دليل الحسابات</h1><p class="subtitle">مبني على تصنيف IFRS المعتمد من SOCPA. اضغط على حساب لعرض كشفه.</p><div class="card table-wrap"><table><thead><tr><th>الحساب</th><th class="num">الرصيد</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  },

  account(code) {
    const a = L.ACCOUNTS.get(code);
    if (!a || !a.postable) return notFound();
    const { start, end } = params();
    return `<h1>كشف حساب: ${a.code} ${esc(a.name)}</h1>${periodFilter(start, end)}<div class="card table-wrap">${statementTable(L.accountStatement(S.entries, code, start, end))}</div>`;
  },

  report(slug) {
    const { start, end } = params();
    const title = { "trial-balance": "ميزان المراجعة", "balance-sheet": "قائمة المركز المالي", "income-statement": "قائمة الربح أو الخسارة والدخل الشامل", "cash-flows": "قائمة التدفقات النقدية", "equity-changes": "قائمة التغيرات في حقوق الملكية", "vat-return": "إقرار ضريبة القيمة المضافة" }[slug];
    if (!title) return notFound();
    const head = `<h1>${title}</h1><p class="subtitle">شركة لوكارين · ${slug === "balance-sheet" ? `كما في ${end}` : `للفترة من ${start} إلى ${end}`} · المبالغ بالريال السعودي</p>${periodFilter(start, end)}`;
    return head + REPORTS[slug](start, end);
  },

  assistant() {
    const { q } = params();
    const text = (q.get("q") || "").trim().slice(0, 300), amt = (q.get("amount") || "").trim().slice(0, 20);
    const amount = amt ? L.parseAmount(amt) : null;
    const ex = A.EXAMPLES.map(([t, a]) => `<a class="chip" href="#/assistant?${new URLSearchParams(a ? { q: t, amount: a } : { q: t })}">${esc(t)}${a ? ` · ${esc(a)}` : ""}</a>`).join("");
    const head = `<h1>✦ المساعد المحاسبي</h1><p class="subtitle">اكتب البند كما تقوله عادة (مثل «غداء الشركاء 240» أو «إيجار المستودع سنة»)، والمساعد يقول لك وين يروح ولماذا، ويقترح القيد. أو اسأله سؤالًا محاسبيًا.</p>
      <form class="card ask-form no-print" data-form="ask" novalidate><div class="ask-row">
        <div class="field grow"><label>البند أو السؤال<input name="q" maxlength="300" class="form-control" value="${esc(text)}" placeholder="مثال: دفعة 50% من طلبية المنتجات للمصنع"></label></div>
        <div class="field amount"><label>المبلغ (اختياري)<input name="amount" inputmode="decimal" class="form-control num" value="${esc(amt)}" placeholder="ر.س"></label></div>
        <button class="btn" type="submit">اسأل المساعد</button></div><div class="chips">${ex}</div></form>`;
    if (!text) {
      const flags = A.reviewEntries(S.entries);
      const rows = flags.map((f) => `<tr${f.serious ? ' class="row-warn"' : ""}><td class="nowrap">${esc(f.entry.number)}<br><small class="muted">${esc(f.entry.date)}</small></td><td>${esc(f.entry.description)}</td><td><span class="code">${esc(f.posted)}</span> ${esc(f.postedName)}</td>
        <td><a href="#/assistant?${new URLSearchParams({ q: f.entry.description })}"><span class="code">${esc(f.suggestion.code)}</span> ${esc(f.suggestion.name)}</a><br><small class="muted">${esc(f.suggestion.category)}</small></td></tr>`).join("");
      return head + `<h2>مراجعة القيود المسجّلة</h2><p class="subtitle">المساعد يقرأ بيان آخر القيود وينبّه إن بدا له أن بندًا سُجّل في حساب غير المعتاد.</p>
        ${rows ? `<div class="card table-wrap"><table><thead><tr><th>القيد</th><th>البيان</th><th>سُجّل في</th><th>المساعد يقترح</th></tr></thead><tbody>${rows}</tbody></table></div>
        <p class="muted small">للتصحيح: يعكس المحاسب القيد من «القيود اليومية» ويسجّله في الحساب الصحيح${canEdit() ? "" : "، أو أرسل له طلب تعديل"}.</p>` : `<div class="card"><p class="muted">لا ملاحظات على القيود المسجّلة حتى الآن.</p></div>`}`;
    }
    if (Number.isNaN(amount)) return head + `<div class="card"><p>المبلغ غير صحيح. اكتبه مثل 1500 أو 1,500.50.</p></div>`;
    const { answers, suggestion: s, isQuestion } = A.ask(text, amount);
    const ans = answers.map((a) => `<div class="card answer"><h3>${esc(a.q)}</h3><p>${esc(a.a)}</p>${a.ref ? `<p class="muted small">المرجع: ${esc(a.ref)}</p>` : ""}</div>`).join("");
    let card = "";
    if (s) {
      const [url, label] = assistantAction(s, amt);
      const lines = s.lines.map((l) => `<tr><td><span class="code">${esc(l.code)}</span> ${esc(l.name)}${l.note ? `<br><small class="muted">${esc(l.note)}</small>` : ""}</td><td class="num">${l.side === "d" ? (l.amount === null ? "✓" : L.fmt(l.amount)) : ""}</td><td class="num">${l.side === "c" ? (l.amount === null ? "✓" : L.fmt(l.amount)) : ""}</td></tr>`).join("");
      card = `<div class="card suggestion conf-${s.confidence}"><div class="sugg-head"><div><div class="muted small">${s.secondary ? "وإن كنت تقصد تسجيل عملية، فهذا اقتراحي:" : "الاقتراح"}</div>
        <div class="sugg-account"><span class="code">${esc(s.code)}</span> ${esc(s.name)}</div></div><span class="badge badge-${s.confidence}">${s.confidenceLabel}</span></div>
        <div class="sugg-tags"><span class="tag">${esc(s.category)}</span><span class="tag tag-light">يظهر في: ${esc(s.statement)}</span>${s.ref ? `<span class="tag tag-light">${esc(s.ref)}</span>` : ""}</div>
        <p class="why">${esc(s.why)}</p><h3>القيد المقترح</h3>
        <div class="table-wrap"><table class="entry"><thead><tr><th>الحساب</th><th class="num">مدين</th><th class="num">دائن</th></tr></thead><tbody>${lines}</tbody></table></div>
        ${s.notes.length ? `<ul class="notes">${s.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
        ${s.alternatives.length ? `<p class="muted small">احتمالات أخرى: ${s.alternatives.map((a) => `<a href="#/account/${esc(a.code)}">${esc(a.code)} ${esc(a.name)}</a> (${esc(a.category)})`).join("، ")}</p>` : ""}
        <div class="quick no-print"><a class="btn" href="${url}">${label}</a><a class="btn btn-light" href="#/account/${esc(s.code)}">حركة الحساب ${esc(s.code)}</a></div>
        <p class="muted small">الاقتراح للمساعدة، والقرار النهائي للمحاسب. المساعد لا يسجّل شيئًا بنفسه.</p></div>`;
    }
    const none = !s && !answers.length ? `<div class="card"><p>لم أفهم المقصود بعد. جرّب وصفًا أوضح للبند (ماذا اشتُري، ولمن، وهل دُفع أم لا)، أو اختر أحد الأمثلة بالأعلى.</p></div>` : "";
    return head + (isQuestion ? ans + card : card + ans) + none;
  },

  requests() {
    const { q } = params();
    const entry = S.entries.find((e) => e.id === q.get("entry"));
    const f = `<form class="card" data-form="request" novalidate><h2>طلب جديد للمحاسب</h2><div class="form-grid">
      ${field("نوع الطلب", select("kind", [["add", "إضافة"], ["edit", "تعديل قيد"], ["other", "أخرى"]], entry ? "edit" : q.get("kind") || "add"))}
      ${field("القيد المطلوب تعديله", select("entryId", [["", "لا يوجد"], ...recent(200).map((e) => [e.id, `${e.number} - ${e.description.slice(0, 40)}`])], entry?.id || ""))}
      ${amountInput("amount", "المبلغ (ر.س) إن وجد", q.get("amount") || "").replace("required", "")}
      ${field("تفاصيل الطلب", `<textarea name="details" required maxlength="2000" rows="3" class="form-control">${esc(q.get("details") || "")}</textarea>`)}</div><button class="btn">إرسال الطلب</button></form>`;
    const status = { pending: ["pill-wait", "بانتظار المحاسب"], done: ["pill-ok", "تم التنفيذ"], rejected: ["pill-no", "مرفوض"] };
    const rows = S.requests.map((r) => `<tr><td class="nowrap">${fmtTime(r.createdAt)}</td><td>${esc(r.name)}</td><td>${{ add: "إضافة", edit: "تعديل قيد", other: "أخرى" }[r.kind] || ""}${r.entryNumber ? `<br><small>${esc(r.entryNumber)}</small>` : ""}</td><td>${esc(r.details)}${r.amount ? `<br>${money(r.amount)}` : ""}</td>
      <td><span class="pill ${status[r.status][0]}">${status[r.status][1]}</span>${r.note ? `<br><small>${esc(r.note)}</small>` : ""}${r.decidedByName ? `<br><small class="muted">${esc(r.decidedByName)}</small>` : ""}</td>
      <td class="no-print">${canEdit() && r.status === "pending" ? `<button class="btn btn-sm" data-act="decide" data-id="${esc(r.id)}" data-status="done">تم التنفيذ</button> <button class="btn btn-light btn-sm" data-act="decide" data-id="${esc(r.id)}" data-status="rejected">رفض</button>` : ""}</td></tr>`).join("");
    return `<h1>✉ طلبات الإضافة والتعديل</h1><p class="subtitle">الشركاء يرسلون طلباتهم، والمحاسب ينفذها ويسجّل قراره.</p>${canEdit() ? "" : f}
      <div class="card table-wrap"><table><thead><tr><th>التاريخ</th><th>من</th><th>النوع</th><th>التفاصيل</th><th>الحالة</th><th class="no-print"></th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="muted">لا توجد طلبات.</td></tr>`}</tbody></table></div>`;
  },

  activity() {
    const rows = S.activity.map((a) => `<tr><td class="nowrap">${fmtTime(a.at)}</td><td>${esc(a.name)}</td><td>${esc(a.action)}</td><td>${esc(a.details || "")}</td></tr>`).join("");
    return `<h1>⟲ سجل التعديلات</h1><p class="subtitle">كل عملية حفظ أو عكس أو قرار، ولا يمكن حذف السجل أو تعديله. يعرض آخر 150 عملية.</p><div class="card table-wrap"><table><thead><tr><th>الوقت</th><th>المستخدم</th><th>العملية</th><th>التفاصيل</th></tr></thead><tbody>${rows || `<tr><td colspan="4" class="muted">لا توجد عمليات بعد.</td></tr>`}</tbody></table></div>`;
  },

  users() {
    if (!isOwner()) return notFound();
    const rows = S.users.map((u) => `<tr><td>${esc(u.name)}</td><td class="num">${esc(u.email)}</td><td>${ROLE[u.role]}</td><td>${u.active ? `<span class="pill pill-ok">فعّال</span>` : `<span class="pill pill-no">موقوف</span>`}${u.mustChange ? `<br><small class="muted">لم يغيّر كلمة المرور المؤقتة</small>` : ""}</td>
      <td class="no-print"><button class="btn-link" data-act="role" data-id="${esc(u.id)}">${u.role === "accountant" ? "اجعله شريكًا مطّلعًا" : "اجعله محاسبًا"}</button> · <button class="btn-link" data-act="toggle" data-id="${esc(u.id)}">${u.active ? "إيقاف" : "تفعيل"}</button> · <button class="btn-link" data-act="resetpw" data-id="${esc(u.id)}">إرسال رابط كلمة مرور جديدة</button></td></tr>`).join("");
    const f = `<form class="card" data-form="user" novalidate><h2>إضافة حساب شريك</h2><div class="form-grid">${textInput("name", "الاسم", true)}${field("البريد الإلكتروني", `<input type="email" name="email" required class="form-control num">`)}${field("الدور", select("role", [["partner", "شريك مطّلع (يشاهد ويرسل طلبات)"], ["accountant", "محاسب (يضيف القيود)"]]))}</div>
      <p class="hint">تُنشأ كلمة مرور مؤقتة تظهر لك مرة واحدة. أرسلها للشريك (واتساب مثلًا)، وسيُطلب منه تغييرها عند أول دخول.</p><button class="btn">إنشاء الحساب</button></form>`;
    return `<h1>👤 حسابات الشركاء</h1><p class="subtitle">أنت وحدك تضيف الحسابات وتغيّر الأدوار. المحاسب لا يستطيع تعديل الحسابات أو الصلاحيات.</p>${f}<div class="card table-wrap"><table><thead><tr><th>الاسم</th><th>البريد</th><th>الدور</th><th>الحالة</th><th class="no-print"></th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="muted">لا حسابات بعد.</td></tr>`}</tbody></table></div>`;
  },

  backup() {
    if (!isOwner()) return notFound();
    return `<h1>⛁ النسخ الاحتياطي والاستيراد</h1><p class="subtitle">نزّل نسخة كاملة من بيانات النظام واحفظها في مكان آمن (مثلًا Google Drive) مرة كل أسبوع على الأقل.</p>
      <div class="two-col"><div class="card"><h2>تنزيل نسخة احتياطية</h2><p>ملف واحد فيه كل القيود والموازنات والطلبات والسجل.</p><button class="btn" data-act="export">تنزيل النسخة الآن</button> <button class="btn btn-light" data-act="csv">تنزيل القيود لبرنامج Excel</button></div>
      <div class="card"><h2>استيراد بيانات</h2><p>من نسخة احتياطية سابقة أو من ملف النظام القديم (lokarin-export.json). القيود الموجودة لا تُستبدل ولا تتكرر.</p><input type="file" accept="application/json,.json" data-act="import" class="form-control"></div></div>`;
  },

  password() {
    const must = S.profile.mustChange;
    return `<h1>تغيير كلمة المرور</h1>${must ? `<div class="alert alert-info">هذه كلمة مرور مؤقتة. اختر كلمة مرور خاصة بك للمتابعة.</div>` : ""}
      <form class="card" data-form="password" novalidate style="max-width:28rem"><div class="form-grid">${field("كلمة المرور الحالية", `<input type="password" name="old" required autocomplete="current-password" class="form-control">`)}${field("كلمة المرور الجديدة", `<input type="password" name="new1" required minlength="8" autocomplete="new-password" class="form-control">`, "8 أحرف على الأقل.")}${field("تأكيد كلمة المرور الجديدة", `<input type="password" name="new2" required autocomplete="new-password" class="form-control">`)}</div><button class="btn">حفظ</button></form>`;
  },
};
const notFound = () => `<h1>الصفحة غير موجودة</h1><p><a href="#/dashboard">العودة للوحة المعلومات</a></p>`;
const fmtTime = (t) => { const d = t?.toDate ? t.toDate() : t ? new Date(t) : null; return d ? d.toLocaleString("ar-SA-u-nu-latn-ca-gregory", { dateStyle: "short", timeStyle: "short" }) : "…"; };

function statementTable(st) {
  return `<table><thead><tr><th>التاريخ</th><th>رقم القيد</th><th>البيان</th><th class="num">مدين</th><th class="num">دائن</th><th class="num">الرصيد</th></tr></thead><tbody>
    <tr class="subtotal"><td colspan="5">الرصيد الافتتاحي</td><td class="num">${L.fmt(st.opening)}</td></tr>
    ${st.rows.map((m) => `<tr><td class="nowrap">${esc(m.date)}</td><td class="nowrap">${esc(m.number)}</td><td>${esc(m.description)}</td><td class="num">${L.fmt(m.d, { blankZero: true })}</td><td class="num">${L.fmt(m.c, { blankZero: true })}</td><td class="num">${L.fmt(m.balance)}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">لا حركات في هذه الفترة.</td></tr>`}
    </tbody><tfoot><tr><td colspan="5">الرصيد الختامي</td><td class="num">${L.fmt(st.closing)}</td></tr></tfoot></table>`;
}
const sec = (s, totalLabel) => !s.lines.length && !totalLabel ? "" : `<tr class="group"><td colspan="2">${s.title}</td></tr>` + s.lines.map((l) => `<tr><td class="indent">${l.code ? `<a href="#/account/${l.code}">${esc(l.label)}</a>` : esc(l.label)}</td><td class="num">${L.fmt(l.amount)}</td></tr>`).join("") + (totalLabel ? `<tr class="subtotal"><td>${totalLabel}</td><td class="num">${L.fmt(s.total)}</td></tr>` : "");
const tot = (label, v, cls = "subtotal") => `<tr class="${cls}"><td>${label}</td><td class="num">${L.fmt(v)}</td></tr>`;
const statement = (rows) => `<div class="card table-wrap statement"><table><thead><tr><th>البند</th><th class="num">المبلغ</th></tr></thead><tbody>${rows}</tbody></table></div>`;
const REPORTS = {
  "trial-balance"(start, end) {
    const tb = L.trialBalance(S.entries, start, end);
    return `${tb.balanced ? "" : `<div class="alert alert-error">الميزان غير متوازن!</div>`}<div class="card table-wrap"><table><thead><tr><th>الحساب</th><th class="num">رصيد أول المدة</th><th class="num">حركة مدينة</th><th class="num">حركة دائنة</th><th class="num">رصيد مدين</th><th class="num">رصيد دائن</th></tr></thead><tbody>
      ${tb.rows.map((r) => `<tr><td><a href="#/account/${r.code}">${r.code} ${esc(r.name)}</a></td><td class="num">${L.fmt(r.opening, { blankZero: true })}</td><td class="num">${L.fmt(r.d, { blankZero: true })}</td><td class="num">${L.fmt(r.c, { blankZero: true })}</td><td class="num">${L.fmt(r.cd, { blankZero: true })}</td><td class="num">${L.fmt(r.cc, { blankZero: true })}</td></tr>`).join("")}
      </tbody><tfoot><tr><td>الإجمالي</td><td></td><td class="num">${L.fmt(tb.periodD)}</td><td class="num">${L.fmt(tb.periodC)}</td><td class="num">${L.fmt(tb.totalD)}</td><td class="num">${L.fmt(tb.totalC)}</td></tr></tfoot></table></div>
      <p class="muted small">إيرادات ومصروفات السنوات السابقة تظهر ضمن الأرباح المبقاة (3400).</p>`;
  },
  "balance-sheet"(start, end) {
    const p = L.financialPosition(S.entries, end);
    return `${p.balanced ? "" : `<div class="alert alert-error">القائمة غير متوازنة!</div>`}` + statement(
      sec(p.ca, "مجموع الأصول المتداولة") + sec(p.nca, "مجموع الأصول غير المتداولة") + tot("مجموع الأصول", p.assets, "total")
      + sec(p.cl, "مجموع المطلوبات المتداولة") + sec(p.ncl, "مجموع المطلوبات غير المتداولة") + tot("مجموع المطلوبات", p.liabilities)
      + sec(p.equity, "مجموع حقوق الملكية") + tot("مجموع المطلوبات وحقوق الملكية", p.liabilities + p.equity.total, "total"));
  },
  "income-statement"(start, end) {
    const s = L.incomeStatement(S.entries, start, end);
    return statement(sec(s.revenue, "مجموع الإيرادات") + sec(s.cost, "مجموع تكلفة الإيرادات") + tot("مجمل الربح", s.gross)
      + sec(s.selling) + sec(s.admin, "مجموع المصروفات العمومية والإدارية") + sec(s.otherIncome) + sec(s.otherExpenses) + tot("الربح (الخسارة) من العمليات", s.operating)
      + sec(s.finance) + tot("الربح (الخسارة) قبل الزكاة", s.beforeZakat) + sec(s.zakat) + tot("صافي الربح (الخسارة) والدخل الشامل للفترة", s.net, "total"));
  },
  "cash-flows"(start, end) {
    const c = L.cashFlows(S.entries, start, end);
    return `${c.reconciles ? "" : `<div class="alert alert-error">القائمة لا تطابق رصيد النقدية!</div>`}` + statement(
      sec(c.operating, "صافي النقد من الأنشطة التشغيلية") + sec(c.investing, "صافي النقد من الأنشطة الاستثمارية") + sec(c.financing, "صافي النقد من الأنشطة التمويلية")
      + tot("صافي التغير في النقد", c.netChange) + tot("النقد في بداية الفترة", c.opening) + tot("النقد في نهاية الفترة", c.closing, "total"))
      + `<p class="muted small">الطريقة المباشرة. التحويل بين الصندوق والبنك لا يظهر لأنه داخل النقدية.</p>`;
  },
  "equity-changes"(start, end) {
    const e = L.equityChanges(S.entries, start, end);
    return `<div class="card table-wrap"><table><thead><tr><th></th>${L.EQUITY_COLUMNS.map(([, t]) => `<th class="num">${t}</th>`).join("")}<th class="num">الإجمالي</th></tr></thead><tbody>
      ${e.rows.map((r, i) => `<tr class="${i === 0 || i === e.rows.length - 1 ? "subtotal" : ""}"><td>${r.label}</td>${L.EQUITY_COLUMNS.map(([k]) => `<td class="num">${L.fmt(r.amounts[k], { blankZero: true })}</td>`).join("")}<td class="num">${L.fmt(r.total)}</td></tr>`).join("")}</tbody></table></div>`;
  },
  "vat-return"(start, end) {
    const v = L.vatReturn(S.entries, start, end);
    const row = (b) => `<tr><td>${b.n}</td><td>${b.label}</td><td class="num">${L.fmt(b.amount)}</td><td class="num">${L.fmt(b.adjustment)}</td><td class="num">${L.fmt(b.vat)}</td></tr>`;
    const head = `<thead><tr><th>الخانة</th><th>البيان</th><th class="num">المبلغ (ر.س)</th><th class="num">التعديلات</th><th class="num">مبلغ الضريبة</th></tr></thead>`;
    return `${v.warnings.length ? `<div class="alert alert-info">${v.warnings.map(esc).join("<br>")}</div>` : ""}
      <h2>ضريبة القيمة المضافة على المبيعات</h2><div class="card table-wrap"><table>${head}<tbody>${v.sales.map(row).join("")}</tbody><tfoot>${row(v.totalSales)}</tfoot></table></div>
      <h2>ضريبة القيمة المضافة على المشتريات</h2><div class="card table-wrap"><table>${head}<tbody>${v.purchases.map(row).join("")}</tbody><tfoot>${row(v.totalPurchases)}</tfoot></table></div>
      ${statement(tot("ضريبة الاحتساب العكسي المستحقة (من الخانة 9)", v.rcOutput) + tot("13 - إجمالي ضريبة القيمة المضافة المستحقة للفترة", v.due, "total"))}
      <p class="muted small">الرقم الموجب مستحق للهيئة، والسالب رصيد دائن لصالح الشركة. راجع الإقرار مع المحاسب قبل تقديمه في بوابة هيئة الزكاة والضريبة والجمارك.</p>`;
  },
};

// ------------------------------------------------------------------ التوجيه والعرض
function route() {
  const path = (location.hash.slice(2) || "dashboard").split("?")[0];
  const [page, arg] = path.split("/");
  return { path, page, arg };
}
function render() {
  if (!S.profile) return;
  if (S.profile.mustChange && route().page !== "password") { location.hash = "#/password"; return; }
  const { path, page, arg } = route();
  const fn = PAGES[page];
  const active = page === "report" ? path : page === "account" ? "accounts" : page;
  // نفس الصفحة: نُبقي النماذج نفسها (بما كتبه المستخدم وأسطره ومعرّف الحفظ) ونحدّث الباقي فقط
  const samePage = renderedPath === location.hash;
  const keep = samePage ? [...app.querySelectorAll("form[data-form]")] : [];
  const focused = document.activeElement;
  const sel = focused && "selectionStart" in focused ? [focused.selectionStart, focused.selectionEnd] : null;
  const y = window.scrollY;
  const tpl = document.createElement("div");
  tpl.innerHTML = shell(active, fn ? (S.ready.entries || page === "password" ? fn(arg) : `<p class="muted">جارٍ تحميل البيانات…</p>`) : notFound());
  for (const old of keep) {
    const fresh = tpl.querySelector(`form[data-form="${old.dataset.form}"]`);
    if (fresh) fresh.replaceWith(old);
  }
  const navOpen = document.getElementById("nav-toggle")?.checked;
  app.replaceChildren(...tpl.childNodes);
  if (navOpen) document.getElementById("nav-toggle").checked = true;
  if (focused && app.contains(focused)) { focused.focus({ preventScroll: true }); if (sel) try { focused.setSelectionRange(...sel); } catch { /* نوع الحقل لا يدعم */ } }
  updateJournalTotals();
  showFlash();
  if (samePage) window.scrollTo(0, y);
  renderedPath = location.hash;
}
let renderedPath = "";
let renderQueued = false;
const scheduleRender = () => { if (!renderQueued) { renderQueued = true; requestAnimationFrame(() => { renderQueued = false; render(); }); } };

function updateJournalTotals() {
  const f = app.querySelector('form[data-form="journal"]');
  if (!f) return;
  let d = 0, c = 0;
  for (const el of f.elements) { const v = L.parseAmount(el.value); if (/^d\d+$/.test(el.name) && v > 0) d += v; if (/^c\d+$/.test(el.name) && v > 0) c += v; }
  f.querySelector('[data-sum="d"]').textContent = L.fmt(d);
  f.querySelector('[data-sum="c"]').textContent = L.fmt(c);
  f.querySelector("[data-balance]").textContent = d || c ? (d === c ? "القيد متوازن ✓" : `الفرق: ${L.fmt(d - c)} (يجب أن يتساوى المدين والدائن)`) : "";
}

// ------------------------------------------------------------------ حفظ النماذج
const amountOf = (f, name = "amount") => {
  const v = L.parseAmount(f.elements[name].value);
  if (!(v > 0)) throw new Error("أدخل مبلغًا صحيحًا أكبر من صفر (مثال: 1500.50).");
  return v;
};
const val = (f, n) => (f.elements[n]?.value || "").trim();
async function postEntry(f, data, description) {
  const res = await db.saveEntry(S.profile, f.dataset.id, { date: val(f, "date"), description, reference: val(f, "reference"), lines: data });
  notify("success", `حُفظ ورُحّل القيد ${res.number}: ${description}`);
  f.reset(); f.dataset.id = db.newId();
  f.querySelectorAll('input[type="date"]').forEach((i) => (i.value = L.today()));
}
// زر الاقتراح: المحاسب يفتح النموذج المناسب مملوءًا ليراجعه ويحفظه، والشريك يرسله طلبًا للمحاسب
function assistantAction(s, amt) {
  const amount = s.amount ? L.fmt(s.amount).replace(/,/g, "") : "";
  if (!canEdit()) return [`#/requests?${new URLSearchParams({ kind: "add", amount, details: `${s.text}\nاقتراح المساعد: ${s.code} ${s.name} (${s.category}).` })}`, "أرسل طلبًا للمحاسب"];
  if (s.action === "expense") return [`#/expenses?${new URLSearchParams({ account: s.code, amount, description: s.text, vat: ["standard_inclusive", "reverse_charge"].includes(s.vat) ? s.vat : "none", paidFrom: s.paidFrom })}`, "افتح نموذج المصروف مملوءًا"];
  if (s.action === "other_payment" && A.OTHER_PAYMENT_KINDS.has(s.code)) return [`#/expenses?${new URLSearchParams({ form: "other", kind: s.code, amount, description: s.text, vat: s.vat === "standard_inclusive" ? "standard_inclusive" : "none", paidFrom: ["1101", "1102", "1110"].includes(s.paidFrom) ? s.paidFrom : "1110" })}`, "افتح نموذج الدفعة مملوءًا"];
  return ["#/journal", "سجّله من القيود اليومية"];
}
// تلميح المساعد داخل نموذج المصروف أثناء كتابة البيان
let hintTimer = null;
function expenseHint(f) {
  const box = f.querySelector("[data-hint]");
  if (!box) return;
  const amt = L.parseAmount(f.elements.amount.value || "");
  const s = A.classify(f.elements.description.value.trim().length >= 3 ? f.elements.description.value : "", Number.isNaN(amt) ? null : amt);
  if (!s || s.confidence === "low") { box.hidden = true; box.innerHTML = ""; return; }
  let act;
  if (s.isExpense) act = f.elements.account.value === s.code ? `<div class="small">✓ هذا هو الحساب المختار.</div>` : `<button type="button" class="btn btn-light btn-sm" data-act="use-hint" data-code="${esc(s.code)}" data-vat="${esc(s.vat)}">استخدم هذا الحساب</button>`;
  else if (A.OTHER_PAYMENT_KINDS.has(s.code)) act = `<div class="small">هذا ليس مصروفًا، سجّله من نموذج «مدفوعات ليست مصروفًا».</div><button type="button" class="btn btn-light btn-sm" data-act="hint-other" data-kind="${esc(s.code)}">انقله لنموذج الدفعة</button>`;
  else act = `<div class="small">هذا ليس مصروفًا تشغيليًا؛ يُسجَّل من «القيود اليومية».</div>`;
  box.innerHTML = `<div><strong>✦ المساعد يقترح: </strong>${esc(s.code)} ${esc(s.name)} (${esc(s.category)}، ${s.confidenceLabel})</div><div class="small">${esc(s.why)}</div>${act}`;
  box.hidden = false;
}

const HANDLERS = {
  ask(f) { const p = new URLSearchParams(); p.set("q", f.elements.q.value.trim()); if (f.elements.amount.value.trim()) p.set("amount", f.elements.amount.value.trim()); location.hash = `#/assistant?${p}`; },
  async journal(f) {
    const lines = [];
    for (let i = 0; f.elements["acc" + i]; i++) {
      const a = val(f, "acc" + i), d = L.parseAmount(val(f, "d" + i)), c = L.parseAmount(val(f, "c" + i));
      if (Number.isNaN(d) || Number.isNaN(c)) throw new Error(`السطر ${i + 1}: مبلغ غير صحيح.`);
      if (!a && !d && !c) continue;
      if (!a) throw new Error(`السطر ${i + 1}: اختر الحساب.`);
      lines.push({ a, d, c });
    }
    await postEntry(f, lines, val(f, "description"));
  },
  async revenue(f) { await postEntry(f, L.revenueLines({ account: val(f, "account"), amount: amountOf(f), vat: val(f, "vat"), receivedIn: val(f, "receivedIn") }), val(f, "description")); },
  async expense(f) { await postEntry(f, L.expenseLines({ account: val(f, "account"), amount: amountOf(f), vat: val(f, "vat"), paidFrom: val(f, "paidFrom") }), val(f, "description") || L.ACCOUNTS.get(val(f, "account")).name); },
  async other(f) { await postEntry(f, L.otherPaymentLines({ kind: val(f, "kind"), amount: amountOf(f), vat: val(f, "vat"), paidFrom: val(f, "paidFrom") }), val(f, "description")); },
  async capital(f) { await postEntry(f, L.capitalLines({ amount: amountOf(f), toAccount: val(f, "toAccount") }), val(f, "description") || "إيداع رأس المال"); },
  async savings(f) { const kind = val(f, "kind"); await postEntry(f, L.savingsLines({ kind, amount: amountOf(f) }), val(f, "description") || (kind === "reserve" ? "تجنيب احتياطي اتفاقي بقرار الشركاء" : "تحويل إلى حساب الادخار")); },
  async plan(f) {
    const amount = L.parseAmount(val(f, "amount"));
    if (!(amount >= 0) || Number.isNaN(amount)) throw new Error("أدخل مبلغًا صحيحًا.");
    const year = Number(val(f, "year")), month = Number(val(f, "month"));
    if (!(year >= 2020 && year <= 2100)) throw new Error("السنة بين 2020 و2100.");
    const existed = await db.savePlan(S.profile, { kind: val(f, "kind"), account: val(f, "account"), year, month, amount, note: val(f, "note") });
    notify("success", (existed ? "حُدِّث" : "أُضيف") + " المبلغ المخطط."); flashKeep = true;
    location.hash = `#/budget?year=${year}&month=${month}&kind=${val(f, "kind")}`;
  },
  async request(f) {
    const details = val(f, "details");
    if (!details) throw new Error("اكتب تفاصيل الطلب.");
    const amount = val(f, "amount") ? L.parseAmount(val(f, "amount")) : 0;
    if (Number.isNaN(amount)) throw new Error("المبلغ غير صحيح.");
    const e = S.entries.find((x) => x.id === val(f, "entryId"));
    await db.createRequest(S.profile, { kind: val(f, "kind"), entryId: e?.id || "", entryNumber: e?.number || "", amount, details });
    f.reset(); notify("success", "أُرسل طلبك إلى المحاسب.");
  },
  async user(f) {
    const name = val(f, "name"), email = val(f, "email");
    if (!name || !/^\S+@\S+\.\S+$/.test(email)) throw new Error("أدخل الاسم وبريدًا صحيحًا.");
    const temp = tempPassword();
    await db.createPartner(S.profile, { name, email, role: val(f, "role"), tempPassword: temp });
    f.reset();
    notify("success", `أُنشئ حساب ${name}. كلمة المرور المؤقتة: ${temp} (انسخها الآن وأرسلها له؛ لن تظهر مرة أخرى).`);
  },
  async password(f) {
    const n1 = val(f, "new1");
    if (n1.length < 8) throw new Error("كلمة المرور الجديدة 8 أحرف على الأقل.");
    if (n1 !== val(f, "new2")) throw new Error("كلمتا المرور غير متطابقتين.");
    await db.changePassword(f.elements.old.value, n1);
    S.profile.mustChange = false;
    startData();
    notify("success", "تم تغيير كلمة المرور."); flashKeep = true;
    location.hash = "#/dashboard";
  },
  period(f) { const [base] = location.hash.split("?"); const q = new URLSearchParams(new FormData(f)); location.hash = `${base}?${q}`; },
  budgetfilter(f) { location.hash = `#/budget?${new URLSearchParams(new FormData(f))}`; },
};
function tempPassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const r = crypto.getRandomValues(new Uint32Array(12));
  return [...r].map((x) => chars[x % chars.length]).join("");
}

app.addEventListener("submit", async (ev) => {
  const f = ev.target.closest("form[data-form]");
  if (!f) return;
  ev.preventDefault();
  const h = HANDLERS[f.dataset.form];
  if (!h) return;
  const btn = f.querySelector("button[type=submit], button:not([type])");
  if (btn?.disabled) return;
  if (btn) btn.disabled = true;
  try { await h(f); } catch (e) { notify("error", "لم يُحفظ: " + friendly(e)); }
  finally { if (btn) btn.disabled = false; }
});
app.addEventListener("change", (ev) => {
  const f = ev.target.closest('form[data-form="expense"]');
  if (f && ev.target.name === "account") f.elements.vat.value = L.NO_VAT.has(ev.target.value) ? "none" : "standard_exclusive";
});
// خروج تلقائي بعد 30 دقيقة بلا استخدام
let idleTimer;
const resetIdle = () => { clearTimeout(idleTimer); if (S.profile) idleTimer = setTimeout(() => db.logout(), 30 * 60 * 1000); };
["click", "keydown", "touchstart"].forEach((t) => window.addEventListener(t, resetIdle, { passive: true }));
app.addEventListener("input", (ev) => {
  if (ev.target.closest('form[data-form="journal"]')) updateJournalTotals();
  const ef = ev.target.closest('form[data-form="expense"]');
  if (ef && ["description", "amount"].includes(ev.target.name)) { clearTimeout(hintTimer); hintTimer = setTimeout(() => expenseHint(ef), 350); }
});
app.addEventListener("keydown", (ev) => { if (ev.target.matches(".nav-button") && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); document.getElementById("nav-toggle").click(); } });
app.addEventListener("click", async (ev) => {
  const t = ev.target.closest("[data-act]");
  if (!t || t.dataset.act === "import") return;
  const act = t.dataset.act;
  try {
    if (act === "logout") { await db.logout(); }
    else if (act === "use-hint") {
      const f = t.closest('form[data-form="expense"]');
      f.elements.account.value = t.dataset.code;
      f.elements.vat.value = L.NO_VAT.has(t.dataset.code) ? "none" : t.dataset.vat === "reverse_charge" ? "reverse_charge" : f.elements.vat.value;
      expenseHint(f);
    }
    else if (act === "hint-other") {
      const ef = t.closest('form[data-form="expense"]'), of = app.querySelector('form[data-form="other"]');
      if (of) {
        of.elements.kind.value = t.dataset.kind;
        if (ef.elements.amount.value) of.elements.amount.value = ef.elements.amount.value;
        if (ef.elements.description.value) of.elements.description.value = ef.elements.description.value;
        of.scrollIntoView({ behavior: "smooth" });
      }
    }
    else if (act === "print") { window.print(); }
    else if (act === "addline") {
      const tb = t.closest("form").querySelector("tbody"); const i = tb.rows.length;
      if (i >= L.MAX_LINES) return notify("info", `الحد الأقصى ${L.MAX_LINES} سطرًا في القيد.`);
      tb.insertAdjacentHTML("beforeend", `<tr><td>${select("acc" + i, [["", "اختر الحساب"], ...accountOptions(() => true)])}</td><td><input name="d${i}" inputmode="decimal" class="form-control num"></td><td><input name="c${i}" inputmode="decimal" class="form-control num"></td></tr>`);
    } else if (act === "reverse") {
      const e = S.entries.find((x) => x.id === t.dataset.id);
      const date = prompt(`عكس القيد ${e.number}\nتاريخ القيد العكسي (YYYY-MM-DD):`, L.today());
      if (date === null) return;
      if (!L.validDate(date.trim())) throw new Error("تاريخ غير صحيح.");
      if (date.trim() < e.date) throw new Error("تاريخ القيد العكسي لا يكون قبل تاريخ القيد الأصلي.");
      const reason = prompt("سبب العكس (اختياري):", "") ?? "";
      const r = await db.reverseEntry(S.profile, e, date.trim(), reason.trim());
      notify("success", `عُكس القيد ${e.number} بالقيد ${r.number}. أدخل الآن القيد الصحيح إن لزم.`);
    } else if (act === "decide") {
      const r = S.requests.find((x) => x.id === t.dataset.id);
      const note = prompt(t.dataset.status === "done" ? "ملاحظة (مثلًا رقم القيد الذي نفّذ الطلب):" : "سبب الرفض:", "");
      if (note === null) return;
      await db.decideRequest(S.profile, r, t.dataset.status, note.trim());
      notify("success", "سُجّل القرار.");
    } else if (act === "role") {
      const u = S.users.find((x) => x.id === t.dataset.id); const role = u.role === "accountant" ? "partner" : "accountant";
      if (!confirm(`تغيير دور ${u.name} إلى ${ROLE[role]}؟`)) return;
      await db.updatePartner(S.profile, u.id, { role }, `${u.name}: ${ROLE[role]}`);
    } else if (act === "toggle") {
      const u = S.users.find((x) => x.id === t.dataset.id);
      if (!confirm(`${u.active ? "إيقاف" : "تفعيل"} حساب ${u.name}؟`)) return;
      await db.updatePartner(S.profile, u.id, { active: !u.active }, `${u.name}: ${u.active ? "إيقاف" : "تفعيل"}`);
    } else if (act === "resetpw") {
      const u = S.users.find((x) => x.id === t.dataset.id);
      await db.resetPasswordEmail(u.email);
      notify("success", `أُرسل رابط تعيين كلمة المرور إلى ${u.email}.`);
    } else if (act === "csv") {
      const q = (v) => { let t = String(v ?? ""); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
      const rows = [["رقم القيد", "التاريخ", "البيان", "المرجع", "رمز الحساب", "اسم الحساب", "مدين", "دائن", "فئة الضريبة", "أدخله"]];
      for (const e of L.sortEntries(S.entries)) for (const l of e.lines) rows.push([e.number, e.date, e.description, e.reference, l.a, L.ACCOUNTS.get(l.a)?.name, ((l.d || 0) / 100).toFixed(2), ((l.c || 0) / 100).toFixed(2), l.vat, e.createdByName]);
      const blob = new Blob(["\ufeff" + rows.map((r) => r.map(q).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `lucarin-entries-${L.today()}.csv`; a.click();
    } else if (act === "export") {
      const data = await db.exportBackup();
      const blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `lucarin-backup-${L.today()}.json`; a.click();
      notify("success", `نُزّلت النسخة الاحتياطية (${data.data.entries.length} قيدًا).`);
    }
  } catch (e) { notify("error", friendly(e)); }
});
app.addEventListener("change", async (ev) => {
  if (ev.target.dataset.act !== "import" || !ev.target.files[0]) return;
  try {
    const json = JSON.parse(await ev.target.files[0].text());
    const entries = json.data?.entries || json.entries || [];
    const plans = json.data?.plans || json.plans || [];
    if (!confirm(`استيراد ${entries.length} قيدًا و${plans.length} مبلغًا مخططًا؟ القيود الموجودة لن تتكرر.`)) return;
    const added = await db.importEntries(S.profile, entries, plans);
    notify("success", `اكتمل الاستيراد: أُضيف ${added} قيدًا جديدًا.`);
  } catch (e) { notify("error", "تعذّر الاستيراد: " + friendly(e)); }
  ev.target.value = "";
});
window.addEventListener("hashchange", () => { if (flashKeep) flashKeep = false; else flash = null; render(); });

// ------------------------------------------------------------------ الدخول
function loginPage(mode = "login", message = "") {
  unsubs.forEach((u) => u()); unsubs = [];
  app.innerHTML = `<div class="auth-page"><div class="auth-box"><div class="brand"><strong>لوكارين</strong><span class="subtitle">النظام المالي والمحاسبي</span></div>
    <div class="card"><div id="flash">${message ? `<div class="alert alert-info">${message}</div>` : ""}</div>
    <form data-auth="${mode}" novalidate>
      ${field("البريد الإلكتروني", `<input type="email" name="email" required autocomplete="username" class="form-control num">`)}
      ${field("كلمة المرور", `<input type="password" name="pw" required autocomplete="${mode === "login" ? "current-password" : "new-password"}" class="form-control">`, mode === "owner" ? "8 أحرف على الأقل." : "")}
      <button class="btn" type="submit">${mode === "login" ? "دخول" : "إنشاء حساب المالك"}</button>
    </form>
    <p class="small"><button class="btn-link" data-auth-act="forgot">نسيت كلمة المرور؟</button>${mode === "login" ? (db.ownerPinned ? "" : ` · <button class="btn-link" data-auth-act="owner">أول مرة؟ إنشاء حساب المالك</button>`) : ` · <button class="btn-link" data-auth-act="login">العودة لتسجيل الدخول</button>`}</p>
    </div></div></div>`;
}
app.addEventListener("submit", async (ev) => {
  const f = ev.target.closest("form[data-auth]");
  if (!f) return;
  ev.preventDefault();
  const btn = f.querySelector("button"); btn.disabled = true;
  try {
    if (f.dataset.auth === "owner") {
      if (f.elements.pw.value.length < 8) throw new Error("كلمة المرور 8 أحرف على الأقل.");
      await db.registerOwner(f.elements.email.value, f.elements.pw.value);
    } else await db.login(f.elements.email.value, f.elements.pw.value);
  } catch (e) { const box = document.getElementById("flash"); box.innerHTML = `<div class="alert alert-error">${esc(friendly(e))}</div>`; }
  finally { btn.disabled = false; }
});
app.addEventListener("click", async (ev) => {
  const t = ev.target.closest("[data-auth-act]");
  if (!t) return;
  const act = t.dataset.authAct;
  if (act === "owner" || act === "login") return loginPage(act);
  if (act === "forgot") {
    const email = app.querySelector('input[name="email"]').value.trim();
    if (!email) return (document.getElementById("flash").innerHTML = `<div class="alert alert-info">اكتب بريدك أولًا ثم اضغط «نسيت كلمة المرور».</div>`);
    try { await db.resetPasswordEmail(email); } catch { /* لا نكشف هل البريد مسجّل */ }
    document.getElementById("flash").innerHTML = `<div class="alert alert-success">إن كان البريد مسجّلًا، ستصلك رسالة لتعيين كلمة مرور جديدة.</div>`;
  }
  if (act === "verify") { await db.resendVerification(); t.textContent = "أُرسلت ✓"; }
  if (act === "reload") location.reload();
  if (act === "logout") db.logout();
  if (act === "copy-uid") { try { await navigator.clipboard.writeText(document.getElementById("owner-uid").textContent); t.textContent = "نُسخ ✓"; } catch { /* يُنسخ يدويًا */ } }
});

function startData() {
  unsubs.forEach((u) => u());
  S.ready.entries = false;
  unsubs = [
    db.subscribe("entries", (v) => { S.entries = v; S.ready.entries = true; scheduleRender(); }),
    db.subscribe("plans", (v) => { S.plans = v; scheduleRender(); }),
    db.subscribe("requests", (v) => { S.requests = v; scheduleRender(); }, { order: "createdAt", max: 100 }),
    db.subscribe("activity", (v) => { S.activity = v; scheduleRender(); }, { order: "at", max: 150 }),
  ];
  if (isOwner()) unsubs.push(db.subscribe("users", (v) => { S.users = v.sort((a, b) => (a.name < b.name ? -1 : 1)); scheduleRender(); }));
}

async function main() {
  try { await db.init(); }
  catch (e) { app.innerHTML = `<div class="auth-page"><div class="auth-box"><div class="card"><div class="alert alert-error">${esc(e.message)}</div></div></div></div>`; return; }
  db.onAuth(async (user) => {
    S.profile = null;
    if (!user) { const m = sessionStorage.getItem("authMsg"); return loginPage("login", m ? esc(m) : undefined); }
    sessionStorage.removeItem("authMsg");
    try {
      const p = await db.loadProfile(user);
      if (!p) { await db.logout(); return loginPage("login", "هذا الحساب غير مفعّل في النظام. اطلب من المالك إضافتك."); }
      if (p.role === "owner" && !p.verified) {
        app.innerHTML = `<div class="auth-page"><div class="auth-box"><div class="card"><h2>تأكيد البريد</h2><p>أرسلنا رابط تأكيد إلى <span class="num">${esc(user.email)}</span>. افتح الرسالة واضغط الرابط، ثم اضغط «تم التأكيد». (تحقق من مجلد الرسائل غير المرغوبة.)</p>
          <button class="btn" data-auth-act="reload">تم التأكيد</button> <button class="btn btn-light" data-auth-act="verify">إعادة إرسال الرابط</button> <button class="btn-link" data-auth-act="logout">خروج</button></div></div></div>`;
        return;
      }
      if (p.role === "owner" && !p.pinned) {
        const created = p.created ? new Date(p.created).toLocaleString("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }) : "";
        app.innerHTML = `<div class="auth-page"><div class="auth-box"><div class="card"><h2>حسابك جاهز ✓</h2><p>بقيت خطوة تفعيل صلاحية المالك مرة واحدة. أرسل لمساعد المشروع هذا الرمز:</p><p class="num"><strong id="owner-uid">${esc(user.uid)}</strong> <button class="btn btn-light" data-auth-act="copy-uid">نسخ</button></p>
          <p class="muted">أُنشئ هذا الحساب: <span class="num" dir="ltr">${esc(created)}</span>. إن لم يكن هذا وقت تسجيلك أنت، أو ظهرت لك عند التسجيل رسالة «هذا البريد مسجّل مسبقًا»، فلا ترسل الرمز وأخبر مساعد المشروع.</p>
          <button class="btn-link" data-auth-act="logout">خروج</button></div></div></div>`;
        return;
      }
      if (p.role === "owner" && p.stale) {
        sessionStorage.setItem("authMsg", "فُعّلت صلاحية المالك. سجّل الدخول مرة أخرى.");
        return db.logout();
      }
      S.profile = p;
      resetIdle();
      // صاحب كلمة المرور المؤقتة لا يرى البيانات حتى يغيّرها (وقواعد الأمان تمنعه أيضًا)
      if (!p.mustChange) startData();
      render();
    } catch (e) { await db.logout(); loginPage("login", esc(friendly(e))); }
  });
}
main();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
