import assert from "node:assert/strict";
import { createHmac, randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";

const { Pool } = pg;
const apiBase = (process.env.API_TEST_BASE_URL ?? "http://127.0.0.1:8080/api").replace(/\/+$/, "");

const pinHash = (pin) => createHmac("sha256", process.env.SESSION_SECRET)
  .update(`credential:${pin.trim().toUpperCase()}`)
  .digest("base64url");

async function call(path, { method = "GET", token, body, headers = {} } = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

const newPin = () => String(randomInt(10_000_000, 99_999_999));

test("credential resets are authorized, scoped, audited, and revoke WEB sessions", async () => {
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required for credential integration tests");
  assert.ok(process.env.SESSION_SECRET, "SESSION_SECRET is required for credential integration tests");
  assert.ok(process.env.BELL_ADMIN_PIN, "BELL_ADMIN_PIN is required for credential integration tests");

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const marker = randomUUID();
  const managerId = `test-manager-${marker}`;
  const serverId = `test-server-${marker}`;
  const employeeId = `test-employee-${marker}`;
  const guestId = `guest-credential-${marker}`;
  const otherGuestId = `guest-credential-other-${marker}`;
  const tempStoreId = `store-credential-${marker}`;
  const managerPin = newPin();
  const serverPin = newPin();
  const oldEmployeePin = newPin();
  const managerAssignedPin = newPin();
  const adminAssignedPin = newPin();
  const firstPassword = `first-${marker}-PW`;
  const secondPassword = `second-${marker}-PW`;
  const oldCard = `card-${marker}`;
  const emails = [`credential-${marker}@example.test`, `credential-other-${marker}@example.test`];
  let currentStoreId;
  let originalWeb;
  let managerToken;
  let serverToken;
  let adminToken;
  let shiftId;

  try {
    const adminLogin = await call("/office/sign-in", {
      method: "POST",
      body: { code: process.env.BELL_ADMIN_PIN },
    });
    assert.equal(adminLogin.status, 200, "Bell administrator sign-in failed");
    adminToken = adminLogin.data.token;

    const office = await call("/office", { token: adminToken });
    assert.equal(office.status, 200);
    const stores = office.data.banners.flatMap((banner) => banner.stores);
    const current = stores.find((store) => store.current);
    assert.ok(current, "A current store is required");
    currentStoreId = current.id;
    const [{ banner_id: bannerId, web }] = (await pool.query(
      "select banner_id, web from pos_stores where id = $1",
      [currentStoreId],
    )).rows;
    originalWeb = web;
    await pool.query(
      "update pos_stores set web = coalesce(web, '{}'::jsonb) || '{\"published\":true}'::jsonb where id = $1",
      [currentStoreId],
    );
    await pool.query(
      "insert into pos_stores (id, banner_id, name, is_current) values ($1, $2, $3, false)",
      [tempStoreId, bannerId, `Credential test ${marker}`],
    );

    const initialPinHash = pinHash(oldEmployeePin);
    const managerPinHash = pinHash(managerPin);
    const serverPinHash = pinHash(serverPin);
    const employeeCardHash = pinHash(oldCard);
    await pool.query(
      `insert into pos_staff (id, name, pin_hash, card_hash, is_manager, is_kitchen, active)
       values ($1, 'Credential test manager', $2, null, true, false, true),
              ($3, 'Credential test server', $4, null, false, false, true),
              ($5, 'Credential test employee', $6, $7, false, false, true)`,
      [managerId, managerPinHash, serverId, serverPinHash, employeeId, initialPinHash, employeeCardHash],
    );
    shiftId = `shift-credential-${marker}`;
    await pool.query(
      "insert into pos_shifts (id, staff_id, role, color) values ($1, $2, 'Server', 91)",
      [shiftId, employeeId],
    );
    await pool.query(
      `insert into pos_guests (id, store_id, name, phone, email)
       values ($1, $2, 'Credential test guest', $3, $4),
              ($5, $6, 'Credential test other-store guest', $7, $8)`,
      [guestId, currentStoreId, String(randomInt(1_000_000_000, 9_999_999_999)), emails[0],
        otherGuestId, tempStoreId, String(randomInt(1_000_000_000, 9_999_999_999)), emails[1]],
    );

    const managerLogin = await call("/auth/login", { method: "POST", body: { code: managerPin } });
    assert.equal(managerLogin.status, 200, "Fixture manager sign-in failed");
    managerToken = managerLogin.data.token;
    const serverLogin = await call("/auth/login", { method: "POST", body: { code: serverPin } });
    assert.equal(serverLogin.status, 200, "Fixture server sign-in failed");
    serverToken = serverLogin.data.token;

    const noAuthGuestReset = await call(`/admin/guests/${guestId}/password`, {
      method: "PUT",
      body: { password: firstPassword },
    });
    assert.equal(noAuthGuestReset.status, 401);

    const setGuestPassword = await call(`/admin/guests/${guestId}/password`, {
      method: "PUT",
      token: managerToken,
      body: { password: firstPassword },
    });
    assert.equal(setGuestPassword.status, 200);
    assert.deepEqual(setGuestPassword.data, { message: "WEB password updated." });
    assert.equal(JSON.stringify(setGuestPassword.data).includes(firstPassword), false);
    const shortPasswordReset = await call(`/admin/guests/${guestId}/password`, {
      method: "PUT",
      token: managerToken,
      body: { password: "short" },
    });
    assert.equal(shortPasswordReset.status, 400);
    const guestDetail = await call(`/admin/guests/${guestId}`, { token: managerToken });
    assert.equal(guestDetail.status, 200);
    assert.equal("passwordHash" in guestDetail.data, false);
    assert.equal("webSessionVersion" in guestDetail.data, false);
    const guestSignIn = await call("/web/sign-in", {
      method: "POST",
      body: { phone: (await pool.query("select phone from pos_guests where id = $1", [guestId])).rows[0].phone, password: firstPassword },
    });
    assert.equal(guestSignIn.status, 200);
    const oldSession = guestSignIn.data.token;

    const managerCrossStoreReset = await call(`/admin/guests/${otherGuestId}/password`, {
      method: "PUT",
      token: managerToken,
      body: { password: firstPassword },
    });
    assert.equal(managerCrossStoreReset.status, 404, "A manager reset a guest from another store");

    const adminOtherStoreReset = await call(`/admin/guests/${otherGuestId}/password`, {
      method: "PUT",
      token: adminToken,
      headers: { "x-bell-store": tempStoreId },
      body: { password: firstPassword },
    });
    assert.equal(adminOtherStoreReset.status, 200, "Bell administrator could not reset the selected store's guest");

    const adminReset = await call(`/admin/guests/${guestId}/password`, {
      method: "PUT",
      token: adminToken,
      headers: { "x-bell-store": currentStoreId },
      body: { password: secondPassword },
    });
    assert.equal(adminReset.status, 200);
    const oldSessionResult = await call("/web/me", { token: oldSession });
    assert.equal(oldSessionResult.status, 401, "Password reset left an existing WEB session active");
    const oldPasswordSignIn = await call("/web/sign-in", {
      method: "POST",
      body: { phone: (await pool.query("select phone from pos_guests where id = $1", [guestId])).rows[0].phone, password: firstPassword },
    });
    assert.equal(oldPasswordSignIn.status, 403);
    const newPasswordSignIn = await call("/web/sign-in", {
      method: "POST",
      body: { phone: (await pool.query("select phone from pos_guests where id = $1", [guestId])).rows[0].phone, password: secondPassword },
    });
    assert.equal(newPasswordSignIn.status, 200);
    assert.equal((await call("/web/me", { token: newPasswordSignIn.data.token })).status, 200);

    const noAuthPinReset = await call(`/admin/staff/${employeeId}/pin`, {
      method: "PUT",
      body: { pin: managerAssignedPin },
    });
    assert.equal(noAuthPinReset.status, 401);
    const serverPinReset = await call(`/admin/staff/${employeeId}/pin`, {
      method: "PUT",
      token: serverToken,
      body: { pin: managerAssignedPin },
    });
    assert.equal(serverPinReset.status, 403, "A non-manager reset an employee PIN");
    const shortPinReset = await call(`/admin/staff/${employeeId}/pin`, {
      method: "PUT",
      token: managerToken,
      body: { pin: "123" },
    });
    assert.equal(shortPinReset.status, 400);
    const nonNumericPinReset = await call(`/admin/staff/${employeeId}/pin`, {
      method: "PUT",
      token: managerToken,
      body: { pin: "12ab" },
    });
    assert.equal(nonNumericPinReset.status, 400);

    const managerPinReset = await call(`/admin/staff/${employeeId}/pin`, {
      method: "PUT",
      token: managerToken,
      body: { pin: managerAssignedPin },
    });
    assert.equal(managerPinReset.status, 200);
    assert.deepEqual(managerPinReset.data, { message: "Staff PIN updated." });
    assert.equal(JSON.stringify(managerPinReset.data).includes(managerAssignedPin), false);
    assert.equal((await call("/auth/login", { method: "POST", body: { code: oldEmployeePin } })).status, 401);
    const managerPinSignIn = await call("/auth/login", { method: "POST", body: { code: managerAssignedPin } });
    assert.equal(managerPinSignIn.status, 200);
    assert.equal(managerPinSignIn.data.staff.id, employeeId);

    const duplicatePin = await call(`/admin/staff/${employeeId}/pin`, {
      method: "PUT",
      token: managerToken,
      body: { pin: managerPin },
    });
    assert.equal(duplicatePin.status, 409);

    const officeStaff = await call(`/office/stores/${currentStoreId}/staff`, { token: adminToken });
    assert.equal(officeStaff.status, 200);
    assert.ok(officeStaff.data.some((person) => person.id === employeeId));
    assert.ok(officeStaff.data.every((person) => !("pinHash" in person) && !("cardHash" in person)));
    assert.equal((await call(`/office/stores/${currentStoreId}/staff`, { token: managerToken })).status, 401);
    assert.equal((await call(`/office/stores/${tempStoreId}/staff`, { token: adminToken })).status, 409);

    const beforeShift = (await pool.query(
      "select role, color, closed_at from pos_shifts where id = $1",
      [shiftId],
    )).rows[0];
    const officePinReset = await call(`/office/stores/${currentStoreId}/staff/${employeeId}/pin`, {
      method: "PUT",
      token: adminToken,
      body: { pin: adminAssignedPin },
    });
    assert.equal(officePinReset.status, 200);
    assert.equal((await call(`/office/stores/${tempStoreId}/staff/${employeeId}/pin`, {
      method: "PUT",
      token: adminToken,
      body: { pin: newPin() },
    })).status, 409);
    assert.equal((await call("/auth/login", { method: "POST", body: { code: managerAssignedPin } })).status, 401);
    const adminPinSignIn = await call("/auth/login", { method: "POST", body: { code: adminAssignedPin } });
    assert.equal(adminPinSignIn.status, 200);
    assert.equal(adminPinSignIn.data.staff.id, employeeId);
    const afterShift = (await pool.query(
      "select role, color, closed_at from pos_shifts where id = $1",
      [shiftId],
    )).rows[0];
    assert.deepEqual(afterShift, beforeShift, "PIN reset changed the employee's open shift");
    const [updatedStaff] = (await pool.query(
      "select pin_hash, card_hash, is_manager, is_kitchen, active from pos_staff where id = $1",
      [employeeId],
    )).rows;
    assert.notEqual(updatedStaff.pin_hash, initialPinHash);
    assert.equal(updatedStaff.card_hash, employeeCardHash);
    assert.deepEqual(
      { is_manager: updatedStaff.is_manager, is_kitchen: updatedStaff.is_kitchen, active: updatedStaff.active },
      { is_manager: false, is_kitchen: false, active: true },
    );

    const resetAudit = (await pool.query(
      "select action, object_id, detail from pos_audit where object_id = any($1::text[]) and action in ('guest-password-reset', 'staff-pin-reset')",
      [[guestId, otherGuestId, employeeId]],
    )).rows;
    assert.ok(resetAudit.length >= 4);
    assert.ok(resetAudit.every((entry) => entry.detail === ""));
    assert.ok(resetAudit.every((entry) => !`${entry.action} ${entry.object_id} ${entry.detail}`.includes(firstPassword)));
    assert.ok(resetAudit.every((entry) => !`${entry.action} ${entry.object_id} ${entry.detail}`.includes(adminAssignedPin)));
  } finally {
    await pool.query("delete from pos_audit where object_id = any($1::text[])", [[guestId, otherGuestId, employeeId]]).catch(() => {});
    if (shiftId) await pool.query("delete from pos_shifts where id = $1", [shiftId]).catch(() => {});
    await pool.query("delete from pos_staff where id = any($1::text[])", [[managerId, serverId, employeeId]]).catch(() => {});
    await pool.query("delete from pos_guests where id = any($1::text[])", [[guestId, otherGuestId]]).catch(() => {});
    if (tempStoreId) await pool.query("delete from pos_stores where id = $1", [tempStoreId]).catch(() => {});
    if (currentStoreId && originalWeb !== undefined) {
      await pool.query("update pos_stores set web = $2::jsonb where id = $1", [currentStoreId, JSON.stringify(originalWeb)]).catch(() => {});
    }
    await pool.end();
  }
});
