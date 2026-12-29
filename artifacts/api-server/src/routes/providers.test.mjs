import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";

const apiBase = (process.env.API_TEST_BASE_URL ?? "http://127.0.0.1:8080/api").replace(/\/+$/, "");

async function call(path, { method = "GET", token, body } = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, data: await response.json().catch(() => null) };
}

test("provider settings need authorization, never return secrets and refuse a secret as publishable key", async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const before = (await pool.query("select * from pos_provider_settings where id = 'default'")).rows[0];
  try {
    assert.equal((await call("/admin/providers")).status, 401);
    assert.equal((await call("/admin/providers/resend/test", { method: "POST", body: { to: "a@example.test" } })).status, 401);
    const token = (await call("/office/sign-in", { method: "POST", body: { code: process.env.BELL_ADMIN_PIN } })).data.token;

    const secretAsKey = await call("/admin/providers/stripe", { method: "PUT", token, body: { publishableKey: "sk_test_notARealKey" } });
    assert.equal(secretAsKey.status, 400);
    assert.equal((await call("/admin/providers/stripe", { method: "PUT", token, body: { publishableKey: "pk_test_bellTest" } })).status, 200);
    assert.equal((await call("/admin/providers/resend", { method: "PUT", token, body: { fromEmail: "bell@example.test", fromName: "Bell" } })).status, 200);

    const typed = { secretKey: "sk_test_bellTyped", webhookSecret: "whsec_bellTyped" };
    assert.equal((await call("/admin/providers/stripe", { method: "PUT", token, body: { publishableKey: "pk_test_bellTest", secretKey: "sk_live_nope" } })).status, 400);
    assert.equal((await call("/admin/providers/stripe", { method: "PUT", token, body: { publishableKey: "pk_test_bellTest", ...typed } })).status, 200);
    assert.equal((await call("/admin/providers/resend", { method: "PUT", token, body: { fromEmail: "bell@example.test", fromName: "Bell", apiKey: "re_bellTyped" } })).status, 200);
    const stored = JSON.stringify((await pool.query("select * from pos_provider_settings where id = 'default'")).rows[0]);
    const shown = JSON.stringify((await call("/admin/providers", { token })).data);
    for (const value of [...Object.values(typed), "re_bellTyped"]) {
      assert.equal(stored.includes(value), false, "a secret was stored unencrypted");
      assert.equal(shown.includes(value), false, "a secret was returned");
    }
    assert.equal(JSON.parse(shown).stripe.secretKey.source, "saved");
    assert.equal((await call("/admin/providers/stripe", { method: "PUT", token, body: { publishableKey: "pk_test_bellTest", removeSecretKey: true } })).status, 200);
    assert.notEqual((await call("/admin/providers", { token })).data.stripe.secretKey.source, "saved");

    const status = await call("/admin/providers", { token });
    assert.equal(status.status, 200);
    assert.equal(status.data.stripe.publishableKey, "pk_test_bellTest");
    assert.equal(status.data.resend.fromEmail, "bell@example.test");
    const text = JSON.stringify(status.data);
    for (const name of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "RESEND_API_KEY"]) {
      if (process.env[name]) assert.equal(text.includes(process.env[name]), false, `${name} was returned`);
    }
  } finally {
    await pool.query("delete from pos_provider_settings where id = 'default'");
    if (before) await pool.query(
      `insert into pos_provider_settings (${Object.keys(before).join(", ")}) values (${Object.keys(before).map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(before),
    );
    await pool.end();
  }
});
