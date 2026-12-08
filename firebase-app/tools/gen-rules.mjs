// يولّد قواعد الأمان وملف المالك من القالب tools/firestore.rules.tpl.
//   node tools/gen-rules.mjs <OWNER_UID>          للنشر: يكتب firestore.rules و src/owner.js (المعرّف 28 خانة من شاشة «حسابك جاهز»)
//   node tools/gen-rules.mjs --reset              يعيد الملفين لحالة «لا مالك» (آمنة)
//   node tools/gen-rules.mjs --test <uid> <dir> [pinTime]   للاختبارات فقط: يكتب <dir>/firestore.rules و <dir>/owner.js ولا يلمس ملفات النشر
import { fileURLToPath } from "node:url";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
const ROOT = fileURLToPath(new URL("..", import.meta.url)); // يعمل على ويندوز أيضًا
const a = process.argv.slice(2);
let uid, outDir, pinTime, mode;
if (a[0] === "--test") { mode = "test"; uid = a[1]; outDir = resolve(a[2] || "build/test"); pinTime = Number(a[3] || 0); }
else if (a[0] === "--reset") { mode = "reset"; uid = "OWNER_UID_NOT_SET"; pinTime = 0; }
else {
  mode = "deploy"; uid = a[0];
  if (!/^[A-Za-z0-9]{28}$/.test(uid || "")) { console.error("Usage: node tools/gen-rules.mjs <OWNER_UID>  (28 letters/digits from the 'account ready' screen)"); process.exit(1); }
  // الدخول قبل هذه اللحظة لا يعطي صلاحية المالك (يُبطل أي جلسة قديمة لمن سجّل البريد قبل المالك)
  pinTime = Math.floor(Date.now() / 1000);
}
if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid || "") || !Number.isInteger(pinTime)) { console.error("bad uid or pin time"); process.exit(1); }
const OWNER_EMAIL = "m.alalshaikh@lucarin.com";
const OWNER_NAME = "محمد الشيخ (المالك)";
const N = 6; // الحد الأقصى لأسطر القيد، نفس MAX_LINES في src/ledger.js
const codes = JSON.parse(readFileSync(ROOT + "src/chart-data.json")).filter((x) => x.postable).map((x) => x.code);
const idx = [...Array(N).keys()];
const sum = (f) => idx.map((i) => `${f}(ls, n, ${i})`).join(" + ");
const t = readFileSync(ROOT + "tools/firestore.rules.tpl", "utf8")
  .replaceAll("%OWNER_UID%", uid).replaceAll("%OWNER_EMAIL%", OWNER_EMAIL).replaceAll("%OWNER_NAME%", OWNER_NAME)
  .replaceAll("%PIN_TIME%", String(pinTime)).replaceAll("%N%", String(N))
  .replaceAll("%CODES_RE%", codes.join("|"))
  .replaceAll("%LINES_OK%", idx.map((i) => `lineAt(ls, n, ${i})`).join("\n        && "))
  .replaceAll("%SUM_D%", sum("dAt")).replaceAll("%SUM_C%", sum("cAt"))
  .replaceAll("%MIRROR%", idx.map((i) => `mirrorAt(ls, os, n, ${i})`).join("\n        && "));
const owner = `// مولَّد من tools/gen-rules.mjs\nexport const OWNER_UID = ${JSON.stringify(uid)};\nexport const OWNER_PIN_TIME = ${pinTime};\nexport const OWNER_EMAIL = ${JSON.stringify(OWNER_EMAIL)};\nexport const OWNER_NAME = ${JSON.stringify(OWNER_NAME)};\n`;
if (mode === "test") {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(outDir + "/firestore.rules", t); writeFileSync(outDir + "/owner.js", owner);
} else {
  writeFileSync(ROOT + "firestore.rules", t); writeFileSync(ROOT + "src/owner.js", owner);
}
console.log(`${mode}: rules generated for owner uid ${uid}, pin time ${pinTime}`);
