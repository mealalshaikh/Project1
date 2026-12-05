from django.conf import settings
from django.contrib.auth.models import Group, User
from django.core.management import call_command
from django.test import TestCase
from django.urls import reverse

from core.navigation import NAV_SECTIONS


class AccessTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("create_accountant", "mohasib", password="Lokarin-Test-2026", stdout=open("/dev/null", "w"))
        cls.outsider = User.objects.create_user("outsider", password="Outsider-Test-2026")

    def test_anonymous_redirected_to_login(self):
        resp = self.client.get(reverse("dashboard"))
        self.assertRedirects(resp, f"{reverse('login')}?next=/")

    def test_login_page_is_arabic_rtl(self):
        resp = self.client.get(reverse("login"))
        self.assertContains(resp, 'dir="rtl"')
        self.assertContains(resp, "كلمة المرور")

    def test_wrong_password_shows_arabic_error(self):
        resp = self.client.post(reverse("login"), {"username": "mohasib", "password": "wrong"})
        self.assertContains(resp, "اسم المستخدم أو كلمة المرور غير صحيحة")

    def test_accountant_logs_in_and_sees_dashboard(self):
        resp = self.client.post(
            reverse("login"), {"username": "mohasib", "password": "Lokarin-Test-2026"}, follow=True
        )
        self.assertContains(resp, "لوحة المعلومات")
        self.assertContains(resp, "قائمة المركز المالي")

    def test_accountant_in_group(self):
        user = User.objects.get(username="mohasib")
        self.assertTrue(user.groups.filter(name=settings.ACCOUNTANT_GROUP).exists())
        self.assertFalse(user.is_staff)

    def test_non_accountant_is_forbidden(self):
        self.client.force_login(self.outsider)
        resp = self.client.get(reverse("dashboard"))
        self.assertEqual(resp.status_code, 403)

    def test_every_placeholder_section_opens(self):
        self.client.login(username="mohasib", password="Lokarin-Test-2026")
        for section in NAV_SECTIONS:
            for item in section["items"]:
                if item["ready"]:
                    continue
                resp = self.client.get(reverse("placeholder", args=[item["slug"]]))
                self.assertEqual(resp.status_code, 200, item["slug"])

    def test_unknown_section_404(self):
        self.client.login(username="mohasib", password="Lokarin-Test-2026")
        self.assertEqual(self.client.get("/section/nope/").status_code, 404)

    def test_logout_requires_post(self):
        self.client.login(username="mohasib", password="Lokarin-Test-2026")
        resp = self.client.post(reverse("logout"))
        self.assertRedirects(resp, reverse("login"), fetch_redirect_response=False)
        self.assertRedirects(self.client.get("/"), "/accounts/login/?next=/")

    def test_weak_password_rejected(self):
        from django.core.management.base import CommandError

        with self.assertRaises(CommandError):
            call_command("create_accountant", "weak", password="123")
        self.assertFalse(User.objects.filter(username="weak").exists())
        self.assertTrue(Group.objects.filter(name=settings.ACCOUNTANT_GROUP).exists())
