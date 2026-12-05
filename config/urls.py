from importlib.util import find_spec

from django.contrib import admin
from django.urls import include, path

admin.site.site_header = "إدارة نظام لوكارين المحاسبي"
admin.site.site_title = "لوكارين"
admin.site.index_title = "لوحة الإدارة"

urlpatterns = [
    path("admin/", admin.site.urls),
    path("", include("core.urls")),
]

# روابط الوحدات المحاسبية تُضاف عند وجودها
for _app in ("ledger", "reports"):
    if find_spec(_app) and find_spec(f"{_app}.urls"):
        urlpatterns.insert(-1, path(f"{_app}/", include(f"{_app}.urls")))
