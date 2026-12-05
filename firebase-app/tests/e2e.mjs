import PW from "/opt/node-tools/node_modules/playwright/index.js"; const { chromium } = PW;
const BASE = "http://localhost:5050/";
const OUT = process.env.OUT_DIR || "/tmp/";
const log = (...a) => console.log("•", ...a);
const errors = [];
const browser = await chromium.launch();
async function newPage(mobile = false) {
  const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  p.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  p.on("dialog", (d) => d.accept(d.type() === "prompt" ? d.defaultValue() : undefined));
  return p;
}
const flash = async (p) => (await p.locator("#flash").innerText().catch(() => "")).trim();
async function fill(p, formSel, values) {
  const f = p.locator(`form[data-form="${formSel}"]`);
  for (const [k, v] of Object.entries(values)) {
    const el = f.locator(`[name="${k}"]`);
    if ((await el.evaluate((e) => e.tagName)) === "SELECT") await el.selectOption(v); else await el.fill(v);
  }
  await f.locator("button[type=submit], button:not([type])").last().click();
  await p.waitForTimeout(700);
  return flash(p);
}
async function verifyOwner() {
  const r = await fetch("http://127.0.0.1:9099/emulator/v1/projects/demo-lucarin/oobCodes").then((r) => r.json());
  const H = { "content-type": "application/json", authorization: "Bearer owner" };
  const q = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-lucarin/accounts:query", { method: "POST", headers: H, body: "{}" }).then((r) => r.json());
  for (const u of q.userInfo) { const x = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-lucarin/accounts:update", { method: "POST", headers: H, body: JSON.stringify({ localId: u.localId, emailVerified: true }) }); console.log("admin-verify", x.status, u.email); }
  for (const c of r.oobCodes.filter((c) => c.requestType === "VERIFY_EMAIL")) { const x = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:update?key=demo-key", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ oobCode: c.oobCode }) }); console.log("verify", x.status); }
}

const p = await newPage();
await p.goto(BASE);
await p.getByText("أول مرة؟").click();
await p.fill('input[name="email"]', "m.alalshaikh@lucarin.com");
await p.fill('input[name="pw"]', "OwnerPass123");
await p.click("form[data-auth] button");
await p.waitForSelector("text=تأكيد البريد");
log("owner registered, verification screen shown");
await verifyOwner();
await p.click("[data-auth-act=reload]");
await p.waitForSelector("text=لوحة المعلومات", { timeout: 15000 });
log("owner dashboard");

await p.goto(BASE + "#/capital"); await p.waitForSelector('form[data-form="capital"]');
log("capital:", await fill(p, "capital", { amount: "185,000", toAccount: "1110" }));
await p.goto(BASE + "#/expenses"); await p.waitForSelector('form[data-form="expense"]');
log("expense:", await fill(p, "expense", { account: "5203", amount: "1000", vat: "standard_exclusive", paidFrom: "1110", description: "إيجار المستودع" }));
log("hospitality:", await fill(p, "expense", { account: "5221", amount: "100", vat: "standard_exclusive", paidFrom: "1101", description: "ضيافة" }));
log("drawings:", await fill(p, "other", { kind: "3500", amount: "300", vat: "none", paidFrom: "1110", description: "وجبات الملاك" }));
log("advance w/ VAT (should fail):", await fill(p, "other", { kind: "1155", amount: "20000", vat: "standard_exclusive", paidFrom: "1110", description: "عربون المصنع" }));
log("future date (should fail):", await fill(p, "expense", { date: "2099-01-01", account: "5203", amount: "10", vat: "none", paidFrom: "1110" }));
await p.goto(BASE + "#/journal"); await p.waitForSelector('form[data-form="revenue"]');
log("revenue:", await fill(p, "revenue", { account: "4100", amount: "5000", vat: "standard", receivedIn: "1110", description: "مبيعات" }));
log("unbalanced (should fail):", await fill(p, "journal", { description: "يدوي", acc0: "1101", d0: "50", acc1: "1110", c1: "40" }));
// double submit: click twice quickly
const jf = p.locator('form[data-form="journal"]');
await jf.locator('[name="description"]').fill("تحويل للصندوق");
await jf.locator('[name="acc0"]').selectOption("1101"); await jf.locator('[name="d0"]').fill("500");
await jf.locator('[name="acc1"]').selectOption("1110"); await jf.locator('[name="c1"]').fill("500");
await Promise.all([jf.locator("button[type=submit]").click(), jf.locator("button[type=submit]").click({ force: true }).catch(() => {})]);
await p.waitForTimeout(1200);
const dup = await p.locator("td", { hasText: "تحويل للصندوق" }).count();
log("double-submit rows for same entry:", dup);
// reverse
await p.locator('[data-act="reverse"]').first().click(); await p.waitForTimeout(1200);
log("reverse:", await flash(p));
await p.screenshot({ path: OUT + "journal.png", fullPage: true });

for (const slug of ["trial-balance", "balance-sheet", "income-statement", "cash-flows", "equity-changes", "vat-return"]) {
  await p.goto(BASE + `#/report/${slug}?start=2026-01-01&end=2026-12-31`); await p.waitForTimeout(400);
  const txt = await p.locator("main").innerText();
  log(slug, /غير متوازن|لا تطابق/.test(txt) ? "UNBALANCED!" : "ok");
  if (slug === "vat-return" || slug === "balance-sheet") await p.screenshot({ path: OUT + slug + ".png", fullPage: true });
}
const box7 = await p.locator("tr", { hasText: "المشتريات الخاضعة للنسبة الأساسية" }).innerText();
log("box 7 row:", box7.replace(/\s+/g, " "));

await p.goto(BASE + "#/budget"); await p.waitForSelector('form[data-form="plan"]');
log("plan:", await fill(p, "plan", { kind: "expense_budget", account: "5225", amount: "50000", note: "موازنة التسويق" }));

await p.goto(BASE + "#/backup"); await p.waitForSelector('[data-act="import"]');
await p.setInputFiles('[data-act="import"]', ""+(process.env.IMPORT_FILE||"/tmp/old/lokarin-export.json")+""); await p.waitForTimeout(2500);
log("import:", await flash(p));
await p.setInputFiles('[data-act="import"]', ""+(process.env.IMPORT_FILE||"/tmp/old/lokarin-export.json")+""); await p.waitForTimeout(2500);
log("import again:", await flash(p));
await p.goto(BASE + "#/report/balance-sheet?end=2026-12-31"); await p.waitForTimeout(500);
log("balance after import:", /غير متوازن/.test(await p.locator("main").innerText()) ? "UNBALANCED" : "ok");
const dl = p.waitForEvent("download"); await p.goto(BASE + "#/backup"); await p.click('[data-act="export"]'); log("backup file:", (await dl).suggestedFilename());
await p.goto(BASE + "#/users"); await p.waitForSelector('form[data-form="user"]');
const m1 = await fill(p, "user", { name: "عبدالله", email: "aa@test.com", role: "accountant" });
const m2 = await fill(p, "user", { name: "عبدالعزيز", email: "az@test.com", role: "partner" });
const pw = (m) => m.match(/المؤقتة: (\S+)/)?.[1];
log("users created:", !!pw(m1), !!pw(m2));
await p.goto(BASE + "#/dashboard"); await p.waitForTimeout(500);
await p.screenshot({ path: OUT + "dashboard.png", fullPage: true });
await p.click('[data-act="logout"]');

async function loginAs(page, email, pass, newPass) {
  await page.goto(BASE); await page.waitForSelector("form[data-auth]");
  await page.fill('input[name="email"]', email); await page.fill('input[name="pw"]', pass);
  await page.click("form[data-auth] button");
  await page.waitForSelector('form[data-form="password"]', { timeout: 15000 });
  log(email, "forced password change:", await fill(page, "password", { old: pass, new1: newPass, new2: newPass }));
  await page.waitForSelector(".topbar");
}
const a = await newPage();
await loginAs(a, "aa@test.com", pw(m1), "Abdullah12345");
log("accountant sees users page link:", await a.locator('a[href="#/users"]').count());
await a.goto(BASE + "#/expenses"); await a.waitForSelector('form[data-form="expense"]');
log("accountant expense:", await fill(a, "expense", { account: "5205", amount: "230", vat: "standard_inclusive", paidFrom: "1101", description: "إنترنت" }));

const z = await newPage(true);
await loginAs(z, "az@test.com", pw(m2), "Abdulaziz12345");
await z.goto(BASE + "#/journal"); await z.waitForTimeout(500);
log("partner read-only note:", await z.locator(".read-only-note").count(), "forms:", await z.locator('form[data-form="journal"]').count());
await z.goto(BASE + "#/requests"); await z.waitForSelector('form[data-form="request"]');
log("partner request:", await fill(z, "request", { kind: "add", details: "أرجو إضافة فاتورة الشحن 450 ريال" }));
await z.goto(BASE + "#/dashboard"); await z.waitForTimeout(500);
await z.screenshot({ path: OUT + "mobile-partner.png", fullPage: false });
await a.goto(BASE + "#/requests"); await a.waitForTimeout(800);
await a.locator('[data-act="decide"][data-status="done"]').first().click(); await a.waitForTimeout(800);
log("accountant decided:", await flash(a));
await a.goto(BASE + "#/activity"); await a.waitForTimeout(500);
log("activity rows:", await a.locator("tbody tr").count());
console.log("ERRORS:", errors.filter((e) => !/PERMISSION_DENIED|permission/i.test(e)).slice(0, 10));
await browser.close();
