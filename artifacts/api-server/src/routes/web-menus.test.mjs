import assert from "node:assert/strict";
import { createHmac, randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";

const apiBase = (process.env.API_TEST_BASE_URL ?? "http://127.0.0.1:8080/api").replace(/\/+$/, "");
async function call(path, method = "GET", body, token) {
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, data: await response.json().catch(() => null) };
}

test("guests see only the menus the manager chose", async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const m = randomUUID();
  const [staff, menu, category, item] = ["staff", "menu", "category", "item"].map((kind) => `test-${kind}-${m}`);
  const pin = String(randomInt(10_000_000, 99_999_999));
  let store;
  try {
    store = (await pool.query("select id, web from pos_stores where is_current")).rows[0];
    const main = (await pool.query("select id from pos_menus where id <> $1 and active and banner_id is null limit 1", [menu])).rows[0].id;
    await pool.query("insert into pos_staff (id, name, pin_hash, is_manager) values ($1, 'Menu test', $2, true)",
      [staff, createHmac("sha256", process.env.SESSION_SECRET).update(`credential:${pin}`).digest("base64url")]);
    await pool.query("insert into pos_menus (id, name) values ($1, 'Test menu')", [menu]);
    await pool.query("insert into pos_categories (id, menu_id, name) values ($1, $2, 'Test category')", [category, menu]);
    await pool.query("insert into pos_menu_items (id, category_id, category, name, price_cents, sku) values ($1, $2, 'Test category', 'Test item', 100, $1)", [item, category]);
    const token = (await call("/auth/login", "POST", { code: pin })).data.token;
    const settings = (await call("/admin/web", "GET", undefined, token)).data;
    const save = (menuIds) => call("/admin/web", "PUT", { ...settings, published: true, menuIds }, token);
    const shown = async () => (await call("/web/store")).data.items.some((entry) => entry.id === item);

    assert.equal((await save([])).status, 200);
    // No own text: guests see the configured hours; a manager's text replaces them.
    assert.ok(settings.defaultHours.startsWith("Mon–Thu "));
    assert.equal((await call("/admin/web", "PUT", { ...settings, published: true, hours: "" }, token)).status, 200);
    assert.equal((await call("/web/store")).data.hours, settings.defaultHours);
    assert.equal((await call("/admin/web", "PUT", { ...settings, published: true, hours: "Daily 9–5" }, token)).status, 200);
    assert.equal((await call("/web/store")).data.hours, "Daily 9–5");
    assert.equal(await shown(), true);
    assert.equal((await save([main])).status, 200);
    assert.equal(await shown(), false);
    assert.equal((await save(["no-such-menu"])).status, 409);
  } finally {
    if (store) await pool.query("update pos_stores set web = $2::jsonb where id = $1", [store.id, JSON.stringify(store.web)]);
    await pool.query("delete from pos_menu_items where id = $1", [item]);
    await pool.query("delete from pos_categories where id = $1", [category]);
    await pool.query("delete from pos_menus where id = $1", [menu]);
    await pool.query("delete from pos_audit where actor_id = $1", [staff]);
    await pool.query("delete from pos_staff where id = $1", [staff]);
    await pool.end();
  }
});
