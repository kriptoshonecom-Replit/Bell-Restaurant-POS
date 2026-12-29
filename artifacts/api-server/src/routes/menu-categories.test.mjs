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

test("managers can reorder menu categories and sub-categories persistently", async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const suffix = randomUUID();
  const staff = `test-menu-manager-${suffix}`;
  const menu = `test-menu-${suffix}`;
  const topA = `test-category-a-${suffix}`;
  const topB = `test-category-b-${suffix}`;
  const childA = `test-category-child-a-${suffix}`;
  const childB = `test-category-child-b-${suffix}`;
  const pin = String(randomInt(10_000_000, 99_999_999));

  try {
    const pinHash = createHmac("sha256", process.env.SESSION_SECRET).update(`credential:${pin}`).digest("base64url");
    await pool.query("insert into pos_staff (id, name, pin_hash, is_manager) values ($1, 'Category order test', $2, true)", [staff, pinHash]);
    await pool.query("insert into pos_menus (id, name) values ($1, 'Category order test')", [menu]);
    await pool.query("insert into pos_categories (id, menu_id, parent_id, name, sort_order) values ($1, $2, null, 'Alpha', 0), ($3, $2, null, 'Beta', 1), ($4, $2, $1, 'Child alpha', 0), ($5, $2, $1, 'Child beta', 1)", [topA, menu, topB, childA, childB]);

    const signedIn = await call("/auth/login", "POST", { code: pin });
    assert.equal(signedIn.status, 200);
    const token = signedIn.data.token;
    const clockedIn = await call("/shifts/clock-in", "POST", { role: "Manager" }, token);
    assert.equal(clockedIn.status, 200);

    const topLevel = await call("/admin/menu-setup/categories/reorder", "POST", { menuId: menu, parentId: null, categoryIds: [topB, topA] }, token);
    assert.equal(topLevel.status, 200);
    const children = await call("/admin/menu-setup/categories/reorder", "POST", { menuId: menu, parentId: topA, categoryIds: [childB, childA] }, token);
    assert.equal(children.status, 200);

    const setup = await call("/admin/menu-setup", "GET", undefined, token);
    assert.equal(setup.status, 200);
    const menuCategories = setup.data.categories.filter((entry) => entry.menuId === menu);
    assert.deepEqual(menuCategories.filter((entry) => !entry.parentId).sort((a, b) => a.sortOrder - b.sortOrder).map((entry) => entry.id), [topB, topA]);
    assert.deepEqual(menuCategories.filter((entry) => entry.parentId === topA).sort((a, b) => a.sortOrder - b.sortOrder).map((entry) => entry.id), [childB, childA]);

    const incomplete = await call("/admin/menu-setup/categories/reorder", "POST", { menuId: menu, parentId: null, categoryIds: [topA] }, token);
    assert.equal(incomplete.status, 400);
  } finally {
    await pool.query("delete from pos_audit where actor_id = $1", [staff]);
    await pool.query("delete from pos_shifts where staff_id = $1", [staff]);
    await pool.query("delete from pos_categories where menu_id = $1", [menu]);
    await pool.query("delete from pos_menus where id = $1", [menu]);
    await pool.query("delete from pos_staff where id = $1", [staff]);
    await pool.end();
  }
});
