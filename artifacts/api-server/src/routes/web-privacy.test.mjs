import assert from "node:assert/strict";
import test from "node:test";
import { randomInt, randomUUID } from "node:crypto";
import pg from "pg";

const { Pool } = pg;
const apiBase = (process.env.API_TEST_BASE_URL ?? "http://127.0.0.1:8080/api").replace(/\/+$/, "");

async function requestJson(path, token, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const body = await response.json().catch(() => null);
  assert.equal(response.status, 200, `${options.method ?? "GET"} ${path} returned ${response.status}: ${JSON.stringify(body)}`);
  return body;
}

test("WEB pickup progress is visible only to the signed-in order owner", async () => {
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required for the API integration test");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const guestIds = [];
  const profileEmails = [];
  let orderId;

  try {
    const [menuItem] = (await pool.query("select id from pos_menu_items order by id limit 1")).rows;
    assert.ok(menuItem, "At least one menu item must exist to create the WEB order fixture");

    const profiles = [];
    for (const name of ["Pickup privacy owner", "Pickup privacy other"]) {
      const phone = String(randomInt(1_000_000_000, 10_000_000_000));
      const email = `pickup-privacy-${randomUUID()}@example.test`;
      profileEmails.push(email);
      const { token } = await requestJson("/web/register", null, {
        method: "POST",
        body: JSON.stringify({
          name,
          phone,
          email,
          birthDate: "",
          password: `test-${randomUUID()}`,
        }),
      });
      const guestId = token.split(".")[0];
      guestIds.push(guestId);
      profiles.push({ name, token, guestId });
    }

    const owner = profiles[0];
    const orderMarker = randomUUID();
    const itemName = `Pickup privacy fixture ${orderMarker}`;
    orderId = `order-privacy-${orderMarker}`;
    const itemId = `line-privacy-${orderMarker}`;
    const openedAt = new Date();

    await pool.query(
      `insert into pos_orders (id, mode, label, status, guest_count, opened_at, source, guest_id, guest_name)
       values ($1, 'takeaway', $2, 'open', 1, $3, 'web', $4, $5)`,
      [orderId, `Takeaway · ${owner.name}`, openedAt, owner.guestId, owner.name],
    );
    await pool.query(
      `insert into pos_order_items (id, order_id, menu_item_id, name, seat_number, quantity, unit_price_cents, status)
       values ($1, $2, $3, $4, 1, 1, 0, 'new')`,
      [itemId, orderId, menuItem.id, itemName],
    );
    await pool.query(
      `insert into pos_payments (id, order_id, provider, status, tender_type, amount_cents, tip_cents, message)
       values ($1, $2, 'simulator', 'approved', 'card', 1234, 200, 'Privacy fixture')`,
      [`payment-privacy-${orderMarker}`, orderId],
    );

    const expected = [
      { pickupStatus: "received", status: "Received" },
      { pickupStatus: "preparing", status: "Being prepared" },
      { pickupStatus: "ready", status: "Ready for pickup" },
      { pickupStatus: "picked_up", status: "Picked up" },
    ];

    for (let index = 0; index < expected.length; index += 1) {
      if (index === 1) {
        const sentAt = new Date();
        await pool.query("update pos_orders set status = 'sent', sent_at = $2 where id = $1", [orderId, sentAt]);
        await pool.query("update pos_order_items set status = 'sent', sent_at = $2 where id = $1", [itemId, sentAt]);
      } else if (index === 2) {
        await pool.query("update pos_order_items set ready_at = $2 where id = $1", [itemId, new Date()]);
      } else if (index === 3) {
        const pickedUpAt = new Date();
        await pool.query(
          "update pos_orders set status = 'paid', closed_at = $2 where id = $1",
          [orderId, pickedUpAt],
        );
        await pool.query("update pos_order_items set picked_up_at = $2 where id = $1", [itemId, pickedUpAt]);
      }

      const ownProfile = await requestJson("/web/me", owner.token);
      const ownOrder = ownProfile.orders.find((order) => order.summary === `1 × ${itemName}`);
      assert.ok(ownOrder, `Owner did not receive the WEB order at ${expected[index].pickupStatus}`);
      assert.equal(ownOrder.pickupStatus, expected[index].pickupStatus);
      assert.equal(ownOrder.status, expected[index].status);
      assert.deepEqual(ownProfile.payments[0], {
        number: orderId.slice(-4).toUpperCase(),
        at: ownProfile.payments[0].at,
        amountCents: 1234,
        tipCents: 200,
        method: "Card",
        status: "Paid",
      });

      const otherProfile = await requestJson("/web/me", profiles[1].token);
      assert.equal(
        otherProfile.orders.some((order) => order.summary === `1 × ${itemName}`),
        false,
        `A different customer received the order or its ${expected[index].pickupStatus} state`,
      );
      assert.equal(
        otherProfile.payments.some((payment) => payment.number === orderId.slice(-4).toUpperCase()),
        false,
        "A different customer received another customer's payment history",
      );

      const ownCards = await requestJson("/web/me/payment-methods", owner.token);
      const otherCards = await requestJson("/web/me/payment-methods", profiles[1].token);
      assert.deepEqual(ownCards.cards, [], "A new guest unexpectedly has a saved card");
      assert.deepEqual(otherCards.cards, [], "A different guest received saved cards");
    }
  } finally {
    try {
      if (orderId) await pool.query("delete from pos_orders where id = $1", [orderId]);
      if (guestIds.length) await pool.query("delete from pos_guests where id = any($1::text[])", [guestIds]);
      if (profileEmails.length) {
        await pool.query("delete from pos_guests where email = any($1::text[])", [profileEmails]);
      }
    } finally {
      await pool.end();
    }
  }
});
