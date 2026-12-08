// يبني التطبيق. للنشر: node tools/build.mjs  (يستعمل src/owner.js ويكتب public/app.js)
// للاختبار: node tools/build.mjs --owner build/e2e/owner.js --out build/e2e/public/app.js
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { resolve } from "node:path";
const ROOT = fileURLToPath(new URL("..", import.meta.url)); // يعمل على ويندوز أيضًا
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? resolve(process.argv[i + 1]) : d; };
const ownerFile = arg("--owner", ROOT + "src/owner.js");
const outfile = arg("--out", ROOT + "public/app.js");
const ownerPlugin = { name: "owner", setup(b) { b.onResolve({ filter: /^\.\/owner\.js$/ }, () => ({ path: ownerFile })); } };
await build({ entryPoints: [ROOT + "src/app.js"], bundle: true, minify: true, format: "esm", target: "es2020", outfile, plugins: [ownerPlugin], logLevel: "warning" });
if (!process.argv.includes("--out")) {
  for (const m of ["ledger", "assistant"]) await build({ entryPoints: [ROOT + `src/${m}.js`], bundle: true, format: "esm", platform: "node", outfile: ROOT + `build/${m}.mjs`, logLevel: "warning" });
}
console.log("built", outfile, "owner from", ownerFile);
