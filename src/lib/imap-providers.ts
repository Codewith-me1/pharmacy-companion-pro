// IMAP settings and plain-language connection guides for the common mail providers. Shared by
// Settings → Email Integration and the onboarding wizard, so most users never see host/port.

export type MailProvider = {
  id: "gmail" | "zoho" | "yahoo" | "outlook" | "icloud" | "other";
  label: string;
  match?: RegExp;
  host: string;
  port: number;
  /** Step-by-step instructions to get a password the mailbox accepts over IMAP. */
  steps: { text: string; link?: { href: string; label: string } }[];
  /** Shown as a caution when the provider is known to be unreliable over IMAP. */
  warning?: string;
};

export const MAIL_PROVIDERS: MailProvider[] = [
  {
    id: "gmail",
    label: "Gmail",
    match: /@(gmail|googlemail)\.com$/i,
    host: "imap.gmail.com",
    port: 993,
    steps: [
      {
        text: "Turn on 2-Step Verification for this Google account (needed before Google allows app passwords).",
        link: { href: "https://myaccount.google.com/signinoptions/twosv", label: "Open 2-Step Verification" },
      },
      {
        text: "Open App passwords. Check the account picture at the top right is the SAME Gmail you're connecting.",
        link: { href: "https://myaccount.google.com/apppasswords", label: "Open App passwords" },
      },
      { text: 'Type a name such as "MediOS" and press Create.' },
      { text: "Copy the 16-letter password Google shows (spaces don't matter) and paste it below. Google shows it only once." },
    ],
  },
  {
    id: "zoho",
    label: "Zoho Mail",
    match: /@zoho(mail)?\.[a-z.]+$/i,
    host: "imap.zoho.com",
    port: 993,
    steps: [
      {
        text: "In Zoho Mail open Settings → Mail Accounts → IMAP, and tick IMAP Access.",
        link: { href: "https://mail.zoho.com/zm/#settings/all/mailaccounts", label: "Open Zoho mail settings" },
      },
      {
        text: "If 2-factor login is on, create an Application-Specific Password in Zoho Accounts → Security.",
        link: { href: "https://accounts.zoho.com/home#security/app_password", label: "Open app passwords" },
      },
      { text: "Paste that password (or your normal Zoho password if 2-factor is off) below." },
    ],
  },
  {
    id: "yahoo",
    label: "Yahoo Mail",
    match: /@(yahoo|ymail|rocketmail)\.[a-z.]+$/i,
    host: "imap.mail.yahoo.com",
    port: 993,
    steps: [
      {
        text: "Open Yahoo Account Security and choose Generate app password.",
        link: { href: "https://login.yahoo.com/account/security", label: "Open Yahoo account security" },
      },
      { text: 'Name it "MediOS", press Generate, and paste the password below.' },
    ],
  },
  {
    id: "outlook",
    label: "Outlook / Hotmail",
    match: /@(outlook|hotmail|live|msn)\.[a-z.]+$/i,
    host: "outlook.office365.com",
    port: 993,
    warning:
      "Microsoft has switched off password sign-in for IMAP on most Outlook/Hotmail accounts, so this may not connect. A Gmail or Zoho address for supplier invoices works reliably.",
    steps: [
      {
        text: "Turn on two-step verification, then create an App password under Advanced security options.",
        link: { href: "https://account.live.com/proofs/manage/additional", label: "Open Microsoft security" },
      },
      { text: "Paste the app password below and press Test connection." },
    ],
  },
  {
    id: "icloud",
    label: "iCloud Mail",
    match: /@(icloud|me|mac)\.com$/i,
    host: "imap.mail.me.com",
    port: 993,
    steps: [
      {
        text: "Sign in to your Apple Account and open Sign-In and Security → App-Specific Passwords.",
        link: { href: "https://account.apple.com/account/manage", label: "Open Apple Account" },
      },
      { text: 'Create one named "MediOS" and paste it below.' },
    ],
  },
  {
    id: "other",
    label: "Other / company email",
    host: "",
    port: 993,
    steps: [
      { text: "Ask your email provider or IT person for the IMAP server name (often imap.yourdomain.com) and port (usually 993 with SSL)." },
      { text: "Enter them under Advanced, along with your mailbox password (or an app password if your provider uses one)." },
    ],
  },
];

export function detectMailProvider(email: string): MailProvider | null {
  const value = email.trim();
  if (!value.includes("@")) return null;
  return MAIL_PROVIDERS.find((p) => p.match?.test(value)) ?? MAIL_PROVIDERS[MAIL_PROVIDERS.length - 1];
}

export function guessImapConfig(email: string): { host: string; port: number } | null {
  const provider = MAIL_PROVIDERS.find((p) => p.match?.test(email.trim()));
  return provider ? { host: provider.host, port: provider.port } : null;
}
