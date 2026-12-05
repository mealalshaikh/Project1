from django.contrib import messages
from django.http import Http404
from django.shortcuts import render

from .navigation import find_item


def dashboard(request):
    return render(request, "core/dashboard.html", {"active": "dashboard"})


def placeholder(request, slug):
    """صفحة مؤقتة لكل قسم لم يُبنَ بعد، تشرح ما سيحتويه."""
    item = find_item(slug)
    if item is None or item["ready"]:
        raise Http404
    return render(request, "core/placeholder.html", {"item": item, "active": slug})
