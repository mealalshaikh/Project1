// فحص قبل النشر (يُشغَّل تلقائيًا من firebase.json): يمنع نشر قواعد أو تطبيق بمالك تجريبي أو بلا مالك،
// أو قواعد لا تطابق التطبيق المبني.
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
const ROOT = fileURLToPath(new URL("..", import.meta.url)); // يعمل على ويندوز أيضًا
const rules = readFileSync(ROOT + "firestore.rules", "utf8");
const app = readFileSync(ROOT + "public/app.js", "utf8");
const m = /request\.auth\.uid == '([^']*)'/.exec(rules);
const pin = /auth_time', 0\) >= (\d+)/.exec(rules);
const fail = (msg) => { console.error("DEPLOY BLOCKED: " + msg); process.exit(1); };
if (m && m[1] === "OWNER_UID_NOT_SET") {
  // النشر الأول قبل تسجيل المالك: آمن، فلا أحد مالكًا ولا يستطيع أحد القراءة أو الكتابة بعد
  if (!app.includes("OWNER_UID_NOT_SET")) fail("public/app.js does not match firestore.rules. Run: npm run build");
  console.log("deploy check: FIRST DEPLOY, no owner pinned yet (the owner cannot sign in yet; existing partner accounts keep their access). Next: owner signs up, then gen-rules <uid>.");
  process.exit(0);
}
if (!m || !/^[A-Za-z0-9]{28}$/.test(m[1])) fail(`owner uid in firestore.rules is "${m?.[1]}". Run: node tools/gen-rules.mjs <OWNER_UID> then npm run build`);
if (!pin || Number(pin[1]) < 1700000000) fail("owner pin time missing. Run gen-rules with the real uid.");
if (!app.includes(m[1])) fail("public/app.js was built for a different owner. Run: npm run build");
if (Number(pin[1]) > Date.now() / 1000 + 300) fail("owner pin time is in the future; the owner could not sign in. Run gen-rules again.");
if (!new RegExp(`\\b${pin[1]}\\b`).test(app)) fail("pin time in public/app.js differs from firestore.rules. Run: npm run build");
console.log("deploy check OK: owner", m[1]);
