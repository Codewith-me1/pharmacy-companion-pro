import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { emailSettings } from "../db/schema";
import { withTenant } from "../db/tenant.server";
import { requireUserId } from "../auth/require-user.server";
import { createImapClient, describeImapError, normalizeImapConfig } from "../imap-client.server";

export const getEmailSettings = createServerFn({ method: "GET" }).handler(async () => {
  const userId = await requireUserId();
  return withTenant(userId, async (db) => {
    const [row] = await db.select().from(emailSettings).limit(1);
    if (!row) return null;
    // Never send the stored password back to the client.
    return {
      id: row.id,
      email: row.email,
      imapHost: row.imapHost,
      imapPort: row.imapPort,
      useTls: row.useTls,
      enabled: row.enabled,
      hasPassword: !!row.password,
    };
  });
});

const saveInput = z.object({
  email: z.string().optional(),
  imapHost: z.string().optional(),
  imapPort: z.number().default(993),
  useTls: z.boolean().default(true),
  enabled: z.boolean().default(false),
  password: z.string().optional(), // leave blank to keep the existing stored password
});

export const saveEmailSettings = createServerFn({ method: "POST" })
  .inputValidator(saveInput)
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return withTenant(userId, async (db) => {
      const [existing] = await db.select().from(emailSettings).limit(1);
      const values = {
        imapPort: data.imapPort,
        useTls: data.useTls,
        enabled: data.enabled,
        email: data.email?.trim(),
        imapHost: data.imapHost?.trim().toLowerCase(),
        // App passwords are displayed with spaces; they aren't part of the password.
        ...(data.password?.trim() ? { password: normalizeImapConfig({ email: "", imapHost: "", imapPort: 993, useTls: true, password: data.password }).password } : {}),
      };
      if (existing) {
        await db.update(emailSettings).set(values).where(eq(emailSettings.id, existing.id));
        return { id: existing.id };
      }
      const [inserted] = await db.insert(emailSettings).values(values).returning();
      return { id: inserted.id };
    });
  });

export const testEmailConnection = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      email: z.string(),
      imapHost: z.string(),
      imapPort: z.number(),
      useTls: z.boolean(),
      password: z.string().optional(), // blank = test with the saved password
    }),
  )
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    let password = data.password?.trim() ?? "";
    if (!password) {
      password = await withTenant(userId, async (db) => {
        const [row] = await db.select({ password: emailSettings.password }).from(emailSettings).limit(1);
        return row?.password ?? "";
      });
    }
    if (!password) return { ok: false, error: "Enter the app password to test the connection." };

    const config = { ...data, password };
    const client = await createImapClient(config);
    try {
      await client.connect();
      // Fetching invoices reads INBOX, so prove that works too, not just the login.
      const lock = await client.getMailboxLock("INBOX");
      lock.release();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: describeImapError(err, data.imapHost) };
    } finally {
      await client.logout().catch(() => {});
    }
  });
