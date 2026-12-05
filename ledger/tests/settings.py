"""إعدادات مستقلة لاختبار تطبيق ledger وحده (قبل دمجه في مشروع Django الرئيسي)."""
SECRET_KEY = "test-only"
USE_TZ = True
TIME_ZONE = "Asia/Riyadh"
LANGUAGE_CODE = "ar"
INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "ledger",
]
DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
