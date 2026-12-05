"""Export posted journal entries and planned amounts from the old Django system (db.sqlite3)
to lokarin-export.json, ready for "Backup & import" in the Firebase app.

Usage (Windows, in the old lokarin folder):  python export_from_django.py db.sqlite3
Read-only: it never writes to the database.
"""
import json
import sqlite3
import sys
from decimal import Decimal


MAX_LINES = 6  # same as src/ledger.js and the Firestore rules


def halalas(v):
    return int((Decimal(str(v or 0)) * 100).quantize(Decimal("1")))


def main(path):
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    users = {r["id"]: (f'{r["first_name"]} {r["last_name"]}'.strip() or r["username"])
             for r in con.execute("select id, username, first_name, last_name from auth_user")}
    entries = {}
    rows = con.execute(
        "select e.id, e.number, e.date, e.description, e.reference, e.reversal_of_id, e.is_closing, e.created_by_id "
        "from ledger_journalentry e where e.status = 'posted' order by e.date, e.number")
    for r in rows:
        number = r["number"]
        year, seq = int(number.split("-")[1]), int(number.split("-")[2])
        entries[r["id"]] = {
            "id": f"old-{r['id']}", "number": number, "seq": seq, "year": year, "date": str(r["date"])[:10],
            "period": str(r["date"])[:7], "description": r["description"], "reference": r["reference"] or "",
            "lines": [], "total": 0, "createdBy": "", "createdByName": users.get(r["created_by_id"], ""),
            "reversalOf": f"old-{r['reversal_of_id']}" if r["reversal_of_id"] else None, "reversedBy": None,
            "isClosing": bool(r["is_closing"]),
        }
    for r in con.execute(
            "select l.entry_id, a.code, l.debit, l.credit, l.description, l.vat_category from ledger_journalline l "
            "join ledger_account a on a.id = l.account_id order by l.id"):
        e = entries.get(r["entry_id"])
        if not e:
            continue
        d, c = halalas(r["debit"]), halalas(r["credit"])
        e["lines"].append({"a": r["code"], "d": d, "c": c, "vat": r["vat_category"] or "", "desc": r["description"] or ""})
        e["total"] += d
    # Firebase rules accept at most MAX_LINES lines per entry: merge lines with the same account, VAT type and side.
    too_long = []
    for e in entries.values():
        if len(e["lines"]) > MAX_LINES:
            merged = {}
            for l in e["lines"]:
                key = (l["a"], l["vat"], "d" if l["d"] else "c")
                if key in merged:
                    m = merged[key]
                    m["d"] += l["d"]; m["c"] += l["c"]
                    if l["desc"] and l["desc"] not in m["desc"]:
                        m["desc"] = (m["desc"] + " + " + l["desc"]).strip(" +")[:200]
                else:
                    merged[key] = dict(l)
            e["lines"] = list(merged.values())
        if len(e["lines"]) > MAX_LINES:
            too_long.append(e)
    for e in entries.values():
        if e["reversalOf"]:
            orig = next((x for x in entries.values() if x["id"] == e["reversalOf"]), None)
            if orig:
                orig["reversedBy"] = e["id"]
    plans = [{"id": f'{r["kind"]}_{r["code"]}_{r["year"]}_{r["month"]}', "kind": r["kind"], "account": r["code"],
              "year": r["year"], "month": r["month"], "amount": halalas(r["amount"]), "note": r["note"] or ""}
             for r in con.execute("select p.kind, a.code, p.year, p.month, p.amount, p.note from ledger_plannedamount p "
                                  "join ledger_account a on a.id = p.account_id")]
    out = {"app": "lucarin-finance", "source": "django", "entries": list(entries.values()), "plans": plans}
    with open("lokarin-export.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(f"OK: {len(entries)} entries, {len(plans)} planned amounts -> lokarin-export.json")
    if too_long:
        print(f"WARNING: {len(too_long)} entries still have more than {MAX_LINES} lines after merging; the import will refuse the file:")
        for e in too_long:
            print(f"  {e['number']}  {e['date']}  {len(e['lines'])} lines  {e['description'][:60]}")
        print("Split each of these into smaller entries in the old system (or tell the assistant), then export again.")
        sys.exit(2)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "db.sqlite3")
