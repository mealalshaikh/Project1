"""دليل حسابات مبدئي لشركة لوكارين.

افتراض: الترقيم والتسميات مقترحة على النمط الشائع في المملكة
(1 أصول، 2 مطلوبات، 3 حقوق ملكية، 4 إيرادات، 5 مصروفات) ويُعدَّل حسب
نشاط الشركة الفعلي.
"""
from .models import Account

A = Account

DEFAULT_CHART = [
    # الأصول المتداولة
    A("1101", "النقدية في الصندوق", "asset", "current", is_cash=True),
    A("1102", "النقدية لدى البنوك", "asset", "current", is_cash=True),
    A("1201", "الذمم المدينة - العملاء", "asset", "current"),
    A("1301", "المخزون", "asset", "current"),
    A("1401", "مصروفات مدفوعة مقدماً", "asset", "current"),
    A("1501", "ضريبة القيمة المضافة - مدخلات", "asset", "current", vat_role="input"),
    # الأصول غير المتداولة
    A("1601", "الممتلكات والمعدات", "asset", "non_current"),
    A("1602", "مجمع إهلاك الممتلكات والمعدات", "asset", "non_current", contra=True,
      cash_flow="operating"),
    A("1701", "الأصول غير الملموسة", "asset", "non_current"),
    # المطلوبات المتداولة
    A("2101", "الذمم الدائنة - الموردون", "liability", "current"),
    A("2201", "مصروفات مستحقة", "liability", "current"),
    A("2301", "ضريبة القيمة المضافة - مخرجات", "liability", "current", vat_role="output"),
    A("2302", "ضريبة القيمة المضافة - صافي مستحق للهيئة", "liability", "current"),
    A("2401", "الزكاة المستحقة", "liability", "current"),
    A("2501", "الجزء المتداول من القروض", "liability", "current", cash_flow="financing"),
    # المطلوبات غير المتداولة
    A("2601", "قروض طويلة الأجل", "liability", "non_current"),
    A("2701", "مخصص مكافأة نهاية الخدمة", "liability", "non_current", cash_flow="operating"),
    # حقوق الملكية
    A("3101", "رأس المال", "equity", "share_capital"),
    A("3201", "الاحتياطي النظامي", "equity", "statutory_reserve"),
    A("3301", "احتياطيات أخرى", "equity", "other_reserves"),
    A("3401", "الأرباح المبقاة", "equity", "retained_earnings"),
    A("3501", "توزيعات أرباح", "equity", "dividends"),
    # الإيرادات
    A("4101", "إيرادات المبيعات", "revenue", "operating"),
    A("4102", "إيرادات الخدمات", "revenue", "operating"),
    A("4901", "إيرادات أخرى", "revenue", "other"),
    # المصروفات
    A("5101", "تكلفة المبيعات", "expense", "cost_of_revenue"),
    A("5201", "مصروفات تسويق وإعلان", "expense", "selling"),
    A("5301", "الرواتب والأجور", "expense", "admin"),
    A("5302", "الإيجارات", "expense", "admin"),
    A("5303", "الكهرباء والمياه والاتصالات", "expense", "admin"),
    A("5304", "مصروف الإهلاك", "expense", "admin"),
    A("5305", "رسوم حكومية", "expense", "admin"),
    A("5306", "مصروفات عمومية أخرى", "expense", "admin"),
    A("5401", "مصروف مكافأة نهاية الخدمة", "expense", "admin"),
    A("5501", "مصروفات تمويلية", "expense", "finance"),
    A("5901", "مصروف الزكاة", "expense", "zakat"),
]
