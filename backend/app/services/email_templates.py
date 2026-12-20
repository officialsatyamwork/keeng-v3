"""Reusable Keeng transactional email layout — table-based, client-safe HTML."""

from __future__ import annotations

from datetime import UTC, datetime
from email.utils import parseaddr
from html import escape

from app.core.config import get_settings

BRAND = "Keeng"
TAGLINE = "Salon Management Platform"


def sender_contact_email() -> str:
    """Address that actually sends Keeng notification mail."""
    settings = get_settings()
    _, addr = parseaddr(settings.smtp_from or "")
    if addr:
        return addr
    if settings.smtp_user and "@" in settings.smtp_user:
        return settings.smtp_user
    return "notifications@mail.keeng.app"


def _e(value: object) -> str:
    return escape("" if value is None else str(value), quote=True)


def format_email_date(value: datetime | None) -> str:
    if value is None:
        return "—"
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return f"{value.day} {value.strftime('%b %Y')}"


def logo_src(*, website_url: str, hosted_url: str | None = None) -> str:
    if hosted_url:
        return hosted_url
    return f"{website_url.rstrip('/')}/keeng-logo.png"


def _logo_is_public(url: str) -> bool:
    value = (url or "").strip().lower()
    if not value.startswith(("http://", "https://")):
        return False
    return "localhost" not in value and "127.0.0.1" not in value


def brand_mark_html(*, home: str, logo_url: str) -> str:
    """Show the official logo only when Gmail can fetch it. Never attach the file."""
    if _logo_is_public(logo_url):
        return (
            f'<a href="{home}" target="_blank" style="text-decoration:none;">'
            f'<img src="{_e(logo_url)}" width="118" height="auto" alt="{BRAND}" '
            f'style="display:block;width:118px;max-width:118px;height:auto;border:0;"/>'
            f"</a>"
        )
    return (
        f'<a href="{home}" target="_blank" style="text-decoration:none;font-family:Arial,Helvetica,sans-serif;'
        f'font-size:28px;line-height:32px;font-weight:800;letter-spacing:-0.03em;color:#0A0A0A;">keeng</a>'
    )


def cta_button(url: str, label: str) -> str:
    href = _e(url)
    text = _e(label)
    return f"""
<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:4px 0 0;">
  <tr>
    <td align="center" bgcolor="#0A0A0A" style="border-radius:10px;background:#0A0A0A;">
      <!--[if mso]>
      <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="{href}" style="height:44px;v-text-anchor:middle;width:220px;" arcsize="18%" stroke="f" fillcolor="#0A0A0A">
        <w:anchorlock/>
        <center style="color:#FFFFFF;font-family:Arial,sans-serif;font-size:14px;font-weight:700;">{text}</center>
      </v:roundrect>
      <![endif]-->
      <!--[if !mso]><!-->
      <a href="{href}" target="_blank" style="display:inline-block;padding:12px 22px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:18px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:10px;background:#0A0A0A;">
        {text}
      </a>
      <!--<![endif]-->
    </td>
  </tr>
</table>
""".strip()


def detail_table(rows: list[tuple[str, str]]) -> str:
    cells = []
    for index, (label, value) in enumerate(rows):
        border = "border-top:1px solid #E8EEF6;" if index else ""
        cells.append(
            f"""
            <tr>
              <td style="padding:9px 0;{border}font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:16px;color:#6B7280;width:42%;">{_e(label)}</td>
              <td align="right" style="padding:9px 0;{border}font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:18px;font-weight:700;color:#0A0A0A;">{_e(value)}</td>
            </tr>
            """
        )
    return f"""
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 18px;background:#F7F9FC;border:1px solid #E4EAF3;border-radius:12px;">
  <tr>
    <td style="padding:6px 16px;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
        {''.join(cells)}
      </table>
    </td>
  </tr>
</table>
""".strip()


def paragraph(text: str, *, muted: bool = True) -> str:
    color = "#4B5563" if muted else "#111827"
    return (
        f'<p style="margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;'
        f'line-height:23px;color:{color};">{_e(text)}</p>'
    )


def wrap_premium_html(
    *,
    preheader: str,
    title: str,
    body_html: str,
    website_url: str,
    logo_url: str,
    preferences_url: str = "",
    eyebrow: str = "Subscription update",
    eyebrow_color: str = "#2563EB",
    support_email: str | None = None,
    disclaimer: str | None = None,
    show_preferences: bool = True,
) -> str:
    year = datetime.now(UTC).year
    home = _e(website_url)
    prefs = _e(preferences_url)
    heading = _e(title)
    pre = _e(preheader)
    kicker = _e(eyebrow)
    kicker_color = _e(eyebrow_color)
    support = _e(support_email) if support_email else ""
    note = _e(disclaimer) if disclaimer else ""
    support_html = (
        f'<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#6B7280;">'
        f'Support: <a href="mailto:{support}" style="color:#1D4ED8;text-decoration:none;">{support}</a></p>'
        if support
        else ""
    )
    prefs_html = (
        f'<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#6B7280;">'
        f'<a href="{prefs}" style="color:#1D4ED8;text-decoration:none;">Manage notification preferences</a></p>'
        if show_preferences and preferences_url
        else ""
    )
    disclaimer_html = (
        f'<p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#6B7280;">{note}</p>'
        if note
        else ""
    )
    return f"""<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <meta http-equiv="X-UA-Compatible" content="IE=edge"/>
  <meta name="color-scheme" content="light"/>
  <meta name="supported-color-schemes" content="light"/>
  <title>{heading}</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
  <style>
    html, body {{ margin:0 !important; padding:0 !important; width:100% !important; }}
    * {{ -ms-text-size-adjust:100%; -webkit-text-size-adjust:100%; }}
    table, td {{ mso-table-lspace:0pt; mso-table-rspace:0pt; border-collapse:collapse; }}
    img {{ border:0; outline:none; text-decoration:none; -ms-interpolation-mode:bicubic; }}
    a {{ color:#1D4ED8; }}
    @media only screen and (max-width:620px) {{
      .email-shell {{ padding:16px 10px !important; }}
      .email-card {{ width:100% !important; }}
      .email-pad {{ padding:22px 18px !important; }}
      .email-title {{ font-size:20px !important; line-height:26px !important; }}
    }}
  </style>
</head>
<body style="margin:0;padding:0;background:#F3F4F6;color:#0A0A0A;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">
    {pre}
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#F3F4F6;">
    <tr>
      <td class="email-shell" align="center" style="padding:28px 16px;">
        <!--[if mso]>
        <table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0"><tr><td>
        <![endif]-->
        <table role="presentation" class="email-card" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#FFFFFF;border:1px solid #E5E7EB;border-radius:16px;box-shadow:0 10px 30px rgba(15,23,42,0.06);">
          <tr>
            <td class="email-pad" align="left" style="padding:24px 28px 16px;border-bottom:1px solid #EEF2F7;">
              {brand_mark_html(home=home, logo_url=logo_url)}
            </td>
          </tr>
          <tr>
            <td class="email-pad" style="padding:24px 28px 8px;">
              <p style="margin:0 0 10px;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:14px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:{kicker_color};">
                {kicker}
              </p>
              <h1 class="email-title" style="margin:0 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:22px;line-height:28px;font-weight:700;letter-spacing:-0.02em;color:#0A0A0A;">
                {heading}
              </h1>
              {body_html}
            </td>
          </tr>
          <tr>
            <td class="email-pad" style="padding:8px 28px 24px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-top:1px solid #EEF2F7;">
                <tr>
                  <td style="padding-top:16px;">
                    <p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:18px;font-weight:700;color:#0A0A0A;">{BRAND}</p>
                    <p style="margin:0 0 10px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#6B7280;">{TAGLINE}</p>
                    {support_html}
                    {prefs_html}
                    {disclaimer_html}
                    <p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;color:#9CA3AF;">
                      © {year} {BRAND}. All rights reserved.
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
        <!--[if mso]>
        </td></tr></table>
        <![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>"""


def operations_expired_email(
    *,
    salon_name: str,
    trial_days: int,
    plan_label: str,
    expired_on: datetime | None,
    renew_url: str,
    website_url: str,
    preferences_url: str,
    logo_url: str | None = None,
) -> tuple[str, str, str]:
    """Return subject, plain text, and HTML for an Operations expiry notice."""
    name = (salon_name or "there").strip() or "there"
    days = max(int(trial_days or 14), 1)
    subject = "Your Operations Access Has Expired"
    expired_label = format_email_date(expired_on)
    contact = sender_contact_email()
    text = (
        f"Hello {name},\n\n"
        f"Your {days}-day free trial or subscription has expired.\n\n"
        "Your Operations features are currently locked. Don't worry — your Catalogue remains completely free and accessible.\n\n"
        "Renew your subscription to restore access to all Operations features and continue managing your salon without interruption.\n\n"
        f"Salon: {name}\n"
        f"Plan: {plan_label}\n"
        f"Expired on: {expired_label}\n"
        "Status: Operations locked\n\n"
        f"Renew Subscription: {renew_url}\n\n"
        f"Need help? Contact our support team at {contact}.\n\n"
        f"{BRAND}\n{TAGLINE}\n"
        f"Notification preferences: {preferences_url}\n"
    )
    body_html = (
        paragraph(f"Hello {name},", muted=False)
        + paragraph(f"Your {days}-day free trial or subscription has expired.")
        + paragraph(
            "Your Operations features are currently locked. Don't worry — your Catalogue remains completely free and accessible."
        )
        + paragraph(
            "Renew your subscription to restore access to all Operations features and continue managing your salon without interruption."
        )
        + detail_table(
            [
                ("Salon", name),
                ("Plan", plan_label),
                ("Expired on", expired_label),
                ("Status", "Operations locked"),
            ]
        )
        + f'<div style="margin:0 0 14px;">{cta_button(renew_url, "Renew Subscription")}</div>'
        + (
            '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#6B7280;">'
            f'Need help? Contact our support team at '
            f'<a href="mailto:{_e(contact)}" style="color:#1D4ED8;text-decoration:none;">{_e(contact)}</a>.'
            "</p>"
        )
    )
    html = wrap_premium_html(
        preheader=f"{name}: Operations is locked. Catalogue remains free. Renew to restore access.",
        title=subject,
        body_html=body_html,
        website_url=website_url,
        preferences_url=preferences_url,
        logo_url=logo_url or logo_src(website_url=website_url),
    )
    return subject, text, html


def reminder_subject(*, days_left: int, paid: bool) -> str:
    label = "subscription" if paid else "Operations trial"
    if days_left == 0:
        return f"Your {label} expires today"
    unit = "day" if days_left == 1 else "days"
    return f"Your {label} expires in {days_left} {unit}"


def operations_reminder_email(
    *,
    salon_name: str,
    days_left: int,
    trial_days: int,
    plan_label: str,
    expires_on: datetime | None,
    paid: bool,
    renew_url: str,
    website_url: str,
    preferences_url: str,
    logo_url: str | None = None,
) -> tuple[str, str, str]:
    """Return subject, plain text, and HTML for a pre-expiry Operations reminder."""
    name = (salon_name or "there").strip() or "there"
    days = max(int(days_left), 0)
    trial = max(int(trial_days or 14), 1)
    subject = reminder_subject(days_left=days, paid=paid)
    expires_label = format_email_date(expires_on)
    contact = sender_contact_email()
    if days == 0:
        timing = "Your subscription expires today." if paid else "Your Operations trial expires today."
        status = "Expires today"
        remaining = "Operations stays available until the end of today."
    else:
        unit = "day" if days == 1 else "days"
        timing = (
            f"Your subscription expires in {days} {unit}."
            if paid
            else f"Your {trial}-day free trial expires in {days} {unit}."
        )
        status = f"{days} {unit} remaining"
        remaining = f"Operations stays available for {days} more {unit}."
    text = (
        f"Hello {name},\n\n"
        f"{timing}\n\n"
        f"{remaining} Don't worry — your Catalogue remains completely free and accessible.\n\n"
        "Renew your subscription to keep access to all Operations features and continue managing your salon without interruption.\n\n"
        f"Salon: {name}\n"
        f"Plan: {plan_label}\n"
        f"Expires on: {expires_label}\n"
        f"Status: {status}\n\n"
        f"Renew Subscription: {renew_url}\n\n"
        f"Need help? Contact our support team at {contact}.\n\n"
        f"{BRAND}\n{TAGLINE}\n"
        f"Notification preferences: {preferences_url}\n"
    )
    body_html = (
        paragraph(f"Hello {name},", muted=False)
        + paragraph(timing)
        + paragraph(f"{remaining} Don't worry — your Catalogue remains completely free and accessible.")
        + paragraph(
            "Renew your subscription to keep access to all Operations features and continue managing your salon without interruption."
        )
        + detail_table(
            [
                ("Salon", name),
                ("Plan", plan_label),
                ("Expires on", expires_label),
                ("Status", status),
            ]
        )
        + f'<div style="margin:0 0 14px;">{cta_button(renew_url, "Renew Subscription")}</div>'
        + (
            '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#6B7280;">'
            f'Need help? Contact our support team at '
            f'<a href="mailto:{_e(contact)}" style="color:#1D4ED8;text-decoration:none;">{_e(contact)}</a>.'
            "</p>"
        )
    )
    html = wrap_premium_html(
        preheader=f"{name}: {timing} Catalogue remains free. Renew to keep Operations.",
        title=subject,
        body_html=body_html,
        website_url=website_url,
        preferences_url=preferences_url,
        logo_url=logo_url or logo_src(website_url=website_url),
    )
    return subject, text, html


def operations_upgraded_email(
    *,
    salon_name: str,
    amount: str,
    starts_on: datetime | None,
    expires_on: datetime | None,
    plan_url: str,
    website_url: str,
    preferences_url: str,
    logo_url: str | None = None,
    renewed: bool = False,
) -> tuple[str, str, str]:
    """Return subject, plain text, and HTML for a successful Pro upgrade or renewal."""
    name = (salon_name or "there").strip() or "there"
    paid = (amount or "—").strip() or "—"
    starts_label = format_email_date(starts_on)
    expires_label = format_email_date(expires_on)
    contact = sender_contact_email()
    if renewed:
        subject = "Your Pro Subscription Has Been Renewed"
        heading = subject
        intro = "Your Keeng Pro subscription has been renewed."
        thanks = "Operations, Inventory, and Business stay available for this salon."
        status = "Renewed"
        eyebrow = "Subscription renewed"
    else:
        subject = "Your Salon Is Now On Pro"
        heading = subject
        intro = "Your Keeng plan has been upgraded to Pro."
        thanks = "Operations, Inventory, and Business are now available. Catalogue remains free."
        status = "Active"
        eyebrow = "Plan upgraded"
    text = (
        f"Hello {name},\n\n"
        f"{intro}\n\n"
        f"{thanks}\n\n"
        f"Salon: {name}\n"
        "Plan: Pro\n"
        f"Amount: {paid}\n"
        f"Starts on: {starts_label}\n"
        f"Expires on: {expires_label}\n"
        f"Status: {status}\n\n"
        f"Open Plan: {plan_url}\n\n"
        f"Need help? Contact our support team at {contact}.\n\n"
        f"{BRAND}\n{TAGLINE}\n"
        f"Notification preferences: {preferences_url}\n"
    )
    body_html = (
        success_mark_html()
        + status_pill_html(status)
        + paragraph(f"Hello {name},", muted=False)
        + paragraph(intro)
        + paragraph(thanks)
        + detail_table(
            [
                ("Salon", name),
                ("Plan", "Pro"),
                ("Amount", paid),
                ("Starts on", starts_label),
                ("Expires on", expires_label),
                ("Status", status),
            ]
        )
        + f'<div style="margin:0 0 14px;">{cta_button(plan_url, "Open Plan")}</div>'
        + (
            '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#6B7280;">'
            f'Need help? Contact our support team at '
            f'<a href="mailto:{_e(contact)}" style="color:#1D4ED8;text-decoration:none;">{_e(contact)}</a>.'
            "</p>"
        )
    )
    html = wrap_premium_html(
        preheader=f"{name}: {intro} {thanks}",
        title=heading,
        body_html=body_html,
        website_url=website_url,
        preferences_url=preferences_url,
        logo_url=logo_url or logo_src(website_url=website_url),
        eyebrow=eyebrow,
        eyebrow_color="#059669",
        support_email=contact,
    )
    return subject, text, html


_NOTICE_TONES = {
    "success": {"bg": "#ECFDF3", "fg": "#047857", "mark": "#059669", "icon": "&#10003;"},
    "info": {"bg": "#EFF6FF", "fg": "#1D4ED8", "mark": "#2563EB", "icon": "&#10003;"},
    "warning": {"bg": "#FFFBEB", "fg": "#B45309", "mark": "#D97706", "icon": "!"},
    "danger": {"bg": "#FEF2F2", "fg": "#B91C1C", "mark": "#DC2626", "icon": "!"},
}


def success_mark_html(*, tone: str = "success") -> str:
    """Email-safe status mark. Uses text, not an attached image."""
    colors = _NOTICE_TONES.get(tone, _NOTICE_TONES["success"])
    return f"""
<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 16px;">
  <tr>
    <td align="center" valign="middle" width="44" height="44" bgcolor="{colors['bg']}" style="width:44px;height:44px;border-radius:22px;background:{colors['bg']};font-family:Arial,Helvetica,sans-serif;font-size:22px;line-height:44px;color:{colors['mark']};font-weight:700;">
      {colors['icon']}
    </td>
  </tr>
</table>
""".strip()


def status_pill_html(label: str = "Completed", *, tone: str = "success") -> str:
    colors = _NOTICE_TONES.get(tone, _NOTICE_TONES["success"])
    return (
        '<p style="margin:0 0 16px;">'
        f'<span style="display:inline-block;padding:5px 10px;border-radius:999px;background:{colors["bg"]};'
        f'font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:16px;font-weight:700;color:{colors["fg"]};">'
        f"{_e(label)}</span></p>"
    )


def _notice_footer_html(
    *,
    heading: str,
    preheader: str,
    body_html: str,
    website_url: str,
    logo_url: str | None,
    eyebrow: str,
    eyebrow_color: str,
) -> str:
    contact = sender_contact_email()
    return wrap_premium_html(
        preheader=preheader,
        title=heading,
        body_html=body_html,
        website_url=website_url,
        logo_url=logo_url or logo_src(website_url=website_url),
        eyebrow=eyebrow,
        eyebrow_color=eyebrow_color,
        support_email=contact,
        disclaimer="You are receiving this because of activity on your Keeng account.",
        show_preferences=False,
    )


def visit_completed_email(
    *,
    customer_name: str,
    salon_name: str,
    service_name: str,
    appointment_date: str,
    appointment_time: str,
    stylist_name: str,
    website_url: str,
    details_url: str | None = None,
    logo_url: str | None = None,
    for_team: bool = False,
) -> tuple[str, str, str]:
    """Return subject, plain text, and HTML for a completed salon visit."""
    customer = (customer_name or "there").strip() or "there"
    salon = (salon_name or "your salon").strip() or "your salon"
    service = (service_name or "Service").strip() or "Service"
    date_label = (appointment_date or "—").strip() or "—"
    time_label = (appointment_time or "—").strip() or "—"
    stylist = (stylist_name or "Not assigned").strip() or "Not assigned"
    contact = sender_contact_email()
    subject = "Your Salon Visit Is Complete!" if not for_team else f"Visit completed: {service} at {salon}"
    heading = "Your Salon Visit Is Complete!" if not for_team else "Visit completed"
    greeting = f"Hello {customer}," if not for_team else "Hello,"
    intro = (
        f"Thank you for visiting {salon}. We hope you enjoyed your experience!"
        if not for_team
        else f"{customer} completed a visit at {salon}."
    )
    thanks = f"Thank you for choosing {salon}. We look forward to seeing you again."
    disclaimer = "You are receiving this because of activity on your Keeng account."
    text_lines = [
        heading,
        "",
        greeting,
        "",
        intro,
        "",
        f"Customer: {customer}",
        f"Service: {service}",
        f"Salon: {salon}",
        f"Date: {date_label}",
        f"Time: {time_label}",
        f"Stylist: {stylist}",
        "Status: Completed",
        "",
        thanks,
    ]
    if details_url:
        text_lines.extend(["", f"View Appointment Details: {details_url}"])
    text_lines.extend(["", f"Support: {contact}", disclaimer, "", BRAND, TAGLINE])
    text = "\n".join(text_lines) + "\n"
    button = (
        f'<div style="margin:0 0 14px;">{cta_button(details_url, "View Appointment Details")}</div>'
        if details_url
        else ""
    )
    body_html = (
        success_mark_html()
        + status_pill_html("Completed")
        + paragraph(greeting, muted=False)
        + paragraph(intro)
        + detail_table(
            [
                ("Customer", customer),
                ("Service", service),
                ("Salon", salon),
                ("Date", date_label),
                ("Time", time_label),
                ("Stylist", stylist),
                ("Status", "Completed"),
            ]
        )
        + button
        + paragraph(thanks)
    )
    html = _notice_footer_html(
        heading=heading,
        preheader=f"{customer}: your visit at {salon} is complete.",
        body_html=body_html,
        website_url=website_url,
        logo_url=logo_url,
        eyebrow="Visit complete",
        eyebrow_color="#059669",
    )
    return subject, text, html


_APPOINTMENT_NOTICES = {
    "booked": {
        "subject": "Your appointment is confirmed",
        "heading": "Your Appointment Is Confirmed!",
        "eyebrow": "Booking confirmed",
        "status": "Confirmed",
        "tone": "success",
        "intro": "Your appointment at {salon} is confirmed. We look forward to seeing you.",
        "team_intro": "{customer} booked {service} at {salon}.",
        "thanks": "Thank you for choosing {salon}. We look forward to seeing you.",
    },
    "confirmed": {
        "subject": "Your appointment is confirmed",
        "heading": "Your Appointment Is Confirmed!",
        "eyebrow": "Booking confirmed",
        "status": "Confirmed",
        "tone": "success",
        "intro": "Your appointment at {salon} is confirmed. We look forward to seeing you.",
        "team_intro": "{customer} has a confirmed booking at {salon}.",
        "thanks": "Thank you for choosing {salon}. We look forward to seeing you.",
    },
    "cancelled": {
        "subject": "Your appointment was cancelled",
        "heading": "Your Appointment Was Cancelled",
        "eyebrow": "Booking cancelled",
        "status": "Cancelled",
        "tone": "danger",
        "intro": "Your appointment at {salon} has been cancelled.",
        "team_intro": "{customer}'s appointment at {salon} was cancelled.",
        "thanks": "If you would like to book again, contact {salon} or open your Keeng account.",
    },
    "rescheduled": {
        "subject": "Your appointment was moved",
        "heading": "Your Appointment Was Moved",
        "eyebrow": "Booking moved",
        "status": "Rescheduled",
        "tone": "info",
        "intro": "Your appointment at {salon} has a new date or time.",
        "team_intro": "{customer}'s appointment at {salon} was moved.",
        "thanks": "Thank you for choosing {salon}. We look forward to seeing you.",
    },
    "reassigned": {
        "subject": "Your stylist was changed",
        "heading": "Your Stylist Was Changed",
        "eyebrow": "Stylist changed",
        "status": "Updated",
        "tone": "info",
        "intro": "The stylist for your appointment at {salon} has been updated.",
        "team_intro": "The stylist for {customer}'s appointment at {salon} was changed.",
        "thanks": "Thank you for choosing {salon}. We look forward to seeing you.",
    },
    "no_show": {
        "subject": "You were marked as a no-show",
        "heading": "You Were Marked As A No-Show",
        "eyebrow": "No-show",
        "status": "No-show",
        "tone": "warning",
        "intro": "Your appointment at {salon} was marked as a no-show.",
        "team_intro": "{customer} was marked as a no-show at {salon}.",
        "thanks": "If this was a mistake, contact {salon} and we will help.",
    },
}


def appointment_notice_email(
    *,
    event: str,
    customer_name: str,
    salon_name: str,
    service_name: str,
    appointment_date: str,
    appointment_time: str,
    stylist_name: str,
    website_url: str,
    details_url: str | None = None,
    logo_url: str | None = None,
    for_team: bool = False,
) -> tuple[str, str, str]:
    """Premium customer/team email for booking and visit updates."""
    if event == "billed":
        return visit_completed_email(
            customer_name=customer_name,
            salon_name=salon_name,
            service_name=service_name,
            appointment_date=appointment_date,
            appointment_time=appointment_time,
            stylist_name=stylist_name,
            website_url=website_url,
            details_url=details_url,
            logo_url=logo_url,
            for_team=for_team,
        )
    copy = _APPOINTMENT_NOTICES[event]
    customer = (customer_name or "there").strip() or "there"
    salon = (salon_name or "your salon").strip() or "your salon"
    service = (service_name or "Service").strip() or "Service"
    date_label = (appointment_date or "—").strip() or "—"
    time_label = (appointment_time or "—").strip() or "—"
    stylist = (stylist_name or "Not assigned").strip() or "Not assigned"
    contact = sender_contact_email()
    subject = copy["subject"] if not for_team else f"{copy['eyebrow']}: {service} at {salon}"
    heading = copy["heading"] if not for_team else copy["eyebrow"].capitalize()
    greeting = f"Hello {customer}," if not for_team else "Hello,"
    intro = (copy["team_intro"] if for_team else copy["intro"]).format(
        customer=customer, salon=salon, service=service
    )
    thanks = copy["thanks"].format(salon=salon)
    disclaimer = "You are receiving this because of activity on your Keeng account."
    rows = [
        ("Customer", customer),
        ("Service", service),
        ("Salon", salon),
        ("Date", date_label),
        ("Time", time_label),
        ("Stylist", stylist),
        ("Status", copy["status"]),
    ]
    text_lines = [heading, "", greeting, "", intro, ""]
    text_lines.extend(f"{label}: {value}" for label, value in rows)
    text_lines.extend(["", thanks])
    if details_url:
        text_lines.extend(["", f"View Appointment Details: {details_url}"])
    text_lines.extend(["", f"Support: {contact}", disclaimer, "", BRAND, TAGLINE])
    button = (
        f'<div style="margin:0 0 14px;">{cta_button(details_url, "View Appointment Details")}</div>'
        if details_url
        else ""
    )
    body_html = (
        success_mark_html(tone=copy["tone"])
        + status_pill_html(copy["status"], tone=copy["tone"])
        + paragraph(greeting, muted=False)
        + paragraph(intro)
        + detail_table(rows)
        + button
        + paragraph(thanks)
    )
    html = _notice_footer_html(
        heading=heading,
        preheader=f"{customer}: {intro}",
        body_html=body_html,
        website_url=website_url,
        logo_url=logo_url,
        eyebrow=copy["eyebrow"],
        eyebrow_color=_NOTICE_TONES[copy["tone"]]["mark"],
    )
    return subject, "\n".join(text_lines) + "\n", html


def payment_received_email(
    *,
    customer_name: str,
    salon_name: str,
    amount: str,
    bill_number: str,
    website_url: str,
    details_url: str | None = None,
    logo_url: str | None = None,
    for_team: bool = False,
) -> tuple[str, str, str]:
    """Premium customer/team email for a received salon payment."""
    customer = (customer_name or "there").strip() or "there"
    salon = (salon_name or "your salon").strip() or "your salon"
    paid = (amount or "—").strip() or "—"
    bill = (bill_number or "—").strip() or "—"
    contact = sender_contact_email()
    subject = f"Payment received at {salon}" if not for_team else f"Payment received: {bill}"
    heading = "Payment Received" if not for_team else "Payment received"
    greeting = f"Hello {customer}," if not for_team else "Hello,"
    intro = (
        f"Payment of {paid} was received at {salon}."
        if not for_team
        else f"Payment of {paid} from {customer} was received at {salon}."
    )
    thanks = f"Thank you for choosing {salon}."
    disclaimer = "You are receiving this because of activity on your Keeng account."
    rows = [
        ("Customer", customer),
        ("Salon", salon),
        ("Bill", bill),
        ("Amount", paid),
        ("Status", "Paid"),
    ]
    text_lines = [heading, "", greeting, "", intro, ""]
    text_lines.extend(f"{label}: {value}" for label, value in rows)
    text_lines.extend(["", thanks])
    if details_url:
        text_lines.extend(["", f"View Appointment Details: {details_url}"])
    text_lines.extend(["", f"Support: {contact}", disclaimer, "", BRAND, TAGLINE])
    button = (
        f'<div style="margin:0 0 14px;">{cta_button(details_url, "View Appointment Details")}</div>'
        if details_url
        else ""
    )
    body_html = (
        success_mark_html()
        + status_pill_html("Paid")
        + paragraph(greeting, muted=False)
        + paragraph(intro)
        + detail_table(rows)
        + button
        + paragraph(thanks)
    )
    html = _notice_footer_html(
        heading=heading,
        preheader=intro,
        body_html=body_html,
        website_url=website_url,
        logo_url=logo_url,
        eyebrow="Payment received",
        eyebrow_color="#059669",
    )
    return subject, "\n".join(text_lines) + "\n", html
