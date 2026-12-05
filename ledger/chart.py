"""دليل الحسابات الافتراضي لشركة لوكارين.

مبني على المعايير الدولية للتقرير المالي (IFRS) المعتمدة في المملكة من الهيئة السعودية
للمراجعين والمحاسبين (SOCPA)، مع حسابات ضريبة القيمة المضافة والزكاة الخاصة بهيئة
الزكاة والضريبة والجمارك (ZATCA) والتأمينات الاجتماعية.

الترقيم: 1 أصول، 2 التزامات، 3 حقوق ملكية، 4 إيرادات، 5 مصروفات.
الحسابات المكوّنة من رقمين حسابات رئيسية للتجميع ولا تقبل الترحيل.

[افتراض] المواضع المعلّمة بـ "افتراض" تحتاج تأكيداً من الشركة أو المحاسب القانوني.
"""
from .models import (
    AccountSubtype as S,
    AccountType as T,
    CashFlowCategory as CF,
    ExpenseFrequency as F,
)

# (code, name_ar, name_en, type, subtype, cash_flow, parent_code, is_postable, expense_frequency, note)
DEFAULT_CHART = [
    # ===== 1 الأصول =====
    ("1", "الأصول", "Assets", T.ASSET, "", "", None, False, "", ""),
    ("11", "الأصول المتداولة", "Current assets", T.ASSET, S.CURRENT, "", "1", False, "", ""),
    ("1101", "الصندوق (النقدية)", "Cash on hand", T.ASSET, S.CURRENT, CF.CASH, "11", True, "", ""),
    ("1102", "العهدة النثرية", "Petty cash", T.ASSET, S.CURRENT, CF.CASH, "11", True, "",
     "يُصرف منها الصرف اليومي الصغير."),
    ("1110", "البنك - الحساب الجاري", "Bank - current account", T.ASSET, S.CURRENT, CF.CASH, "11", True, "", ""),
    ("1120", "البنك - حساب الادخار والودائع", "Bank - savings & deposits", T.ASSET, S.CURRENT,
     CF.INVESTING, "11", True, "",
     "المبالغ المدخرة فعلياً. [افتراض] ودائع لأكثر من 3 أشهر فتُصنَّف استثمارية لا نقداً "
     "(IAS 7)؛ إن كانت قابلة للسحب فوراً يُغيَّر التصنيف إلى نقد وما في حكمه."),
    ("1130", "الذمم المدينة (العملاء)", "Trade receivables", T.ASSET, S.CURRENT, CF.OPERATING, "11", True, "", ""),
    ("1135", "مخصص خسائر الائتمان المتوقعة", "Expected credit loss allowance", T.ASSET, S.CONTRA,
     CF.OPERATING, "11", True, "", "حساب مقابل للذمم المدينة (IFRS 9)."),
    ("1140", "المخزون", "Inventory", T.ASSET, S.CURRENT, CF.OPERATING, "11", True, "", ""),
    ("1150", "مصروفات مدفوعة مقدماً", "Prepaid expenses", T.ASSET, S.CURRENT, CF.OPERATING, "11", True, "", ""),
    ("1155", "دفعات مقدمة للموردين", "Advances to suppliers", T.ASSET, S.CURRENT, CF.OPERATING, "11", True, "", ""),
    ("1160", "ضريبة القيمة المضافة - المدخلات", "Input VAT", T.ASSET, S.CURRENT, CF.OPERATING, "11", True, "",
     "ضريبة المشتريات القابلة للاسترداد (15%)."),
    ("1170", "سلف وعهد الموظفين", "Employee advances", T.ASSET, S.CURRENT, CF.OPERATING, "11", True, "", ""),
    ("12", "الأصول غير المتداولة", "Non-current assets", T.ASSET, S.NON_CURRENT, "", "1", False, "", ""),
    ("1210", "الأراضي", "Land", T.ASSET, S.NON_CURRENT, CF.INVESTING, "12", True, "", ""),
    ("1220", "المباني", "Buildings", T.ASSET, S.NON_CURRENT, CF.INVESTING, "12", True, "", ""),
    ("1230", "الأثاث والتجهيزات", "Furniture & fixtures", T.ASSET, S.NON_CURRENT, CF.INVESTING, "12", True, "", ""),
    ("1240", "أجهزة الحاسب والمعدات", "Computers & equipment", T.ASSET, S.NON_CURRENT, CF.INVESTING, "12", True, "", ""),
    ("1250", "السيارات", "Vehicles", T.ASSET, S.NON_CURRENT, CF.INVESTING, "12", True, "", ""),
    ("1260", "الأصول غير الملموسة", "Intangible assets", T.ASSET, S.NON_CURRENT, CF.INVESTING, "12", True, "", ""),
    ("1270", "أصول حق الاستخدام", "Right-of-use assets", T.ASSET, S.NON_CURRENT, CF.INVESTING, "12", True, "",
     "عقود الإيجار وفق IFRS 16."),
    ("1290", "مجمع الإهلاك والإطفاء", "Accumulated depreciation", T.ASSET, S.CONTRA, CF.INVESTING, "12", True, "", ""),

    # ===== 2 الالتزامات =====
    ("2", "الالتزامات", "Liabilities", T.LIABILITY, "", "", None, False, "", ""),
    ("21", "الالتزامات المتداولة", "Current liabilities", T.LIABILITY, S.CURRENT, "", "2", False, "", ""),
    ("2110", "الذمم الدائنة (الموردون)", "Trade payables", T.LIABILITY, S.CURRENT, CF.OPERATING, "21", True, "", ""),
    ("2120", "ضريبة القيمة المضافة - المخرجات", "Output VAT", T.LIABILITY, S.CURRENT, CF.OPERATING, "21", True, "", ""),
    ("2125", "ضريبة القيمة المضافة - صافي المستحق", "VAT payable (net)", T.LIABILITY, S.CURRENT, CF.OPERATING,
     "21", True, "", "يُقفل فيه المدخلات والمخرجات عند تقديم الإقرار."),
    ("2130", "مصروفات مستحقة", "Accrued expenses", T.LIABILITY, S.CURRENT, CF.OPERATING, "21", True, "", ""),
    ("2140", "رواتب مستحقة", "Salaries payable", T.LIABILITY, S.CURRENT, CF.OPERATING, "21", True, "", ""),
    ("2150", "التأمينات الاجتماعية المستحقة", "GOSI payable", T.LIABILITY, S.CURRENT, CF.OPERATING, "21", True, "", ""),
    ("2160", "الزكاة المستحقة", "Zakat payable", T.LIABILITY, S.CURRENT, CF.OPERATING, "21", True, "", ""),
    ("2170", "إيرادات مقبوضة مقدماً", "Deferred revenue", T.LIABILITY, S.CURRENT, CF.OPERATING, "21", True, "",
     "التزامات العقود وفق IFRS 15."),
    ("2180", "قروض قصيرة الأجل", "Short-term loans", T.LIABILITY, S.CURRENT, CF.FINANCING, "21", True, "", ""),
    ("22", "الالتزامات غير المتداولة", "Non-current liabilities", T.LIABILITY, S.NON_CURRENT, "", "2", False, "", ""),
    ("2210", "مخصص مكافأة نهاية الخدمة", "End-of-service benefits", T.LIABILITY, S.NON_CURRENT, CF.OPERATING,
     "22", True, "", "وفق نظام العمل السعودي وIAS 19."),
    ("2220", "قروض طويلة الأجل", "Long-term loans", T.LIABILITY, S.NON_CURRENT, CF.FINANCING, "22", True, "", ""),
    ("2230", "التزامات عقود الإيجار", "Lease liabilities", T.LIABILITY, S.NON_CURRENT, CF.FINANCING, "22", True, "",
     "IFRS 16."),

    # ===== 3 حقوق الملكية =====
    ("3", "حقوق الملكية", "Equity", T.EQUITY, "", "", None, False, "", ""),
    ("3100", "رأس المال", "Share capital", T.EQUITY, S.CAPITAL, CF.FINANCING, "3", True, "", ""),
    ("3200", "الاحتياطي النظامي", "Statutory reserve", T.EQUITY, S.RESERVE, CF.FINANCING, "3", True, "",
     "[افتراض] نظام الشركات 1443هـ ألغى إلزامية الاحتياطي النظامي وتركه لعقد التأسيس؛ "
     "يُستخدم فقط إن نص عليه عقد تأسيس لوكارين."),
    ("3300", "احتياطي اتفاقي (مدخرات مجنّبة)", "Contractual reserve (appropriated savings)", T.EQUITY,
     S.RESERVE, CF.FINANCING, "3", True, "",
     "تجنيب جزء من الأرباح للادخار بقرار من الشركاء؛ لا يغيّر النقد."),
    ("3400", "الأرباح المبقاة (الخسائر المتراكمة)", "Retained earnings", T.EQUITY, S.RETAINED_EARNINGS,
     CF.FINANCING, "3", True, "", "يُقفل فيه صافي الربح أو الخسارة في نهاية السنة."),
    ("3500", "جاري الشركاء / المالك", "Partners' current account", T.EQUITY, S.OWNER_CURRENT, CF.FINANCING,
     "3", True, "", "[افتراض] الكيان القانوني للشركة غير مؤكد (مؤسسة فردية أو ذات مسؤولية محدودة)."),

    # ===== 4 الإيرادات =====
    ("4", "الإيرادات", "Revenue", T.REVENUE, "", "", None, False, "", ""),
    ("4100", "إيرادات المبيعات", "Sales revenue", T.REVENUE, S.OPERATING, CF.OPERATING, "4", True, "", ""),
    ("4200", "إيرادات الخدمات", "Service revenue", T.REVENUE, S.OPERATING, CF.OPERATING, "4", True, "", ""),
    ("4300", "مردودات ومسموحات المبيعات", "Sales returns & allowances", T.REVENUE, S.CONTRA, CF.OPERATING,
     "4", True, "", ""),
    ("4900", "إيرادات أخرى", "Other income", T.REVENUE, S.OTHER, CF.OPERATING, "4", True, "", ""),

    # ===== 5 المصروفات =====
    ("5", "المصروفات", "Expenses", T.EXPENSE, "", "", None, False, "", ""),
    ("5100", "تكلفة المبيعات", "Cost of sales", T.EXPENSE, S.COST_OF_SALES, CF.OPERATING, "5", True, "", ""),
    ("52", "المصروفات العمومية والإدارية", "General & administrative expenses", T.EXPENSE, S.OPERATING, "",
     "5", False, "", ""),
    # صرف شهري ثابت ومتكرر  [افتراض في توزيع اليومي/الشهري]
    ("5201", "الرواتب والأجور", "Salaries & wages", T.EXPENSE, S.OPERATING, CF.OPERATING, "52", True, F.MONTHLY, ""),
    ("5202", "التأمينات الاجتماعية (حصة الشركة)", "GOSI - employer share", T.EXPENSE, S.OPERATING,
     CF.OPERATING, "52", True, F.MONTHLY, ""),
    ("5203", "الإيجار", "Rent", T.EXPENSE, S.OPERATING, CF.OPERATING, "52", True, F.MONTHLY,
     "الإيجارات قصيرة الأجل أو منخفضة القيمة فقط؛ غيرها يُعالج وفق IFRS 16."),
    ("5204", "الكهرباء والماء", "Utilities", T.EXPENSE, S.OPERATING, CF.OPERATING, "52", True, F.MONTHLY, ""),
    ("5205", "الاتصالات والإنترنت", "Telecom & internet", T.EXPENSE, S.OPERATING, CF.OPERATING, "52", True,
     F.MONTHLY, ""),
    ("5206", "الرسوم الحكومية والاشتراكات", "Government fees & subscriptions", T.EXPENSE, S.OPERATING,
     CF.OPERATING, "52", True, F.MONTHLY, ""),
    ("5207", "الأتعاب المهنية", "Professional fees", T.EXPENSE, S.OPERATING, CF.OPERATING, "52", True,
     F.MONTHLY, ""),
    ("5208", "مصروف مكافأة نهاية الخدمة", "End-of-service expense", T.EXPENSE, S.OPERATING, CF.OPERATING,
     "52", True, F.MONTHLY, ""),
    ("5209", "الإهلاك والإطفاء", "Depreciation & amortisation", T.EXPENSE, S.OPERATING, CF.OPERATING,
     "52", True, F.MONTHLY, "مصروف غير نقدي؛ يُضاف في التدفقات التشغيلية بالطريقة غير المباشرة."),
    ("5210", "اشتراكات البرامج والمواقع والدومين", "Software, website & domain subscriptions", T.EXPENSE,
     S.OPERATING, CF.OPERATING, "52", True, F.MONTHLY,
     "الاشتراكات من مزودين خارج المملكة تخضع للاحتساب العكسي لضريبة القيمة المضافة."),
    ("5230", "عينات وتطوير المنتجات", "Product samples & development", T.EXPENSE, S.OPERATING, CF.OPERATING,
     "52", True, "", "تُصرف مباشرة؛ لا تُرسمل تكاليف البحث (IAS 38.54)."),
    ("5231", "تصاميم المنتجات", "Product design", T.EXPENSE, S.OPERATING, CF.OPERATING, "52", True, "",
     "[افتراض] مصروف لا أصل، ما لم تتحقق شروط رسملة التطوير في IAS 38.57."),
    ("5232", "بناء الهوية التجارية (البراند)", "Brand identity", T.EXPENSE, S.OPERATING, CF.OPERATING, "52", True,
     "", "العلامات التجارية المولّدة داخلياً لا تُرسمل (IAS 38.63)؛ تُحسب ضمن موازنة التسويق."),
    # صرف يومي نثري ومتغير
    ("5220", "النقل والمواصلات", "Transport", T.EXPENSE, S.OPERATING, CF.OPERATING, "52", True, F.DAILY, ""),
    ("5221", "الضيافة والنثريات", "Hospitality & sundries", T.EXPENSE, S.OPERATING, CF.OPERATING, "52", True,
     F.DAILY, ""),
    ("5222", "القرطاسية والمطبوعات", "Stationery & printing", T.EXPENSE, S.OPERATING, CF.OPERATING, "52",
     True, F.DAILY, ""),
    ("5223", "الصيانة والإصلاحات", "Repairs & maintenance", T.EXPENSE, S.OPERATING, CF.OPERATING, "52",
     True, F.DAILY, ""),
    ("5224", "الوقود", "Fuel", T.EXPENSE, S.OPERATING, CF.OPERATING, "52", True, F.DAILY, ""),
    ("5225", "التسويق والإعلان", "Marketing & advertising", T.EXPENSE, S.OPERATING, CF.OPERATING, "52",
     True, F.DAILY, ""),
    ("5226", "الرسوم البنكية", "Bank charges", T.EXPENSE, S.OPERATING, CF.OPERATING, "52", True, F.DAILY, ""),
    ("5227", "مصروف خسائر الائتمان المتوقعة", "Expected credit losses", T.EXPENSE, S.OPERATING, CF.OPERATING,
     "52", True, "", ""),
    ("5299", "مصروفات أخرى", "Other expenses", T.EXPENSE, S.OPERATING, CF.OPERATING, "52", True, F.DAILY, ""),
    ("5300", "تكاليف التمويل", "Finance costs", T.EXPENSE, S.FINANCE, CF.FINANCING, "5", True, "",
     "[افتراض] تصنيف الفوائد المدفوعة تمويلياً (خيار مسموح في IAS 7)."),
    ("5900", "مصروف الزكاة", "Zakat expense", T.EXPENSE, S.ZAKAT, CF.OPERATING, "5", True, "",
     "[افتراض] الشركة مملوكة لسعوديين فتخضع للزكاة لا لضريبة الدخل."),
]
