// Payment and email provider settings, for store managers and the Bell administrator.
import { Router, type IRouter, type RequestHandler } from "express";
import { SaveResendSettingsBody, SaveStripeSettingsBody, SendTestEmailBody } from "@workspace/api-zod";
import { audit, isAdmin, Refusal, requireStaff, staffOf } from "../lib/auth";
import { providerStatus, saveProviderSettings, secretUpdate, sendTestEmail } from "../lib/providers";
import { failure, testStripe } from "../lib/stripe";

const router: IRouter = Router();
const valid = <T>(result: { success: boolean; data?: T }): T => {
  if (!result.success) throw new Refusal("Check the details and try again.", 400);
  return result.data as T;
};
const email = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const guard: RequestHandler = (req, res, next) => {
  if (isAdmin(req)) {
    res.locals.actor = "bell-admin";
    next();
    return;
  }
  void requireStaff(req, res, () => {
    if (!staffOf(res).isManager) {
      res.status(403).json({ error: "Manager account required." });
      return;
    }
    res.locals.actor = staffOf(res).id;
    next();
  });
};
router.use("/admin/providers", guard);

router.get("/admin/providers", async (_req, res): Promise<void> => {
  res.json(await providerStatus());
});

router.put("/admin/providers/stripe", async (req, res): Promise<void> => {
  const body = valid(SaveStripeSettingsBody.safeParse(req.body));
  const key = body.publishableKey.trim();
  // Refusing anything else also stops a secret key being stored here by mistake.
  if (key && !/^pk_test_[A-Za-z0-9]+$/.test(key)) throw new Refusal("Enter a test publishable key. It starts with pk_test_.", 400);
  await saveProviderSettings({
    stripePublishableKey: key,
    ...secretUpdate("stripeSecretKey", body.secretKey, body.removeSecretKey, "Enter a test secret key. It starts with sk_test_ or rk_test_."),
    ...secretUpdate("stripeWebhookSecret", body.webhookSecret, body.removeWebhookSecret, "Enter the webhook signing secret. It starts with whsec_."),
  });
  await audit(res.locals.actor, "stripe-settings", "default");
  res.json({ message: "Stripe settings saved." });
});

router.put("/admin/providers/resend", async (req, res): Promise<void> => {
  const body = valid(SaveResendSettingsBody.safeParse(req.body));
  const fromEmail = body.fromEmail.trim();
  const fromName = body.fromName.trim();
  if (fromEmail && !email.test(fromEmail)) throw new Refusal("Enter a valid sender email address.", 400);
  if (/[<>"\r\n]/.test(fromName)) throw new Refusal("The sender name cannot contain quotes or angle brackets.", 400);
  await saveProviderSettings({
    resendFromEmail: fromEmail,
    resendFromName: fromName,
    ...secretUpdate("resendApiKey", body.apiKey, body.removeApiKey, "Enter a Resend API key. It starts with re_."),
  });
  await audit(res.locals.actor, "resend-settings", "default");
  res.json({ message: "Email settings saved." });
});

router.post("/admin/providers/stripe/test", async (_req, res): Promise<void> => {
  const stripe = await testStripe();
  if (!stripe) throw new Refusal("Save a test secret key first.");
  try {
    await stripe.balance.retrieve();
  } catch (error) {
    throw new Refusal(failure(error));
  }
  res.json({ message: "Stripe accepted the secret key. The publishable and webhook keys are not checked by this test." });
});

router.post("/admin/providers/resend/test", async (req, res): Promise<void> => {
  const to = valid(SendTestEmailBody.safeParse(req.body)).to.trim();
  if (!email.test(to)) throw new Refusal("Enter a valid email address.", 400);
  await sendTestEmail(to);
  await audit(res.locals.actor, "resend-test", "default");
  res.json({ message: "Resend accepted the test email." });
});

export default router;
