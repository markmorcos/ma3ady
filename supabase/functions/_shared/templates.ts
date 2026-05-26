import type { DispatchVars, Locale } from './dispatchers/types.ts';

type Strings = Record<Locale, Record<string, string>>;

const SUBJECTS: Strings = {
  en: {
    booked: 'Your booking is confirmed',
    confirmed: 'Your appointment is confirmed',
    cancelled: 'Your appointment was cancelled',
    rescheduled: 'Your appointment was rescheduled',
    reminder_24h: 'Reminder: appointment in 24 hours',
    reminder_1h: 'Reminder: appointment in 1 hour',
    admin_booked: 'New booking',
    admin_rescheduled: 'Booking rescheduled',
    admin_cancelled: 'Booking cancelled',
  },
  ar: {
    booked: 'تم تأكيد حجزك',
    confirmed: 'تم تأكيد موعدك',
    cancelled: 'تم إلغاء موعدك',
    rescheduled: 'تم تغيير موعدك',
    reminder_24h: 'تذكير: موعدك خلال ٢٤ ساعة',
    reminder_1h: 'تذكير: موعدك خلال ساعة',
    admin_booked: 'حجز جديد',
    admin_rescheduled: 'تم تغيير الحجز',
    admin_cancelled: 'تم إلغاء الحجز',
  },
};

// Parity guard: every event MUST have an entry in both locales. Throws at
// module load on mismatch so a missing translation surfaces in `deno check`
// / the first request, never silently as a fallback string in production.
(function assertLocaleParity(): void {
  const enKeys = Object.keys(SUBJECTS.en).sort();
  const arKeys = Object.keys(SUBJECTS.ar).sort();
  if (enKeys.join(',') !== arKeys.join(',')) {
    const missingInAr = enKeys.filter((k) => !arKeys.includes(k));
    const missingInEn = arKeys.filter((k) => !enKeys.includes(k));
    throw new Error(
      `templates.ts locale parity broken: missing in ar=[${missingInAr.join(',')}] missing in en=[${missingInEn.join(',')}]`,
    );
  }
})();

function bodyEn(event: string, v: DispatchVars): string {
  const customer = v.customer_name ?? 'A customer';
  switch (event) {
    case 'booked':
      return `Hi ${v.recipient_name},\n\nYour booking with ${v.tenant_name} is confirmed.\n\nService: ${v.service_name}\nWhen: ${v.starts_at_display}\nDuration: ${v.duration_minutes} minutes\n\n${v.manage_link ? `Manage your booking: ${v.manage_link}\n\n` : ''}Thank you for booking with us.`;
    case 'confirmed':
      return `Hi ${v.recipient_name},\n\nYour appointment at ${v.tenant_name} is now confirmed for ${v.starts_at_display}.\n\nSee you soon.`;
    case 'cancelled':
      return `Hi ${v.recipient_name},\n\nYour appointment at ${v.tenant_name} on ${v.starts_at_display} was cancelled.\n\nIf this wasn't you, please contact ${v.tenant_name}.`;
    case 'rescheduled':
      return `Hi ${v.recipient_name},\n\nYour appointment at ${v.tenant_name} has been rescheduled.\n\nNew time: ${v.starts_at_display}\n\n${v.manage_link ? `Manage your booking: ${v.manage_link}` : ''}`;
    case 'reminder_24h':
      return `Hi ${v.recipient_name},\n\nThis is a reminder that you have an appointment with ${v.tenant_name} tomorrow at ${v.starts_at_display}.\n\nSee you then.`;
    case 'reminder_1h':
      return `Hi ${v.recipient_name},\n\nQuick reminder — your appointment with ${v.tenant_name} starts in about an hour (${v.starts_at_display}).`;
    case 'admin_booked':
      return `${customer} booked ${v.service_name} for ${v.starts_at_display}.`;
    case 'admin_rescheduled':
      return `${customer} moved their ${v.service_name} appointment to ${v.starts_at_display}.`;
    case 'admin_cancelled':
      return `${customer} cancelled their ${v.service_name} on ${v.starts_at_display}.`;
    default:
      return `Update for your booking with ${v.tenant_name}.`;
  }
}

function bodyAr(event: string, v: DispatchVars): string {
  const customer = v.customer_name ?? 'أحد العملاء';
  switch (event) {
    case 'booked':
      return `أهلاً ${v.recipient_name}،\n\nتم تأكيد حجزك في ${v.tenant_name}.\n\nالخدمة: ${v.service_name}\nالموعد: ${v.starts_at_display}\nالمدة: ${v.duration_minutes} دقيقة\n\n${v.manage_link ? `إدارة الحجز: ${v.manage_link}\n\n` : ''}شكراً لاختيارك خدمتنا.`;
    case 'confirmed':
      return `أهلاً ${v.recipient_name}،\n\nتم تأكيد موعدك في ${v.tenant_name} يوم ${v.starts_at_display}.\n\nبانتظارك.`;
    case 'cancelled':
      return `أهلاً ${v.recipient_name}،\n\nتم إلغاء موعدك في ${v.tenant_name} (${v.starts_at_display}).\n\nإن لم يكن هذا أنت، يرجى التواصل مع ${v.tenant_name}.`;
    case 'rescheduled':
      return `أهلاً ${v.recipient_name}،\n\nتم تغيير موعدك في ${v.tenant_name}.\n\nالموعد الجديد: ${v.starts_at_display}\n\n${v.manage_link ? `إدارة الحجز: ${v.manage_link}` : ''}`;
    case 'reminder_24h':
      return `أهلاً ${v.recipient_name}،\n\nتذكير أن لديك موعداً غداً في ${v.tenant_name} الساعة ${v.starts_at_display}.`;
    case 'reminder_1h':
      return `أهلاً ${v.recipient_name}،\n\nتذكير سريع — موعدك في ${v.tenant_name} يبدأ خلال نحو ساعة (${v.starts_at_display}).`;
    case 'admin_booked':
      return `حجز ${v.service_name} من ${customer} في ${v.starts_at_display}.`;
    case 'admin_rescheduled':
      return `قام ${customer} بتغيير موعد ${v.service_name} إلى ${v.starts_at_display}.`;
    case 'admin_cancelled':
      return `قام ${customer} بإلغاء موعد ${v.service_name} في ${v.starts_at_display}.`;
    default:
      return `تحديث لحجزك في ${v.tenant_name}.`;
  }
}

function htmlWrap(body: string): string {
  // Minimal, deliverable-friendly HTML. No remote assets, no inline styles
  // that trigger spam filters. Plain text in a div for now.
  const escaped = body
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br>');
  return `<!doctype html><html><body><div style="font-family:system-ui,sans-serif;line-height:1.5">${escaped}</div></body></html>`;
}

export function emailContent(event: string, locale: Locale, vars: DispatchVars) {
  const text = locale === 'ar' ? bodyAr(event, vars) : bodyEn(event, vars);
  const subject = SUBJECTS[locale][event] ?? SUBJECTS[locale].booked;
  return { subject, text, html: htmlWrap(text) };
}

// Localized event keyword for the WhatsApp template's {{1}} slot. Keeps the
// rest of the system using the canonical English event ids (`booked`,
// `cancelled`, …) while the message body reads correctly per recipient.
const WHATSAPP_EVENT_KEYWORD: Record<Locale, Record<string, string>> = {
  en: {
    booked: 'booked',
    confirmed: 'confirmed',
    cancelled: 'cancelled',
    rescheduled: 'rescheduled',
    reminder_24h: 'a reminder',
    reminder_1h: 'a reminder',
  },
  ar: {
    booked: 'محجوز',
    confirmed: 'مؤكَّد',
    cancelled: 'ملغى',
    rescheduled: 'تم تغييره',
    reminder_24h: 'تذكير',
    reminder_1h: 'تذكير',
  },
};

export function whatsappParams(
  event: string,
  locale: Locale,
  vars: DispatchVars,
): string[] {
  // Template body (matches what's submitted to Meta for both en + ar):
  //   {{1}} localized event keyword
  //   {{2}} tenant_name
  //   {{3}} appointment_date_time
  const keyword = WHATSAPP_EVENT_KEYWORD[locale][event] ?? event;
  return [keyword, vars.tenant_name, vars.starts_at_display];
}

export function pushContent(event: string, locale: Locale, vars: DispatchVars) {
  return {
    title: SUBJECTS[locale][event] ?? SUBJECTS[locale].booked,
    body: locale === 'ar' ? bodyAr(event, vars).split('\n')[0]! : bodyEn(event, vars).split('\n')[0]!,
  };
}
