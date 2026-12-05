"""تجهيز النظام للتشغيل على جهاز واحد: قاعدة البيانات، دليل الحسابات، وحساب المحاسب الأول.

آمن للتكرار: يُشغَّل في كل مرة يُفتح فيها النظام من start.bat ولا يكرر ما سبق.
"""
import getpass

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "تجهيز النظام محلياً (ترحيل قاعدة البيانات، دليل الحسابات، حساب المحاسب الأول)"

    def handle(self, *args, **opts):
        call_command("migrate", verbosity=0, interactive=False)
        call_command("load_chart", stdout=self.stdout)
        User = get_user_model()
        if User.objects.filter(groups__name=settings.ACCOUNTANT_GROUP).exists() or \
                User.objects.filter(is_superuser=True).exists():
            return
        self.stdout.write("\nأول تشغيل: أنشئ حساب الموظف المحاسب الذي سيدخل به للنظام.")
        self.stdout.write("First run: create the accountant login.\n")
        while True:
            username = input("اسم المستخدم (username, English letters): ").strip()
            if not username:
                continue
            password = getpass.getpass("كلمة المرور (password, 10+ characters): ")
            again = getpass.getpass("أعد كلمة المرور (repeat password): ")
            if password != again:
                self.stdout.write(self.style.ERROR("كلمتا المرور غير متطابقتين، حاول مرة أخرى."))
                continue
            try:
                call_command("create_accountant", username, password=password, stdout=self.stdout)
            except Exception as exc:  # كلمة مرور ضعيفة مثلاً
                self.stdout.write(self.style.ERROR(str(exc)))
                continue
            break
