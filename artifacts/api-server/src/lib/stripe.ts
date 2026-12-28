// Stripe Terminal test mode. Only test keys are accepted, so no real card can be charged.
import { eq } from "drizzle-orm";
import Stripe from "stripe";
import { db, posOrders, posPayments } from "@workspace/db";
import { Refusal } from "./auth";

export function testStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  return /^(sk|rk)_test_/.test(key) ? new Stripe(key) : null;
}

// Stripe's authentication errors echo part of the key, so they are replaced.
export const failure = (error: unknown) =>
  error instanceof Stripe.errors.StripeAuthenticationError
    ? "Stripe rejected the sandbox key."
    : `Stripe: ${error instanceof Error ? error.message : "request failed"}`;

/** Records a successful PaymentIntent exactly once. */
export async function recordIntent(intent: Stripe.PaymentIntent): Promise<void> {
  const { orderId, shiftId, staffId } = intent.metadata;
  const tipCents = Number(intent.metadata.tipCents ?? 0);
  const [order] = await db.select().from(posOrders).where(eq(posOrders.id, orderId));
  const split = order?.pendingIntentId === intent.id ? order.pendingSplit : null;
  await db
    .insert(posPayments)
    .values({ id: `stripe-${intent.id}`, orderId, provider: "stripe", status: "approved", tenderType: "card", amountCents: intent.amount - tipCents, tipCents, shiftId, staffId, split, message: "Stripe test payment approved. No real money moved." })
    .onConflictDoNothing();
  await db.update(posOrders).set({ pendingIntentId: null }).where(eq(posOrders.id, orderId));
}

/** Cancels a card request still waiting on the PIN pad, so the bill can change safely. */
export async function releasePending(order: typeof posOrders.$inferSelect): Promise<void> {
  const stripe = testStripe();
  if (order.pendingIntentId && stripe) {
    try {
      let intent = await stripe.paymentIntents.retrieve(order.pendingIntentId);
      if (intent.status !== "succeeded" && intent.status !== "canceled") {
        intent = await stripe.paymentIntents.cancel(intent.id);
      }
      if (intent.status === "succeeded") await recordIntent(intent);
    } catch (error) {
      throw new Refusal(`A card payment is pending. ${failure(error)}`);
    }
  }
  await db.update(posOrders).set({ pendingIntentId: null }).where(eq(posOrders.id, order.id));
}
