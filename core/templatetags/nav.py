from django import template
from django.urls import reverse

from core.navigation import NAV_SECTIONS

register = template.Library()


@register.simple_tag
def nav_sections():
    sections = []
    for section in NAV_SECTIONS:
        items = []
        for item in section["items"]:
            if item["slug"] == "dashboard":
                url = reverse("dashboard")
            elif item["ready"]:
                from core.accounting_views import REPORTS
                url = (reverse("report", args=[item["slug"]]) if item["slug"] in REPORTS
                       else reverse(item.get("url_name", item["slug"])))
            else:
                url = reverse("placeholder", args=[item["slug"]])
            items.append({**item, "url": url})
        sections.append({"title": section["title"], "items": items})
    return sections


@register.filter
def sar(value):
    """تنسيق المبلغ بالريال: 1,234.50"""
    try:
        return f"{float(value):,.2f}"
    except (TypeError, ValueError):
        return value


@register.filter
def amount(value):
    """تنسيق محاسبي: السالب بين قوسين، والصفر شرطة."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return value
    if v == 0:
        return "-"
    return f"({abs(v):,.2f})" if v < 0 else f"{v:,.2f}"
