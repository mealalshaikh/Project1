"""تجهيز النظام للتشغيل على جهاز واحد: قاعدة البيانات، دليل الحسابات، وحساب المحاسب الأول.

آمن للتكرار: يُشغَّل في كل مرة يُفتح فيها النظام من start.bat ولا يكرر ما سبق.
"""
import getpass
import os

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import BaseCommand
from django.utils import translation


class Command(BaseCommand):
    help = "تجهيز النظام محلياً (ترحيل قاعدة البيانات، دليل الحسابات، حساب المحاسب الأول)"

    def handle(self, *args, **opts):
        call_command("migrate", verbosity=0, interactive=False)
        from ledger.services import load_default_chart
        created = load_default_chart()
        if created:
            self.stdout.write(f"Chart of accounts: {created} new accounts added.")
        User = get_user_model()
        if User.objects.filter(groups__name=settings.ACCOUNTANT_GROUP).exists() or \
                User.objects.filter(is_superuser=True).exists():
            return
        # رسائل الطرفية بالإنجليزية: نافذة الأوامر في ويندوز تعرض العربية مقلوبة
        self.stdout.write("\nFirst run: create the accountant login.\n")
        while True:
            username = input("Username (English letters): ").strip()
            if not username:
                continue
            password = getpass.getpass("Password (10+ characters, hidden while typing): ")
            again = getpass.getpass("Repeat password: ")
            if password != again:
                self.stdout.write(self.style.ERROR("Passwords do not match. Try again."))
                continue
            try:
                with translation.override("en"):
                    call_command("create_accountant", username, password=password, stdout=open(os.devnull, "w"))
                self.stdout.write(self.style.SUCCESS(f"Accountant login created: {username}"))
            except Exception as exc:  # كلمة مرور ضعيفة مثلاً
                self.stdout.write(self.style.ERROR(str(exc)))
                continue
            break
