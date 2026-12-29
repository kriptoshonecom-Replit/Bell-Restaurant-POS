// Stripe Terminal test mode. Only test keys are accepted, so no real card can be charged.
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { db, posOrders, posPayments } from "@workspace/db";
import { Refusal } from "./auth";
import { providerSecret } from "./providers";

export async function testStripe(): Promise<Stripe | null> {
  // Only returns a test key.
  const key = await providerSecret("stripeSecretKey");
  return key ? new Stripe(key) : null;
}

// Stripe's authentication errors echo part of the key, so they are replaced.
export const failure = (error: unknown) =>
  error instanceof Stripe.errors.StripeAuthenticationError
    ? "Stripe rejected the sandbox key."
    : `Stripe: ${error instanceof Error ? error.message : "request failed"}`;

/** The card was accepted: either the money is held, or it has already been taken. */
export const isApproved = (intent: Stripe.PaymentIntent) => intent.status === "requires_capture" || intent.status === "succeeded";

/** Records an approved PaymentIntent exactly once. */
export async function recordIntent(intent: Stripe.PaymentIntent): Promise<void> {
  const { orderId, shiftId, staffId } = intent.metadata;
  const tipCents = Number(intent.metadata.tipCents ?? 0);
  const [order] = await db.select().from(posOrders).where(eq(posOrders.id, orderId));
  const split = order?.pendingIntentId === intent.id ? order.pendingSplit : null;
  await db
    .insert(posPayments)
    .values({ id: `stripe-${intent.id}`, orderId, provider: "stripe", status: "approved", tenderType: "card", amountCents: intent.amount - tipCents, tipCents, shiftId, staffId, split, held: intent.status === "requires_capture", message: "Stripe test payment approved. No real money moved." })
    .onConflictDoNothing();
  await db.update(posOrders).set({ pendingIntentId: null }).where(eq(posOrders.id, orderId));
}

/** Cancels a card request still waiting on the PIN pad, so the bill can change safely. */
export async function releasePending(order: typeof posOrders.$inferSelect): Promise<void> {
  const stripe = await testStripe();
  if (order.pendingIntentId && stripe) {
    try {
      let intent = await stripe.paymentIntents.retrieve(order.pendingIntentId);
      if (!isApproved(intent) && intent.status !== "canceled") {
        intent = await stripe.paymentIntents.cancel(intent.id);
      }
      if (isApproved(intent)) await recordIntent(intent);
    } catch (error) {
      throw new Refusal(`A card payment is pending. ${failure(error)}`);
    }
  }
  await db.update(posOrders).set({ pendingIntentId: null }).where(eq(posOrders.id, order.id));
}

export const intentOf = (paymentId: string) => paymentId.replace(/^stripe-/, "");

/** Charges a held card payment, with its tip, as one amount. */
export async function capturePayment(payment: typeof posPayments.$inferSelect, tipCents: number): Promise<void> {
  const stripe = await testStripe();
  if (!stripe) throw new Refusal("Stripe test mode is unavailable. The card was not charged.");
  const id = intentOf(payment.id);
  const total = payment.amountCents + tipCents;
  try {
    let intent = await stripe.paymentIntents.retrieve(id);
    let uncharged = 0;
    if (intent.status === "requires_capture") {
      let charging = total;
      // Stripe's on-receipt tip limit: the larger of half the authorized amount or 50.00.
      const most = intent.amount + Math.max(Math.floor(intent.amount / 2), 5000);
      if (total > most) throw new Refusal(`The tip is too large for this card. The total can be at most ${(most / 100).toFixed(2)}.`);
      if (total > intent.amount) {
        const charge = await stripe.charges.retrieve(String(intent.latest_charge));
        if (!charge.payment_method_details?.card_present?.overcapture_supported) {
          // Practice mode, never for real money: charge what was held and record the tip as not charged.
          if (intent.livemode) throw new Refusal(`Stripe does not allow a tip to be added to this card payment, so nothing was charged. The most you can charge is ${(intent.amount / 100).toFixed(2)}.`);
          uncharged = total - intent.amount;
          charging = intent.amount;
        }
      }
      intent = await stripe.paymentIntents.capture(id, { amount_to_capture: charging }, { idempotencyKey: `bell-capture-${id}-${charging}` });
    }
    if (intent.status === "canceled") {
      await db.update(posPayments).set({ status: "expired", held: false }).where(eq(posPayments.id, payment.id));
      throw new Refusal("The card hold has expired, so nothing was charged. Collect this payment again.");
    }
    if (intent.status !== "succeeded") throw new Refusal("Stripe has not confirmed the charge. Try again.");
    // What Stripe actually took wins, for example after a retry.
    await db.update(posPayments).set({ tipCents: intent.amount_received + uncharged - payment.amountCents, unchargedCents: uncharged, held: false }).where(eq(posPayments.id, payment.id));
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(`The card was not charged. ${failure(error)}`);
  }
}
