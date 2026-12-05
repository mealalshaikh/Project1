from django.contrib.auth import views as auth_views
from django.urls import path

from . import accounting_views as acc
from . import views
from .forms import ArabicAuthenticationForm

urlpatterns = [
    path(
        "accounts/login/",
        auth_views.LoginView.as_view(
            authentication_form=ArabicAuthenticationForm,
            redirect_authenticated_user=True,
        ),
        name="login",
    ),
    path("accounts/logout/", auth_views.LogoutView.as_view(), name="logout"),
    path(
        "accounts/password/",
        auth_views.PasswordChangeView.as_view(success_url="/accounts/password/done/"),
        name="password_change",
    ),
    path(
        "accounts/password/done/",
        auth_views.PasswordChangeDoneView.as_view(),
        name="password_change_done",
    ),
    path("", acc.dashboard, name="dashboard"),
    path("journal/", acc.journal, name="journal"),
    path("journal/revenue/", acc.revenue, name="revenue"),
    path("journal/<int:pk>/reverse/", acc.reverse, name="reverse_entry"),
    path("expenses/", acc.expenses, name="expenses"),
    path("expenses/other/", acc.other_payment, name="other_payment"),
    path("capital/", acc.capital, name="capital"),
    path("savings/", acc.savings, name="savings"),
    path("budget/", acc.budget, name="budget"),
    path("chart/", acc.accounts, name="accounts"),
    path("chart/<str:code>/", acc.account_detail, name="account_detail"),
    path("reports/<slug:slug>/", acc.report, name="report"),
    path("section/<slug:slug>/", views.placeholder, name="placeholder"),
]
