from django.contrib import admin, messages
from django.core.exceptions import ValidationError

from . import services
from .models import Account, FiscalPeriod, JournalEntry, JournalLine, PlannedAmount


@admin.register(Account)
class AccountAdmin(admin.ModelAdmin):
    list_display = ("code", "name_ar", "type", "subtype", "cash_flow", "expense_frequency",
                    "is_postable", "is_active")
    list_filter = ("type", "subtype", "expense_frequency", "is_postable", "is_active")
    search_fields = ("code", "name_ar", "name_en")


class JournalLineInline(admin.TabularInline):
    model = JournalLine
    extra = 2
    fields = ("account", "debit", "credit", "description", "vat_category")
    autocomplete_fields = ("account",)

    def has_change_permission(self, request, obj=None):
        return not (obj and obj.is_posted)

    has_add_permission = has_change_permission
    has_delete_permission = has_change_permission


@admin.register(JournalEntry)
class JournalEntryAdmin(admin.ModelAdmin):
    list_display = ("number", "date", "description", "reference", "status", "reversal_of")
    list_filter = ("status", "date", "is_closing")
    search_fields = ("number", "description", "reference")
    inlines = [JournalLineInline]
    readonly_fields = ("number", "status", "created_by", "posted_by", "posted_at", "reversal_of",
                       "is_closing")
    actions = ["post_selected", "reverse_selected"]

    def has_delete_permission(self, request, obj=None):
        return not (obj and obj.is_posted)

    def get_readonly_fields(self, request, obj=None):
        if obj and obj.is_posted:
            return [f.name for f in self.model._meta.fields]
        return self.readonly_fields

    def save_model(self, request, obj, form, change):
        if not change:
            obj.created_by = request.user
        super().save_model(request, obj, form, change)

    @admin.action(description="ترحيل القيود المحددة")
    def post_selected(self, request, queryset):
        for entry in queryset.filter(status=JournalEntry.Status.DRAFT):
            try:
                services.post_entry(entry, user=request.user)
            except ValidationError as e:
                self.message_user(request, f"{entry}: {'; '.join(e.messages)}", messages.ERROR)

    @admin.action(description="عكس القيود المحددة")
    def reverse_selected(self, request, queryset):
        for entry in queryset.filter(status=JournalEntry.Status.POSTED):
            try:
                services.reverse_entry(entry, user=request.user)
            except ValidationError as e:
                self.message_user(request, f"{entry}: {'; '.join(e.messages)}", messages.ERROR)


@admin.register(FiscalPeriod)
class FiscalPeriodAdmin(admin.ModelAdmin):
    list_display = ("year", "month", "is_closed", "closed_at")


@admin.register(PlannedAmount)
class PlannedAmountAdmin(admin.ModelAdmin):
    list_display = ("kind", "account", "year", "month", "amount", "note")
    list_filter = ("kind", "year", "month")
    autocomplete_fields = ("account",)
