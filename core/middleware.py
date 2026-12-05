from django.conf import settings
from django.core.exceptions import PermissionDenied


def is_accountant(user):
    """المحاسب: عضو مجموعة المحاسبين، أو مدير النظام."""
    if not user.is_authenticated or not user.is_active:
        return False
    if user.is_superuser:
        return True
    return user.groups.filter(name=settings.ACCOUNTANT_GROUP).exists()


class AccountantRequiredMiddleware:
    """يمنع أي مستخدم مسجّل ليس محاسباً من دخول صفحات النظام.

    صفحات الدخول والخروج ولوحة الإدارة مستثناة؛ لوحة الإدارة لها صلاحياتها الخاصة.
    """

    EXEMPT_PREFIXES = ("/admin/", "/accounts/", "/static/")

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        return self.get_response(request)

    def process_view(self, request, view_func, view_args, view_kwargs):
        if request.path.startswith(self.EXEMPT_PREFIXES):
            return None
        if not request.user.is_authenticated:
            return None  # LoginRequiredMiddleware يتولى التحويل لصفحة الدخول
        if not is_accountant(request.user):
            raise PermissionDenied("هذه الصفحة مخصصة للمحاسب فقط")
        return None
