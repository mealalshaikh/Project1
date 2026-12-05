# النظام المالي والمحاسبي لشركة لوكارين

تطبيق ويب بواجهة عربية (من اليمين لليسار) لإدارة رأس المال، المبالغ المدخرة والمخطط لها، المصروفات اليومية والشهرية، والقوائم المالية الأساسية الأربع، وفق تصنيفات SOCPA/IFRS ومتطلبات هيئة الزكاة والضريبة والجمارك. يستخدمه موظف محاسبة مختص.

## التقنيات
- Python 3.12+ و Django 5.2
- PostgreSQL 16
- واجهة HTML/CSS ذاتية بلا مكتبات خارجية

## هيكل المستودع
| المجلد | المحتوى |
|---|---|
| `config/` | الإعدادات والروابط الرئيسية |
| `core/` | تسجيل الدخول، صلاحية المحاسب، القالب الأساسي، لوحة المعلومات |
| `ledger/` | النواة المحاسبية: دليل الحسابات والقيود المزدوجة (يُضاف تلقائياً عند وجوده) |
| `reports/` | القوائم المالية الأربع وإقرار ضريبة القيمة المضافة (يُضاف تلقائياً عند وجوده) |
| `templates/` | `base.html` وصفحات الدخول؛ قوالب الوحدات تمتد من `base.html` بكتلة `content` |
| `static/css/app.css` | التنسيق |

## التشغيل محلياً
```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
docker compose up -d            # أو استخدم PostgreSQL مثبتاً لديك
cp .env.example .env && set -a && source .env && set +a
python manage.py migrate
python manage.py create_accountant mohasib --full-name "اسم الموظف"   # يطلب كلمة المرور
python manage.py runserver
```
ثم افتح http://127.0.0.1:8000 وسجّل الدخول.

لإدارة المستخدمين من لوحة الإدارة `/admin/`: `python manage.py createsuperuser`.

## الصلاحيات
- كل الصفحات تتطلب تسجيل الدخول.
- لا يدخل النظام إلا أعضاء مجموعة «محاسب» أو مدير النظام؛ أي مستخدم آخر يرى صفحة «غير مصرّح».
- الأمر `create_accountant` ينشئ الموظف، ويضيفه للمجموعة، ويمنح المجموعة صلاحيات وحدتي `ledger` و`reports`. أعد تشغيله بعد إضافة وحدة جديدة لتحديث الصلاحيات.
- الجلسة تنتهي بعد 8 ساعات أو عند إغلاق المتصفح، وكلمة المرور 10 أحرف على الأقل.

## الاختبارات
```bash
python manage.py test core
```

## الإنتاج
عيّن `DJANGO_DEBUG=0` و`DJANGO_SECRET_KEY` و`DJANGO_ALLOWED_HOSTS`، ثم:
```bash
python manage.py collectstatic --noinput
gunicorn config.wsgi
```
