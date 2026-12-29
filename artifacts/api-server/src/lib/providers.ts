// Stripe and Resend configuration. Secret keys are read from environment secrets only
// and are never returned; the database holds only non-secret settings.
import { eq } from "drizzle-orm";
import { db, posProviderSettings } from "@workspace/db";
import { Refusal } from "./auth";

const rowId = "default";

export async function providerSettings() {
  const [row] = await db.select().from(posProviderSettings).where(eq(posProviderSettings.id, rowId));
  return row ?? { id: rowId, stripePublishableKey: "", resendFromEmail: "", resendFromName: "" };
}

export async function saveProviderSettings(values: Partial<Omit<typeof posProviderSettings.$inferInsert, "id">>) {
  await db.insert(posProviderSettings).values({ id: rowId, ...values })
    .onConflictDoUpdate({ target: posProviderSettings.id, set: values });
}

/** The key saved on screen wins over the environment value. */
export async function stripePublishableKey(): Promise<string> {
  return (await providerSettings()).stripePublishableKey || (process.env.STRIPE_PUBLISHABLE_KEY ?? "");
}

const state = (value: string | undefined, valid: RegExp) => !value ? "missing" as const : valid.test(value) ? "ready" as const : "invalid" as const;

export async function providerStatus() {
  const saved = await providerSettings();
  const fromEnv = process.env.STRIPE_PUBLISHABLE_KEY ?? "";
  return {
    stripe: {
      secretKey: state(process.env.STRIPE_SECRET_KEY, /^(sk|rk)_test_/),
      webhookSecret: state(process.env.STRIPE_WEBHOOK_SECRET, /^whsec_/),
      publishableKey: saved.stripePublishableKey || fromEnv,
      publishableKeySource: saved.stripePublishableKey ? "saved" as const : fromEnv ? "environment" as const : "none" as const,
    },
    resend: {
      apiKey: state(process.env.RESEND_API_KEY, /^re_/),
      fromEmail: saved.resendFromEmail,
      fromName: saved.resendFromName,
    },
  };
}

export async function sendTestEmail(to: string): Promise<void> {
  const key = process.env.RESEND_API_KEY ?? "";
  if (!key.startsWith("re_")) throw new Refusal("Add the RESEND_API_KEY secret first.");
  const { resendFromEmail, resendFromName } = await providerSettings();
  if (!resendFromEmail) throw new Refusal("Save a sender email address first.");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: resendFromName ? `${resendFromName} <${resendFromEmail}>` : resendFromEmail,
      to: [to],
      subject: "Bell test email",
      text: "Your Bell email settings are working.",
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => { throw new Refusal("Resend could not be reached. Try again."); });
  if (response.ok) return;
  if (response.status === 401) throw new Refusal("Resend rejected the API key.");
  const detail = (await response.json().catch(() => null)) as { message?: string } | null;
  throw new Refusal(`Resend: ${(detail?.message ?? "the email was not accepted").replaceAll(key, "[key]")}`);
}
