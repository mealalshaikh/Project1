"""بيانات تجريبية (وهمية) لتجربة القوائم: السنة المالية 2026."""
from datetime import date

from .chart import DEFAULT_CHART
from .models import JournalEntry, JournalLine as L, Ledger
from .vat import purchase_entry, sale_entry


def demo_ledger() -> Ledger:
    led = Ledger(DEFAULT_CHART)
    E = JournalEntry
    led.post(E("JV-001", date(2026, 1, 1), "إيداع رأس المال",
               [L("1102", debit=500000), L("3101", credit=500000)]))
    led.post(E("JV-002", date(2026, 1, 5), "شراء معدات مكتبية",
               [L("1601", debit=80000, vat_category="standard"),
                L("1501", debit=12000), L("1102", credit=92000)]))
    led.post(E("JV-003", date(2026, 1, 10), "قرض بنكي طويل الأجل",
               [L("1102", debit=200000), L("2601", credit=200000)]))
    led.post(purchase_entry("JV-004", date(2026, 2, 1), "شراء بضاعة", 150000,
                            "1301", "2101", "1501"))
    led.post(sale_entry("JV-005", date(2026, 3, 15), "مبيعات آجلة", 220000,
                        "4101", "1201", "2301"))
    led.post(E("JV-006", date(2026, 3, 15), "تكلفة البضاعة المباعة",
               [L("5101", debit=120000), L("1301", credit=120000)]))
    led.post(sale_entry("JV-007", date(2026, 4, 2), "تصدير خدمات", 40000,
                        "4102", "1102", "2301", category="export"))
    led.post(E("JV-008", date(2026, 4, 30), "تحصيل من العملاء",
               [L("1102", debit=200000), L("1201", credit=200000)]))
    led.post(E("JV-009", date(2026, 5, 1), "سداد للموردين",
               [L("2101", debit=172500), L("1102", credit=172500)]))
    led.post(E("JV-010", date(2026, 6, 30), "رواتب النصف الأول",
               [L("5301", debit=90000), L("1102", credit=90000)]))
    led.post(purchase_entry("JV-011", date(2026, 7, 1), "إيجار سنوي للمكتب", 60000,
                            "5302", "1102", "1501"))
    led.post(purchase_entry("JV-012", date(2026, 8, 1), "اشتراك برمجيات من مورد خارجي", 10000,
                            "5306", "1102", "1501", category="reverse_charge",
                            output_vat_code="2301"))
    led.post(E("JV-013", date(2026, 12, 31), "إهلاك المعدات",
               [L("5304", debit=16000), L("1602", credit=16000)]))
    led.post(E("JV-014", date(2026, 12, 31), "فوائد القرض",
               [L("5501", debit=8000), L("1102", credit=8000)]))
    led.post(E("JV-015", date(2026, 12, 31), "قسط القرض",
               [L("2601", debit=40000), L("1102", credit=40000)]))
    led.post(E("JV-016", date(2026, 12, 31), "مخصص الزكاة (تقديري)",
               [L("5901", debit=7500), L("2401", credit=7500)]))
    led.post(E("JV-017", date(2026, 12, 31), "توزيعات أرباح معلنة",
               [L("3501", debit=5000), L("1102", credit=5000)]))
    return led
