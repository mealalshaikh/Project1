import PW from "/opt/node-tools/node_modules/playwright/index.js"; const { chromium } = PW;
const BASE = "http://localhost:5050/";
const OUT = process.env.OUT_DIR || "/tmp/";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const IMPORT_FILE = process.env.IMPORT_FILE || ROOT + "tests/fixtures/import-sample.json";
const log = (...a) => console.log("•", ...a);
const errors = [], failed = [];
let racing = false, deniedInRace = 0;
const expect = (cond, what) => { if (!cond) failed.push(what); console.log(cond ? "  ✓" : "  ✗", what); };
// تثبيت معرّف المالك كما في النشر الحقيقي: توليد القواعد والحزمة بالمعرّف ثم تحميل القواعد في المحاكي
const E2E = ROOT + "build/e2e/";
async function loadRules() {
  const rules = readFileSync(E2E + "firestore.rules", "utf8");
  const r = await fetch("http://127.0.0.1:8080/emulator/v1/projects/demo-lucarin:securityRules", { method: "PUT", body: JSON.stringify({ rules: { files: [{ name: "firestore.rules", content: rules }] } }) });
  if (!r.ok) throw new Error("rules upload " + r.status + " " + (await r.text()));
}
async function pinOwner(uid) {
  execFileSync("node", ["tools/gen-rules.mjs", "--test", uid, E2E, String(Math.floor(Date.now() / 1000))], { cwd: ROOT, stdio: "ignore" });
  execFileSync("node", ["tools/build.mjs", "--owner", E2E + "owner.js", "--out", E2E + "public/app.js"], { cwd: ROOT, stdio: "ignore" });
  await loadRules();
}
await loadRules();
const browser = await chromium.launch();
async function newPage(mobile = false) {
  const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  // أثناء اختبار الحفظ المتزامن يُتوقع رفض أحد الطرفين ثم نجاحه بإعادة المحاولة
  p.on("console", (m) => { if (m.type() === "error" && !(racing && /status of 403/.test(m.text()))) errors.push("console: " + m.text()); });
  p.on("response", (r) => { if (r.status() >= 400) { if (racing && r.status() === 403 && r.url().includes("documents:commit")) deniedInRace++; else errors.push("http " + r.status() + " " + r.url().slice(0, 140)); } });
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
await p.waitForSelector("text=حسابك جاهز", { timeout: 15000 });
const uid = (await p.locator(".auth-box .num strong").innerText()).trim();
expect(/^[A-Za-z0-9]{20,40}$/.test(uid), "owner sees own uid before pinning");
await new Promise((r) => setTimeout(r, 2500)); // التثبيت بعد آخر دخول بثوانٍ كما في الواقع
await pinOwner(uid);
await p.reload();
// الجلسة القديمة (قبل التثبيت) لا تعطي صلاحية المالك: يُطلب دخول جديد
await p.waitForSelector("text=فُعّلت صلاحية المالك", { timeout: 15000 }).catch(async (e) => {
  await p.screenshot({ path: "/tmp/fail-pin.png" }); console.log("PAGE TEXT:", (await p.locator("body").innerText()).slice(0, 500), errors.slice(-5)); throw e;
});
expect((await p.locator('[data-auth-act="owner"]').count()) === 0, "owner sign-up link hidden after pinning");
await p.fill('input[name="email"]', "m.alalshaikh@lucarin.com");
await p.fill('input[name="pw"]', "OwnerPass123");
await p.click("form[data-auth] button");
await p.waitForSelector(".topbar", { timeout: 15000 }).catch(async (e) => {
  console.log("PAGE TEXT:", (await p.locator("body").innerText()).slice(0, 600), errors.slice(-5)); throw e;
});
log("owner dashboard (pinned)");
// نقل بيانات النظام القديم أولًا كما سيحدث فعليًا، ثم يستمر الترقيم بعده
await p.goto(BASE + "#/backup"); await p.waitForSelector('[data-act="import"]');
await p.setInputFiles('[data-act="import"]', IMPORT_FILE); await p.waitForTimeout(2500);
const imp1 = await flash(p); log("import:", imp1);
await p.setInputFiles('[data-act="import"]', IMPORT_FILE); await p.waitForTimeout(2500);
const imp2 = await flash(p); log("import again:", imp2); expect(/4/.test(imp1) && !/تعذّر/.test(imp1), "old data imported into empty system");
expect(!/تعذّر/.test(imp2) && /0|لا جديد|لم يُستورد/.test(imp2), "second import of same file adds nothing");


await p.goto(BASE + "#/capital"); await p.waitForSelector('form[data-form="capital"]');
expect(/JE-/.test(await fill(p, "capital", { amount: "185,000", toAccount: "1110" })), "capital posted");
await p.goto(BASE + "#/expenses"); await p.waitForSelector('form[data-form="expense"]');
log("expense:", await fill(p, "expense", { account: "5203", amount: "1000", vat: "standard_exclusive", paidFrom: "1110", description: "إيجار المستودع" }));
log("hospitality:", await fill(p, "expense", { account: "5221", amount: "100", vat: "standard_exclusive", paidFrom: "1101", description: "ضيافة" }));
log("drawings:", await fill(p, "other", { kind: "3500", amount: "300", vat: "none", paidFrom: "1110", description: "وجبات الملاك" }));
expect(!/JE-/.test(await fill(p, "other", { kind: "1155", amount: "20000", vat: "standard_exclusive", paidFrom: "1110", description: "عربون المصنع" })), "supplier advance with VAT rejected");
expect(!/JE-/.test(await fill(p, "expense", { date: "2099-01-01", account: "5203", amount: "10", vat: "none", paidFrom: "1110" })), "future date rejected");
await p.goto(BASE + "#/journal"); await p.waitForSelector('form[data-form="revenue"]');
log("revenue:", await fill(p, "revenue", { account: "4100", amount: "5000", vat: "standard", receivedIn: "1110", description: "مبيعات" }));
expect(!/JE-/.test(await fill(p, "journal", { description: "يدوي", acc0: "1101", d0: "50", acc1: "1110", c1: "40" })), "unbalanced entry rejected");
// double submit: click twice quickly
const jf = p.locator('form[data-form="journal"]');
await jf.locator('[name="description"]').fill("تحويل للصندوق");
await jf.locator('[name="acc0"]').selectOption("1101"); await jf.locator('[name="d0"]').fill("500");
await jf.locator('[name="acc1"]').selectOption("1110"); await jf.locator('[name="c1"]').fill("500");
await Promise.all([jf.locator("button[type=submit]").click(), jf.locator("button[type=submit]").click({ force: true }).catch(() => {})]);
await p.waitForTimeout(1200);
const dup = await p.locator("td", { hasText: "تحويل للصندوق" }).count();
expect(dup === 1, "double submit makes one entry (got " + dup + ")");
// reverse
await p.locator('[data-act="reverse"]').first().click(); await p.waitForTimeout(1200);
expect(/عكس|JE-/.test(await flash(p)), "reversal posted");
await p.screenshot({ path: OUT + "journal.png", fullPage: true });

for (const slug of ["trial-balance", "balance-sheet", "income-statement", "cash-flows", "equity-changes", "vat-return"]) {
  await p.goto(BASE + `#/report/${slug}?start=2026-01-01&end=2026-12-31`); await p.waitForTimeout(400);
  const txt = await p.locator("main").innerText();
  expect(!/غير متوازن|لا تطابق/.test(txt), slug + " balanced");
  if (slug === "vat-return" || slug === "balance-sheet") await p.screenshot({ path: OUT + slug + ".png", fullPage: true });
}
const box7 = await p.locator("tr", { hasText: "المشتريات الخاضعة للنسبة الأساسية" }).innerText();
log("box 7 row:", box7.replace(/\s+/g, " "));

// المساعد المحاسبي: سؤال، اقتراح يفتح النموذج مملوءًا، وتلميح داخل نموذج المصروف
await p.goto(BASE + "#/assistant?" + new URLSearchParams({ q: "ما الفرق بين الأصول المتداولة وغير المتداولة؟" })); await p.waitForSelector(".answer");
expect((await p.locator(".answer h3").first().innerText()).includes("متداول"), "assistant answers an accounting question");
await p.goto(BASE + "#/assistant"); await p.waitForSelector('form[data-form="ask"]');
await p.fill('form[data-form="ask"] [name="q"]', "غداء الشركاء في مطعم"); await p.fill('form[data-form="ask"] [name="amount"]', "240");
await p.click('form[data-form="ask"] button'); await p.waitForSelector(".suggestion");
expect((await p.locator(".sugg-account").innerText()).includes("3500"), "assistant suggests drawings 3500 for owners' lunch");
await p.click('.suggestion .quick a.btn:not(.btn-light)'); await p.waitForSelector('form[data-form="other"]');
const of = p.locator('form[data-form="other"]');
expect(await of.locator('[name="kind"]').inputValue() === "3500" && await of.locator('[name="amount"]').inputValue() === "240.00", "suggestion pre-fills the payment form");
expect(/JE-/.test(await (async () => { await of.locator("button[type=submit]").click(); await p.waitForTimeout(700); return flash(p); })()), "pre-filled drawings saved after review");
const ef = p.locator('form[data-form="expense"]');
await ef.locator('[name="description"]').fill("بنزين السيارة"); await p.waitForSelector('[data-hint]:not([hidden])');
expect((await ef.locator("[data-hint]").innerText()).includes("5224"), "expense form hint suggests fuel 5224");
await ef.locator('[data-act="use-hint"]').click();
expect(await ef.locator('[name="account"]').inputValue() === "5224", "use-hint selects the suggested account");
await ef.locator('[name="description"]').fill("");
await p.goto(BASE + "#/budget"); await p.waitForSelector('form[data-form="plan"]');
log("plan:", await fill(p, "plan", { kind: "expense_budget", account: "5225", amount: "50000", note: "موازنة التسويق" }));

await p.goto(BASE + "#/report/balance-sheet?end=2026-12-31"); await p.waitForTimeout(500);
expect(!/غير متوازن/.test(await p.locator("main").innerText()), "balance sheet balanced after import");
const dl = p.waitForEvent("download"); await p.goto(BASE + "#/backup"); await p.click('[data-act="export"]'); log("backup file:", (await dl).suggestedFilename());
await p.goto(BASE + "#/users"); await p.waitForSelector('form[data-form="user"]');
const m1 = await fill(p, "user", { name: "عبدالله", email: "aa@test.com", role: "accountant" });
const m2 = await fill(p, "user", { name: "عبدالعزيز", email: "az@test.com", role: "partner" });
const pw = (m) => m.match(/المؤقتة: (\S+)/)?.[1];
expect(!!pw(m1) && !!pw(m2), "partner accounts created with temp passwords");
await p.goto(BASE + "#/dashboard"); await p.waitForTimeout(500);
await p.screenshot({ path: OUT + "dashboard.png", fullPage: true });
await p.click('[data-act="logout"]');

async function loginAs(page, email, pass, newPass) {
  await page.goto(BASE); await page.waitForSelector("form[data-auth]");
  await page.fill('input[name="email"]', email); await page.fill('input[name="pw"]', pass);
  await page.click("form[data-auth] button");
  await page.waitForSelector('form[data-form="password"]', { timeout: 15000 }).catch(async (e) => {
    await page.screenshot({ path: "/tmp/fail-login.png" }); console.log("PAGE TEXT:", (await page.locator("main").innerText().catch(() => "")).slice(0, 800), errors.slice(-5)); throw e;
  });
  log(email, "forced password change:", await fill(page, "password", { old: pass, new1: newPass, new2: newPass }));
  await page.waitForSelector(".topbar");
}
const a = await newPage();
await loginAs(a, "aa@test.com", pw(m1), "Abdullah12345");
expect((await a.locator('a[href="#/users"]').count()) === 0, "accountant has no users page");
await a.goto(BASE + "#/expenses"); await a.waitForSelector('form[data-form="expense"]');
expect(/JE-/.test(await fill(a, "expense", { account: "5205", amount: "230", vat: "standard_inclusive", paidFrom: "1101", description: "إنترنت" })), "accountant posts expense");
// حفظان في نفس اللحظة من جهازين: كلاهما يُحفظ برقمين مختلفين
const a2 = await newPage();
await a2.goto(BASE); await a2.waitForSelector("form[data-auth]");
await a2.fill('input[name="email"]', "aa@test.com"); await a2.fill('input[name="pw"]', "Abdullah12345");
await a2.click("form[data-auth] button"); await a2.waitForSelector(".topbar");
for (const pg of [a, a2]) { await pg.goto(BASE + "#/expenses"); await pg.waitForSelector('form[data-form="expense"]'); }
racing = true;
for (let round = 0; round < 3; round++) {
  const both = await Promise.all([a, a2].map((pg, k) => fill(pg, "expense", { account: "5205", amount: String(10 + k), vat: "none", paidFrom: "1101", description: `تزامن ${round}-${k}` })));
  expect(both.every((m) => /JE-/.test(m)), `concurrent saves round ${round} both succeed (${both.map((m) => m.slice(0, 40)).join(" | ")})`);
}
racing = false;
log("server refusals retried automatically during concurrent saves:", deniedInRace);

const z = await newPage(true);
await loginAs(z, "az@test.com", pw(m2), "Abdulaziz12345");
await z.goto(BASE + "#/journal"); await z.waitForTimeout(500);
expect((await z.locator('form[data-form="journal"]').count()) === 0, "partner sees no journal form");
await z.goto(BASE + "#/assistant?" + new URLSearchParams({ q: "إعلان سناب شات", amount: "3000" })); await z.waitForSelector(".suggestion");
await z.click('.suggestion .quick a.btn:not(.btn-light)'); await z.waitForSelector('form[data-form="request"]');
expect((await z.locator('form[data-form="request"] [name="details"]').inputValue()).includes("5225"), "partner turns a suggestion into a request for the accountant");
await z.goto(BASE + "#/requests"); await z.waitForSelector('form[data-form="request"]');
log("partner request:", await fill(z, "request", { kind: "add", details: "أرجو إضافة فاتورة الشحن 450 ريال" }));
await z.goto(BASE + "#/dashboard"); await z.waitForTimeout(500);
await z.screenshot({ path: OUT + "mobile-partner.png", fullPage: false });
await a.goto(BASE + "#/requests"); await a.waitForTimeout(800);
await a.locator('[data-act="decide"][data-status="done"]').first().click(); await a.waitForTimeout(800);
log("accountant decided:", await flash(a));
await a.goto(BASE + "#/activity"); await a.waitForTimeout(500);
expect((await a.locator("tbody tr").count()) > 5, "activity log has rows");
const realErrors = errors;
expect(realErrors.length === 0, "no page errors " + JSON.stringify(realErrors.slice(0, 5)));
await browser.close();
console.log(failed.length ? "E2E FAILED: " + failed.join(" | ") : "E2E PASSED");
process.exit(failed.length ? 1 : 0);
