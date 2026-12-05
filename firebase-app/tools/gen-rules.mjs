// يولّد firestore.rules و src/owner.js من القالب.
// الاستخدام: node tools/gen-rules.mjs <OWNER_UID>   (بدون معرّف = لا مالك؛ آمن افتراضيًا)
import { readFileSync, writeFileSync } from "node:fs";
const uid = process.argv[2] || process.env.OWNER_UID || "OWNER_UID_NOT_SET";
if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw new Error("bad uid");
const OWNER_EMAIL = "m.alalshaikh@lucarin.com";
const OWNER_NAME = "محمد الشيخ (المالك)";
const N = 6; // الحد الأقصى لأسطر القيد، نفس MAX_LINES في src/ledger.js
const codes = JSON.parse(readFileSync(new URL("../src/chart-data.json", import.meta.url))).filter((a) => a.postable).map((a) => a.code);
const idx = [...Array(N).keys()];
const sum = (f) => idx.map((i) => `${f}(ls, n, ${i})`).join(" + ");
let t = readFileSync(new URL("./firestore.rules.tpl", import.meta.url), "utf8");
t = t.replaceAll("%OWNER_UID%", uid).replaceAll("%OWNER_EMAIL%", OWNER_EMAIL).replaceAll("%OWNER_NAME%", OWNER_NAME)
  .replaceAll("%N%", String(N))
  .replaceAll("%CODES_RE%", codes.join("|"))
  .replaceAll("%LINES_OK%", idx.map((i) => `lineAt(ls, n, ${i})`).join("\n        && "))
  .replaceAll("%SUM_D%", sum("dAt")).replaceAll("%SUM_C%", sum("cAt"))
  .replaceAll("%MIRROR%", idx.map((i) => `mirrorAt(ls, os, n, ${i})`).join("\n        && "));
writeFileSync(new URL("../firestore.rules", import.meta.url), t);
writeFileSync(new URL("../src/owner.js", import.meta.url), `// مولَّد من tools/gen-rules.mjs\nexport const OWNER_UID = ${JSON.stringify(uid)};\nexport const OWNER_EMAIL = ${JSON.stringify(OWNER_EMAIL)};\nexport const OWNER_NAME = ${JSON.stringify(OWNER_NAME)};\n`);
console.log("firestore.rules generated for owner uid:", uid);
