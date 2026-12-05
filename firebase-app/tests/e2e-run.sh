# يشغّل التجربة الكاملة في المتصفح على محاكيات Firebase (تُستدعى من firebase emulators:exec)
# يبني نسخة اختبار منفصلة في build/e2e فلا يلمس firestore.rules ولا public/app.js الخاصين بالنشر.
set -e
DIR="$(cd "$(dirname "$0")/.." && pwd)"
rm -rf "$DIR/build/e2e" && mkdir -p "$DIR/build/e2e"
cp -r "$DIR/public" "$DIR/build/e2e/public"
node "$DIR/tools/gen-rules.mjs" --test OWNER_UID_NOT_SET "$DIR/build/e2e" 0 >/dev/null
node "$DIR/tools/build.mjs" --owner "$DIR/build/e2e/owner.js" --out "$DIR/build/e2e/public/app.js" >/dev/null
set +e
(cd "$DIR/build/e2e/public" && exec python3 -m http.server 5050 >/dev/null 2>&1) &
SRV=$!
sleep 1
node "$DIR/tests/e2e.mjs"; CODE=$?
kill $SRV 2>/dev/null
exit $CODE
