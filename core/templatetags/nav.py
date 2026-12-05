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
                url = reverse(item.get("url_name", item["slug"]))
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
