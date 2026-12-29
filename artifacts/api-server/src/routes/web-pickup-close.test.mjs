import assert from "node:assert/strict";
import { createHmac, randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";

const apiBase = (process.env.API_TEST_BASE_URL ?? "http://127.0.0.1:8080/api").replace(/\/+$/, "");
const post = (path, token, body) => fetch(`${apiBase}${path}`, {
  method: "POST",
  headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}),
});

test("picking up closes a paid online order but keeps an unpaid one open", async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const marker = randomUUID();
  const staffId = `test-runner-${marker}`;
  const paid = `order-paid-${marker}`;
  const unpaid = `order-unpaid-${marker}`;
  const pin = String(randomInt(10_000_000, 99_999_999));
  try {
    await pool.query("insert into pos_staff (id, name, pin_hash, is_manager) values ($1, 'Pickup test', $2, false)",
      [staffId, createHmac("sha256", process.env.SESSION_SECRET).update(`credential:${pin}`).digest("base64url")]);
    for (const id of [paid, unpaid]) {
      await pool.query("insert into pos_orders (id, mode, source, status, label) values ($1, 'takeaway', 'web', 'sent', 'Pickup test')", [id]);
      await pool.query(
        "insert into pos_order_items (id, order_id, menu_item_id, name, quantity, unit_price_cents, station, status, sent_at, ready_at, seat_number) values ($1, $2, (select id from pos_menu_items limit 1), 'Test item', 1, 1000, 'Hot line', 'sent', now(), now(), 1)",
        [`line-${id}`, id]);
    }
    await pool.query("insert into pos_payments (id, order_id, provider, status, amount_cents, message) values ($1, $2, 'stripe', 'approved', 100000, 'test')", [`pay-${marker}`, paid]);
    const token = (await (await post("/auth/login", null, { code: pin })).json()).token;
    for (const id of [paid, unpaid]) assert.equal((await post(`/pos/orders/${id}/picked-up`, token)).status, 200);
    const status = async (id) => (await pool.query("select status from pos_orders where id = $1", [id])).rows[0].status;
    assert.equal(await status(paid), "paid");
    assert.equal(await status(unpaid), "sent");
  } finally {
    const ids = [paid, unpaid];
    await pool.query("delete from pos_payments where order_id = any($1::text[])", [ids]);
    await pool.query("delete from pos_order_items where order_id = any($1::text[])", [ids]);
    await pool.query("delete from pos_orders where id = any($1::text[])", [ids]);
    await pool.query("delete from pos_print_jobs where title = 'Receipt Pickup test'");
    await pool.query("delete from pos_audit where actor_id = $1", [staffId]);
    await pool.query("delete from pos_staff where id = $1", [staffId]);
    await pool.end();
  }
});
