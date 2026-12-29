import assert from "node:assert/strict";
import { createHmac, randomBytes, randomInt, randomUUID, scryptSync } from "node:crypto";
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
const sign = (value) => createHmac("sha256", process.env.SESSION_SECRET).update(value).digest("base64url");

test("a customer edits their CRM record, changes the password and uses a reset link only once", async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const id = `guest-account-${randomUUID()}`;
  const phone = String(randomInt(1_000_000_000, 9_999_999_999));
  const salt = randomBytes(16).toString("base64url");
  let web;
  let storeId;
  try {
    ({ id: storeId, web } = (await pool.query("select id, web from pos_stores where is_current")).rows[0]);
    await pool.query("update pos_stores set web = web || '{\"published\":true}'::jsonb where id = $1", [storeId]);
    await pool.query("insert into pos_guests (id, store_id, name, phone, email, password_hash) values ($1, $2, 'Account test', $3, $4, $5)",
      [id, storeId, phone, `${id}@example.test`, `${salt}.${scryptSync("first-password", salt, 32).toString("base64url")}`]);
    const signIn = async (password) => call("/web/sign-in", "POST", { phone, password });
    const token = (await signIn("first-password")).data.token;

    const me = await call("/web/me", "GET", null, token);
    assert.equal(me.status, 200);
    assert.equal(me.data.stats.totalSpentCents, 0);

    const profile = { name: "Renamed Customer", phone, email: `${id}@example.test`, birthDate: "1990-05-04" };
    assert.equal((await call("/web/me", "PUT", profile, token)).status, 200);
    assert.equal((await pool.query("select name from pos_guests where id = $1", [id])).rows[0].name, "Renamed Customer");
    assert.equal((await call("/web/me", "PUT", { ...profile, email: `new-${id}@example.test` }, token)).status, 403);

    assert.equal((await call("/web/me/password", "PUT", { currentPassword: "wrong", newPassword: "second-password" }, token)).status, 403);
    const changed = await call("/web/me/password", "PUT", { currentPassword: "first-password", newPassword: "second-password" }, token);
    assert.equal(changed.status, 200);
    assert.equal((await call("/web/me", "GET", null, token)).status, 401);

    const payload = `${id}.${Date.now() + 60_000}.1`;
    const link = `${payload}.${sign(`web-reset:${payload}`)}`;
    assert.equal((await call("/web/password/reset", "POST", { token: `${payload}.forged`, password: "third-password" })).status, 400);
    assert.equal((await call("/web/password/reset", "POST", { token: link, password: "third-password" })).status, 200);
    assert.equal((await call("/web/password/reset", "POST", { token: link, password: "fourth-password" })).status, 400);
    assert.equal((await signIn("third-password")).status, 200);
  } finally {
    await pool.query("delete from pos_audit where object_id = $1", [id]);
    await pool.query("delete from pos_guests where id = $1", [id]);
    if (storeId) await pool.query("update pos_stores set web = $2::jsonb where id = $1", [storeId, JSON.stringify(web)]);
    await pool.end();
  }
});
