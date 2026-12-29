import assert from "node:assert/strict";
import test from "node:test";
import { createHmac, randomUUID } from "node:crypto";
import pg from "pg";
import Stripe from "stripe";

const { Pool } = pg;
const apiBase = (process.env.API_TEST_BASE_URL ?? "http://127.0.0.1:8080/api").replace(/\/+$/, "");
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
const stripe = new Stripe("sk_test_webhook-fixtures");

function webhookEvent(type, object, livemode = false) {
  return {
    id: `evt_${randomUUID().replaceAll("-", "")}`,
    object: "event",
    api_version: "2025-03-31.basil",
    created: Math.floor(Date.now() / 1000),
    data: { object },
    livemode,
    pending_webhooks: 1,
    request: null,
    type,
  };
}

async function sendEvent(event, signatureOverride) {
  const payload = JSON.stringify(event);
  const signature = signatureOverride ?? stripe.webhooks.generateTestHeaderString({
    payload,
    secret: webhookSecret,
  });
  return fetch(`${apiBase}/webhooks/stripe`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": signature },
    body: payload,
  });
}

test("signed test-mode WEB webhook recovers a paid order and safely handles retries", async () => {
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required for the webhook integration test");
  assert.ok(webhookSecret?.startsWith("whsec_"), "STRIPE_WEBHOOK_SECRET must be set in Replit Secrets");
  assert.ok(process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_") || process.env.STRIPE_SECRET_KEY?.startsWith("rk_test_"),
    "A Stripe test-mode secret key is required for the webhook integration test");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const guestId = `webhook-guest-${randomUUID()}`;
  const orderId = `order-webhook-${randomUUID()}`;
  const itemId = `line-webhook-${randomUUID()}`;
  const intentId = `pi_webhook_${randomUUID().replaceAll("-", "")}`;
  const checkoutId = `checkout-${randomUUID()}`;

  try {
    const [{ id: storeId } = {}] = (await pool.query("select id from pos_stores where is_current = true limit 1")).rows;
    const [{ id: menuItemId } = {}] = (await pool.query("select id from pos_menu_items order by id limit 1")).rows;
    assert.ok(storeId, "A current store is required for the webhook fixture");
    assert.ok(menuItemId, "A menu item is required for the webhook fixture");

    await pool.query(
      "insert into pos_guests (id, store_id, name, phone, password_hash) values ($1, $2, $3, $4, 'fixture-hash')",
      [guestId, storeId, "Webhook fixture", `9${Date.now()}`],
    );
    await pool.query(
      `insert into pos_orders
         (id, mode, label, status, guest_count, source, guest_id, guest_name, web_checkout_id, pending_intent_id, tax_rate_bps)
       values ($1, 'takeaway', 'Webhook fixture', 'payment_pending', 1, 'web', $2, 'Webhook fixture', $3, null, 0)`,
      [orderId, guestId, checkoutId],
    );
    await pool.query(
      `insert into pos_order_items
         (id, order_id, menu_item_id, name, seat_number, quantity, unit_price_cents, tax_rate_bps, status)
       values ($1, $2, $3, 'Webhook fixture item', 1, 1, 1000, 0, 'new')`,
      [itemId, orderId, menuItemId],
    );

    const intent = (status, amountReceived = 0, live = false) => ({
      id: intentId,
      object: "payment_intent",
      livemode: live,
      status,
      amount: 1000,
      amount_received: amountReceived,
      currency: (process.env.STRIPE_CURRENCY ?? "usd").toLowerCase(),
      metadata: { orderId, guestId, storeId, source: "web", checkoutId },
    });
    const assertPendingWithoutPayment = async () => {
      assert.deepEqual(await state(), {
        order: { status: "payment_pending", pending_intent_id: null },
        payments: 0,
      });
    };
    const state = async () => {
      const [order] = (await pool.query("select status, pending_intent_id from pos_orders where id = $1", [orderId])).rows;
      const [{ count }] = (await pool.query("select count(*)::int as count from pos_payments where order_id = $1", [orderId])).rows;
      return { order, payments: count };
    };

    const invalid = await sendEvent(webhookEvent("payment_intent.succeeded", intent("succeeded", 1000)), "t=1,v1=invalid");
    assert.equal(invalid.status, 400, "An invalid signature must be rejected");

    const declined = await sendEvent(webhookEvent("payment_intent.payment_failed", intent("requires_payment_method")));
    assert.equal(declined.status, 200, "A signed decline event should be acknowledged");
    await assertPendingWithoutPayment();

    const live = await sendEvent(webhookEvent("payment_intent.succeeded", intent("succeeded", 1000), true));
    assert.equal(live.status, 400, "A signed live-mode event must be rejected");
    await assertPendingWithoutPayment();

    const delayed = await sendEvent(webhookEvent("payment_intent.succeeded", intent("succeeded", 1000)));
    assert.equal(delayed.status, 503, "Success arriving before the checkout stores its payment ID should be retried");
    await pool.query("update pos_orders set pending_intent_id = $2 where id = $1", [orderId, intentId]);

    const wrongPayment = { ...intent("succeeded", 1000), id: `${intentId}_other` };
    assert.equal((await sendEvent(webhookEvent("payment_intent.succeeded", wrongPayment))).status, 200);
    const wrongGuest = { ...intent("succeeded", 1000), metadata: { ...intent("succeeded", 1000).metadata, guestId: `${guestId}-other` } };
    assert.equal((await sendEvent(webhookEvent("payment_intent.succeeded", wrongGuest))).status, 200);
    const wrongAmount = { ...intent("succeeded", 999), amount: 999 };
    assert.equal((await sendEvent(webhookEvent("payment_intent.succeeded", wrongAmount))).status, 200);
    const wrongCurrency = { ...intent("succeeded", 1000), currency: "eur" };
    assert.equal((await sendEvent(webhookEvent("payment_intent.succeeded", wrongCurrency))).status, 200);
    assert.deepEqual(await state(), {
      order: { status: "payment_pending", pending_intent_id: intentId },
      payments: 0,
    });

    const success = webhookEvent("payment_intent.succeeded", intent("succeeded", 1000));
    const recovered = await sendEvent(success);
    assert.equal(recovered.status, 200, "A verified success should be reconciled");
    const lateFailure = await sendEvent(webhookEvent("payment_intent.payment_failed", intent("requires_payment_method")));
    assert.equal(lateFailure.status, 200, "A failure arriving after success should not undo the paid order");
    const duplicate = await sendEvent(success);
    assert.equal(duplicate.status, 200, "A duplicate event should be safely acknowledged");

    const completed = await state();
    assert.equal(completed.order.status, "open", "A recovered WEB order must become visible to Quick Orders");
    assert.equal(completed.order.pending_intent_id, null);
    assert.equal(completed.payments, 1, "Retries must not create duplicate payments");
    const expires = String(Date.now() + 60_000);
    const guestPayload = `${guestId}.${expires}`;
    const guestToken = `${guestPayload}.${createHmac("sha256", process.env.SESSION_SECRET)
      .update(`web:${guestPayload}`).digest("base64url")}`;
    const confirm = await fetch(`${apiBase}/web/card-checkouts/${orderId}/confirm`, {
      method: "POST",
      headers: { authorization: `Bearer ${guestToken}` },
    });
    assert.equal(confirm.status, 200, "The existing status-confirm endpoint should safely retry after webhook recovery");
    assert.equal((await confirm.json()).status, "paid");
    const [activeQuickOrder] = (await pool.query(
      "select id from pos_orders where id = $1 and source = 'web' and status in ('open', 'sent')",
      [orderId],
    )).rows;
    assert.equal(activeQuickOrder?.id, orderId, "The paid order must be in the active Quick Orders set");
  } finally {
    await pool.query("delete from pos_orders where id = $1", [orderId]).catch(() => {});
    await pool.query("delete from pos_guests where id = $1", [guestId]).catch(() => {});
    await pool.end();
  }
});
