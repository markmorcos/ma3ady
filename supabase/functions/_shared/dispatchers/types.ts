export type Locale = 'en' | 'ar';

export type DispatchVars = {
  recipient_name: string;
  tenant_name: string;
  service_name: string;
  starts_at_iso: string;
  starts_at_display: string;
  duration_minutes: number;
  manage_link?: string;
  ics?: string;
  // Set only when composing admin-side notifications. Carries the customer's
  // display name (`profiles.full_name` or `guest_contacts.name`) so the
  // admin push body reads "Lina booked Haircut for ..." rather than the
  // customer-greeting style used for customer-facing channels.
  customer_name?: string;
};

export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: { filename: string; content: string; contentType: string }[];
};

export type EmailDispatcher = {
  send(msg: EmailMessage): Promise<{ provider_id: string }>;
};

export type WhatsappMessage = {
  to: string;
  template: string;
  params: string[];
  locale: Locale;
};

export type WhatsappDispatcher = {
  send(msg: WhatsappMessage): Promise<{ provider_id: string }>;
};

export type PushMessage = {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
};

export type PushDispatcher = {
  send(msg: PushMessage): Promise<{ provider_id: string }>;
};
