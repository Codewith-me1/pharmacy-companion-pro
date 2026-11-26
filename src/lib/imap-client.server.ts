import { emailSettings } from "./db/schema";
import type { getDb } from "./db/client.server";

export type ImapConfig = {
  email: string;
  imapHost: string;
  imapPort: number;
  useTls: boolean;
  password: string;
};

/**
 * App passwords are shown with spaces (Gmail: "abcd efgh ijkl mnop") and get pasted that way;
 * the spaces aren't part of the password. Stray whitespace around the address/host is the same.
 */
export function normalizeImapConfig(config: ImapConfig): ImapConfig {
  return {
    email: config.email.trim(),
    imapHost: config.imapHost.trim().toLowerCase(),
    imapPort: config.imapPort || 993,
    useTls: config.useTls,
    password: config.password.replace(/\s+/g, ""),
  };
}

export async function createImapClient(config: ImapConfig) {
  const c = normalizeImapConfig(config);
  const { ImapFlow } = await import("imapflow");
  return new ImapFlow({
    host: c.imapHost,
    port: c.imapPort,
    secure: c.useTls,
    auth: { user: c.email, pass: c.password },
    logger: false,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 60000,
    tls: { servername: c.imapHost },
  });
}

export async function getStoredImapConfig(db: ReturnType<typeof getDb>): Promise<ImapConfig> {
  const [row] = await db.select().from(emailSettings).limit(1);
  if (!row || !row.email || !row.imapHost || !row.password) {
    throw new Error("Email is not connected yet. Add your IMAP details in Settings first.");
  }
  return {
    email: row.email,
    imapHost: row.imapHost,
    imapPort: row.imapPort,
    useTls: row.useTls,
    password: row.password,
  };
}

export async function getImapClient(db: ReturnType<typeof getDb>) {
  return createImapClient(await getStoredImapConfig(db));
}

/**
 * imapflow reports every NO/BAD server reply as just "Command failed" — the server's actual
 * reason is on err.responseText. Turn that (and common network errors) into something a
 * pharmacy owner can act on.
 */
export function describeImapError(err: unknown, host?: string): string {
  if (!(err instanceof Error)) return "Could not connect to the mail server.";
  const e = err as Error & {
    authenticationFailed?: boolean;
    responseText?: string;
    serverResponseCode?: string;
    code?: string;
  };
  const text = e.responseText ?? "";
  const isGmail = !!host && /gmail|google/i.test(host);
  const isMicrosoft = !!host && /outlook|office365|hotmail|live\.com/i.test(host);

  if (e.authenticationFailed || /AUTHENTICATIONFAILED|AUTHENTICATE failed|Invalid credentials|LOGIN failed/i.test(text)) {
    if (/application-specific password|app password/i.test(text) || isGmail) {
      return (
        "Gmail rejected the login. Use a 16-letter App Password (Google Account → Security → 2-Step Verification → App passwords), " +
        "not your normal Gmail password." + (text ? ` (Server said: ${text})` : "")
      );
    }
    if (isMicrosoft) {
      return (
        "Outlook rejected the login. Microsoft has turned off password sign-in for IMAP on most Outlook/Hotmail accounts, " +
        "so this mailbox may not work with an app password — Gmail or Zoho work reliably." + (text ? ` (Server said: ${text})` : "")
      );
    }
    return `Login rejected — check the email address and app password.${text ? ` (Server said: ${text})` : ""}`;
  }
  if (text) return `Mail server refused: ${text}`;

  switch (e.code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return `Mail server "${host ?? ""}" not found — check the IMAP host.`;
    case "ECONNREFUSED":
      return "Mail server refused the connection — check the IMAP port and TLS setting (usually 993 with TLS on).";
    case "ETIMEDOUT":
    case "ETIMEOUT":
    case "CONNECT_TIMEOUT":
    case "GREETING_TIMEOUT":
      return "Timed out connecting to the mail server — check the IMAP host and port (usually 993 with TLS on).";
    case "ETHROTTLE":
      return "The mail server is rate-limiting requests. Wait a few minutes and try again.";
  }
  if (/wrong version number|certificate|SSL|TLS/i.test(e.message)) {
    return "Secure connection failed — check the port/TLS combination (993 with TLS on is standard).";
  }
  return e.message || "Could not connect to the mail server.";
}
