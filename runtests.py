#!/usr/bin/env python
"""تشغيل اختبارات تطبيق ledger بشكل مستقل: python runtests.py"""
import os
import sys

import django
from django.conf import settings
from django.test.utils import get_runner

if __name__ == "__main__":
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "ledger.tests.settings")
    django.setup()
    runner = get_runner(settings)()
    sys.exit(bool(runner.run_tests(sys.argv[1:] or ["ledger"])))
