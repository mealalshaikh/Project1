import getpass

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError

# تطبيقات النظام المحاسبي التي يحصل المحاسب على كامل صلاحياتها
ACCOUNTING_APPS = ["ledger", "reports"]


class Command(BaseCommand):
    help = "إنشاء حساب الموظف المحاسب (أو تحديث كلمة مروره) وإضافته لمجموعة المحاسبين"

    def add_arguments(self, parser):
        parser.add_argument("username")
        parser.add_argument("--full-name", default="", help="الاسم الكامل")
        parser.add_argument("--email", default="")
        parser.add_argument("--password", help="يُطلب تفاعلياً إن لم يُعطَ")

    def handle(self, *args, **opts):
        User = get_user_model()
        password = opts["password"] or getpass.getpass("كلمة المرور: ")
        user = User.objects.filter(username=opts["username"]).first()
        created = user is None
        if created:
            user = User(username=opts["username"])
        try:
            validate_password(password, user)
        except ValidationError as exc:
            raise CommandError(" ".join(exc.messages))

        if opts["full_name"]:
            parts = opts["full_name"].split(" ", 1)
            user.first_name = parts[0]
            user.last_name = parts[1] if len(parts) > 1 else ""
        if opts["email"]:
            user.email = opts["email"]
        user.set_password(password)
        user.is_active = True
        user.save()

        group, _ = Group.objects.get_or_create(name=settings.ACCOUNTANT_GROUP)
        perms = Permission.objects.filter(content_type__app_label__in=ACCOUNTING_APPS)
        group.permissions.add(*perms)
        user.groups.add(group)

        verb = "أُنشئ" if created else "حُدِّث"
        self.stdout.write(self.style.SUCCESS(f"{verb} حساب المحاسب: {user.username}"))
