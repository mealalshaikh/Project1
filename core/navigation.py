"""القائمة الجانبية. الصفحات التي تبنيها وحدات لاحقة معلّمة بـ ready=False حتى تُربط."""

NAV_SECTIONS = [
    {
        "title": "الرئيسية",
        "items": [
            {"slug": "dashboard", "label": "لوحة المعلومات", "icon": "▦", "ready": True},
        ],
    },
    {
        "title": "العمليات اليومية",
        "items": [
            {"slug": "journal", "label": "القيود اليومية", "icon": "✎", "ready": True,
             "about": "إدخال القيود المزدوجة (مدين/دائن) وترحيلها، مع منع تعديل القيد بعد ترحيله."},
            {"slug": "expenses", "label": "المصروفات اليومية والشهرية", "icon": "⇣", "ready": True,
             "about": "تسجيل المصروفات مع ضريبة المدخلات 15%، وتجميعها يومياً وشهرياً حسب البند."},
        ],
    },
    {
        "title": "رأس المال والتخطيط",
        "items": [
            {"slug": "capital", "label": "رأس المال وحقوق الملكية", "icon": "◆", "ready": True,
             "about": "رأس المال المدفوع، مساهمات وسحوبات الشركاء، والاحتياطيات."},
            {"slug": "savings", "label": "المبالغ المدخرة", "icon": "◎", "ready": True,
             "about": "أهداف الادخار والمبالغ المجنّبة، ونسبة التحقق من كل هدف."},
            {"slug": "budget", "label": "الموازنة المخططة", "icon": "▤", "ready": True,
             "about": "المبالغ المخطط لها لكل بند، ومقارنة الفعلي بالمخطط شهرياً."},
        ],
    },
    {
        "title": "الحسابات والقوائم",
        "items": [
            {"slug": "accounts", "label": "دليل الحسابات", "icon": "☰", "ready": True,
             "about": "دليل حسابات مبني على تصنيف SOCPA: أصول، خصوم، حقوق ملكية، إيرادات، مصروفات."},
            {"slug": "trial-balance", "label": "ميزان المراجعة", "icon": "⚖", "ready": True,
             "about": "أرصدة جميع الحسابات مدين/دائن في تاريخ محدد."},
            {"slug": "balance-sheet", "label": "قائمة المركز المالي", "icon": "①", "ready": True,
             "about": "الأصول = الخصوم + حقوق الملكية في تاريخ محدد (IFRS/SOCPA)."},
            {"slug": "income-statement", "label": "قائمة الدخل", "icon": "②", "ready": True,
             "about": "الإيرادات والمصروفات وصافي الربح أو الخسارة للفترة، شاملاً الزكاة."},
            {"slug": "cash-flows", "label": "قائمة التدفقات النقدية", "icon": "③", "ready": True,
             "about": "التدفقات من الأنشطة التشغيلية والاستثمارية والتمويلية."},
            {"slug": "equity-changes", "label": "قائمة التغيرات في حقوق الملكية", "icon": "④", "ready": True,
             "about": "حركة رأس المال والاحتياطيات والأرباح المبقاة خلال الفترة."},
            {"slug": "vat-return", "label": "إقرار ضريبة القيمة المضافة", "icon": "%", "ready": True,
             "about": "ضريبة المخرجات ناقص ضريبة المدخلات للفترة، وفق نموذج هيئة الزكاة والضريبة والجمارك."},
        ],
    },
]


def find_item(slug):
    for section in NAV_SECTIONS:
        for item in section["items"]:
            if item["slug"] == slug:
                return item
    return None
