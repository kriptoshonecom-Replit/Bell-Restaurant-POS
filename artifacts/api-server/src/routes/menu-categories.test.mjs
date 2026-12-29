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

test("managers can reorder menu categories while legacy nested rows appear as categories", async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const suffix = randomUUID();
  const staff = `test-menu-manager-${suffix}`;
  const menu = `test-menu-${suffix}`;
  const topA = `test-category-a-${suffix}`;
  const topB = `test-category-b-${suffix}`;
  const legacyChild = `test-category-legacy-child-${suffix}`;
  const pin = String(randomInt(10_000_000, 99_999_999));

  try {
    const pinHash = createHmac("sha256", process.env.SESSION_SECRET).update(`credential:${pin}`).digest("base64url");
    await pool.query("insert into pos_staff (id, name, pin_hash, is_manager) values ($1, 'Category order test', $2, true)", [staff, pinHash]);
    await pool.query("insert into pos_menus (id, name) values ($1, 'Category order test')", [menu]);
    await pool.query("insert into pos_categories (id, menu_id, parent_id, name, sort_order) values ($1, $2, null, 'Alpha', 0), ($3, $2, null, 'Beta', 1), ($4, $2, $1, 'Former sub-category', 0)", [topA, menu, topB, legacyChild]);

    const signedIn = await call("/auth/login", "POST", { code: pin });
    assert.equal(signedIn.status, 200);
    const token = signedIn.data.token;
    const clockedIn = await call("/shifts/clock-in", "POST", { role: "Manager" }, token);
    assert.equal(clockedIn.status, 200);

    const reordered = await call("/admin/menu-setup/categories/reorder", "POST", { menuId: menu, categoryIds: [legacyChild, topB, topA] }, token);
    assert.equal(reordered.status, 200);

    const setup = await call("/admin/menu-setup", "GET", undefined, token);
    assert.equal(setup.status, 200);
    const menuCategories = setup.data.categories.filter((entry) => entry.menuId === menu);
    assert.deepEqual(menuCategories.sort((a, b) => a.sortOrder - b.sortOrder).map((entry) => entry.id), [legacyChild, topB, topA]);
    assert.ok(menuCategories.every((entry) => !Object.hasOwn(entry, "parentId")));

    const added = await call("/admin/menu-setup/categories", "POST", { menuId: menu, name: "New category" }, token);
    assert.equal(added.status, 200);

    const incomplete = await call("/admin/menu-setup/categories/reorder", "POST", { menuId: menu, categoryIds: [topA] }, token);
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
