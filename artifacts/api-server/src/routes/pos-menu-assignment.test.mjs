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

test("store POS menu assignments filter order data without changing online menus", async () => {
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required for the POS menu assignment test");
  assert.ok(process.env.SESSION_SECRET, "SESSION_SECRET is required for the POS menu assignment test");
  assert.ok(process.env.BELL_ADMIN_PIN, "BELL_ADMIN_PIN is required for the POS menu assignment test");

  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const marker = randomUUID();
  const staffId = `test-pos-menu-staff-${marker}`;
  const tableId = `test-pos-menu-table-${marker}`;
  const localMenuId = `test-pos-menu-local-${marker}`;
  const bannerMenuId = `test-pos-menu-banner-${marker}`;
  const inactiveMenuId = `test-pos-menu-inactive-${marker}`;
  const foreignMenuId = `test-pos-menu-foreign-${marker}`;
  const localCategoryId = `test-pos-category-local-${marker}`;
  const bannerCategoryId = `test-pos-category-banner-${marker}`;
  const inactiveCategoryId = `test-pos-category-inactive-${marker}`;
  const localItemId = `test-pos-item-local-${marker}`;
  const bannerItemId = `test-pos-item-banner-${marker}`;
  const inactiveItemId = `test-pos-item-inactive-${marker}`;
  const pin = String(randomInt(10_000_000, 99_999_999));
  let store;

  try {
    store = (await pool.query("select id, banner_id, pos_menu_ids, web from pos_stores where is_current limit 1")).rows[0];
    assert.ok(store, "a current store is required");

    await pool.query(
      "insert into pos_staff (id, name, pin_hash, is_manager) values ($1, 'POS menu assignment test', $2, true)",
      [staffId, createHmac("sha256", process.env.SESSION_SECRET).update(`credential:${pin}`).digest("base64url")],
    );
    await pool.query(
      `insert into pos_menus (id, name, active, banner_id)
       values ($1, 'Assigned local menu', true, null),
              ($2, 'Unassigned banner menu', true, $3),
              ($4, 'Assigned inactive menu', false, null),
              ($5, 'Foreign banner menu', true, $6)`,
      [localMenuId, bannerMenuId, store.banner_id, inactiveMenuId, foreignMenuId, `other-banner-${marker}`],
    );
    await pool.query(
      `insert into pos_categories (id, menu_id, name)
       values ($1, $2, 'Local category'), ($3, $4, 'Banner category'), ($5, $6, 'Inactive category')`,
      [localCategoryId, localMenuId, bannerCategoryId, bannerMenuId, inactiveCategoryId, inactiveMenuId],
    );
    await pool.query(
      `insert into pos_menu_items (id, category_id, category, name, price_cents, sku)
       values ($1, $2, 'Local category', 'Assigned local item', 100, $1),
              ($3, $4, 'Banner category', 'Unassigned banner item', 150, $3),
              ($5, $6, 'Inactive category', 'Inactive menu item', 200, $5)`,
      [localItemId, localCategoryId, bannerItemId, bannerCategoryId, inactiveItemId, inactiveCategoryId],
    );
    await pool.query("insert into pos_tables (id, label, section, capacity) values ($1, 'Menu assignment test', 'Test', 2)", [tableId]);
    await pool.query("update pos_stores set pos_menu_ids = null, web = $2::jsonb where id = $1", [
      store.id,
      JSON.stringify({ ...store.web, published: true, menuIds: [] }),
    ]);

    const adminLogin = await call("/office/sign-in", "POST", { code: process.env.BELL_ADMIN_PIN });
    assert.equal(adminLogin.status, 200, "Bell administrator sign-in failed");
    const adminToken = adminLogin.data.token;
    const settingsPath = `/office/stores/${store.id}/settings`;
    const initial = await call(settingsPath, "GET", undefined, adminToken);
    assert.equal(initial.status, 200);
    assert.equal(initial.data.posMenuIds, null, "unconfigured stores should keep all active POS menus");
    const available = initial.data.availableMenus.map((menu) => menu.id);
    assert.ok(available.includes(localMenuId), "current store menus should be assignable");
    assert.ok(available.includes(bannerMenuId), "the store's banner menus should be assignable");
    assert.ok(available.includes(inactiveMenuId), "inactive local menus may be pre-assigned");
    assert.ok(!available.includes(foreignMenuId), "menus from another banner must not be assignable");

    const invalidAssignment = await call(settingsPath, "POST", {
      locals: initial.data.locals,
      posMenuIds: [foreignMenuId],
    }, adminToken);
    assert.equal(invalidAssignment.status, 400, "the server must reject menus outside this store and banner");

    const login = await call("/auth/login", "POST", { code: pin });
    assert.equal(login.status, 200);
    const token = login.data.token;
    assert.equal((await call("/shifts/clock-in", "POST", { role: "Manager" }, token)).status, 200);

    let bootstrap = await call("/pos/bootstrap", "GET", undefined, token);
    assert.equal(bootstrap.status, 200);
    assert.ok(bootstrap.data.menus.some((menu) => menu.id === localMenuId));
    assert.ok(bootstrap.data.menus.some((menu) => menu.id === bannerMenuId));
    assert.ok(bootstrap.data.menuItems.some((item) => item.id === bannerItemId));

    const saved = await call(settingsPath, "POST", {
      locals: initial.data.locals,
      posMenuIds: [localMenuId, inactiveMenuId],
    }, adminToken);
    assert.equal(saved.status, 200);

    bootstrap = await call("/pos/bootstrap", "GET", undefined, token);
    assert.equal(bootstrap.status, 200);
    assert.deepEqual(bootstrap.data.menus.map((menu) => menu.id), [localMenuId]);
    assert.deepEqual(bootstrap.data.menuItems.map((item) => item.id), [localItemId]);

    const opened = await call(`/pos/tables/${tableId}/order`, "POST", { guestCount: 1 }, token);
    assert.equal(opened.status, 201);
    const add = (menuItemId) => call(`/pos/orders/${opened.data.id}/items`, "POST", {
      menuItemId,
      seatNumber: 1,
      quantity: 1,
      modifierOptionIds: [],
    }, token);
    assert.equal((await add(localItemId)).status, 201, "assigned active menu items should be sellable");
    assert.equal((await add(bannerItemId)).status, 404, "unassigned menu items must be rejected server-side");
    assert.equal((await add(inactiveItemId)).status, 404, "items on inactive menus must be rejected server-side");

    const online = await call("/web/store");
    assert.equal(online.status, 200);
    assert.ok(online.data.items.some((item) => item.id === localItemId));
    assert.ok(online.data.items.some((item) => item.id === bannerItemId), "POS assignment must not restrict online ordering");
  } finally {
    await pool.query("delete from pos_order_items where order_id in (select id from pos_orders where table_id = $1)", [tableId]);
    await pool.query("delete from pos_orders where table_id = $1", [tableId]);
    if (store) {
      await pool.query("update pos_stores set pos_menu_ids = $2, web = $3::jsonb where id = $1", [store.id, store.pos_menu_ids, JSON.stringify(store.web)]);
    }
    await pool.query("delete from pos_shifts where staff_id = $1", [staffId]);
    await pool.query("delete from pos_audit where actor_id = $1", [staffId]);
    await pool.query("delete from pos_menu_items where id = any($1::text[])", [[localItemId, bannerItemId, inactiveItemId]]);
    await pool.query("delete from pos_categories where id = any($1::text[])", [[localCategoryId, bannerCategoryId, inactiveCategoryId]]);
    await pool.query("delete from pos_menus where id = any($1::text[])", [[localMenuId, bannerMenuId, inactiveMenuId, foreignMenuId]]);
    await pool.query("delete from pos_tables where id = $1", [tableId]);
    await pool.query("delete from pos_staff where id = $1", [staffId]);
    await pool.end();
  }
});
