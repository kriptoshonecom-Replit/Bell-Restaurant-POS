// Stripe and Resend configuration. Secret values saved on screen are encrypted in the
// database, are never returned, and win over the environment secrets.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, posProviderSettings } from "@workspace/db";
import { Refusal } from "./auth";

const rowId = "default";

const secrets = {
  stripeSecretKey: { column: "stripeSecretKeyEnc", env: "STRIPE_SECRET_KEY", valid: /^(sk|rk)_test_[A-Za-z0-9]+$/ },
  stripeWebhookSecret: { column: "stripeWebhookSecretEnc", env: "STRIPE_WEBHOOK_SECRET", valid: /^whsec_[A-Za-z0-9]+$/ },
  resendApiKey: { column: "resendApiKeyEnc", env: "RESEND_API_KEY", valid: /^re_[A-Za-z0-9_]+$/ },
} as const;
export type SecretName = keyof typeof secrets;

const encryptionKey = () => {
  const value = process.env.SESSION_SECRET;
  if (!value) throw new Error("SESSION_SECRET is required to protect provider keys");
  return createHash("sha256").update(`provider-settings:${value}`).digest();
};

function encrypt(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64url")).join(".");
}

/** Null when the value cannot be read, for example after SESSION_SECRET changed. */
function decrypt(stored: string): string | null {
  try {
    const [iv, tag, body] = stored.split(".").map((part) => Buffer.from(part, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export async function providerSettings() {
  const [row] = await db.select().from(posProviderSettings).where(eq(posProviderSettings.id, rowId));
  return row ?? { id: rowId, stripePublishableKey: "", resendFromEmail: "", resendFromName: "", stripeSecretKeyEnc: "", stripeWebhookSecretEnc: "", resendApiKeyEnc: "" };
}

export async function saveProviderSettings(values: Partial<Omit<typeof posProviderSettings.$inferInsert, "id">>) {
  await db.insert(posProviderSettings).values({ id: rowId, ...values })
    .onConflictDoUpdate({ target: posProviderSettings.id, set: values });
}

/** Validates a typed secret and returns the column to save. An empty value keeps the current one. */
export function secretUpdate(name: SecretName, typed: string | undefined, remove: boolean | undefined, message: string) {
  const { column, valid } = secrets[name];
  if (remove) return { [column]: "" };
  const value = typed?.trim();
  if (!value) return {};
  if (!valid.test(value)) throw new Refusal(message, 400);
  return { [column]: encrypt(value) };
}

function secretFrom(row: Awaited<ReturnType<typeof providerSettings>>, name: SecretName) {
  const { column, env, valid } = secrets[name];
  const saved = row[column];
  const value = saved ? decrypt(saved) ?? "" : process.env[env] ?? "";
  const source = saved ? "saved" as const : value ? "environment" as const : "none" as const;
  const state = source === "none" ? "missing" as const : valid.test(value) ? "ready" as const : "invalid" as const;
  return { value, source, state };
}

/** The usable secret, or an empty string. */
export async function providerSecret(name: SecretName): Promise<string> {
  const secret = secretFrom(await providerSettings(), name);
  return secret.state === "ready" ? secret.value : "";
}

/** The key saved on screen wins over the environment value. */
export async function stripePublishableKey(): Promise<string> {
  return (await providerSettings()).stripePublishableKey || (process.env.STRIPE_PUBLISHABLE_KEY ?? "");
}

export async function providerStatus() {
  const saved = await providerSettings();
  const fromEnv = process.env.STRIPE_PUBLISHABLE_KEY ?? "";
  const status = (name: SecretName) => {
    const { state, source } = secretFrom(saved, name);
    return { state, source };
  };
  return {
    stripe: {
      secretKey: status("stripeSecretKey"),
      webhookSecret: status("stripeWebhookSecret"),
      publishableKey: saved.stripePublishableKey || fromEnv,
      publishableKeySource: saved.stripePublishableKey ? "saved" as const : fromEnv ? "environment" as const : "none" as const,
    },
    resend: {
      apiKey: status("resendApiKey"),
      fromEmail: saved.resendFromEmail,
      fromName: saved.resendFromName,
    },
  };
}

export const sendTestEmail = (to: string) => sendEmail(to, "Bell test email", "Your Bell email settings are working.");

export async function emailReady(): Promise<boolean> {
  return Boolean(await providerSecret("resendApiKey") && (await providerSettings()).resendFromEmail);
}

export async function sendEmail(to: string, subject: string, text: string): Promise<void> {
  const key = await providerSecret("resendApiKey");
  if (!key) throw new Refusal("Save a Resend API key first.");
  const { resendFromEmail, resendFromName } = await providerSettings();
  if (!resendFromEmail) throw new Refusal("Save a sender email address first.");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: resendFromName ? `${resendFromName} <${resendFromEmail}>` : resendFromEmail,
      to: [to],
      subject,
      text,
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => { throw new Refusal("Resend could not be reached. Try again."); });
  if (response.ok) return;
  if (response.status === 401) throw new Refusal("Resend rejected the API key.");
  const detail = (await response.json().catch(() => null)) as { message?: string } | null;
  throw new Refusal(`Resend: ${(detail?.message ?? "the email was not accepted").replaceAll(key, "[key]")}`);
}
