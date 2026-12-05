# يشغّل التجربة الكاملة في المتصفح على محاكيات Firebase (تُستدعى من firebase emulators:exec)
DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DIR/public" && python3 -m http.server 5050 >/dev/null 2>&1 &
SRV=$!
sleep 1
node "$DIR/tests/e2e.mjs"; CODE=$?
kill $SRV 2>/dev/null
exit $CODE
