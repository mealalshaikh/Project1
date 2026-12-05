from django.core.management.base import BaseCommand

from ledger.services import load_default_chart


class Command(BaseCommand):
    help = "تحميل دليل الحسابات الافتراضي لشركة لوكارين (آمن للتكرار)."

    def handle(self, *args, **options):
        created = load_default_chart()
        self.stdout.write(self.style.SUCCESS(f"تم تحميل دليل الحسابات ({created} حساب جديد)."))
