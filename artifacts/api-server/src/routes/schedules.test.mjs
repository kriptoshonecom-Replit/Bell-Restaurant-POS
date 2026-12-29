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

test("banner shift defaults, store overrides and role break rules persist independently", async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const suffix = randomUUID();
  const staff = `test-schedule-manager-${suffix}`;
  const pin = String(randomInt(10_000_000, 99_999_999));
  let currentStore;
  let siblingStore;
  let originalBanner;
  let currentSchedule;
  let siblingSchedule;
  let auditIds = [];

  try {
    if (!process.env.BELL_ADMIN_PIN) throw new Error("BELL_ADMIN_PIN is required for schedule integration tests");
    currentStore = (await pool.query(
      "select id, banner_id, schedule from pos_stores where is_current limit 1",
    )).rows[0];
    assert.ok(currentStore, "a current store must exist");
    siblingStore = (await pool.query(
      "select id, schedule from pos_stores where banner_id = $1 and id <> $2 limit 1",
      [currentStore.banner_id, currentStore.id],
    )).rows[0];
    assert.ok(siblingStore, "a second store in the current banner is needed to check isolation");
    originalBanner = (await pool.query("select shift_defaults from pos_banners where id = $1", [currentStore.banner_id])).rows[0];
    currentSchedule = currentStore.schedule;
    siblingSchedule = siblingStore.schedule;
    auditIds = (await pool.query(
      "select id from pos_audit where actor_id = 'bell-admin' and object_id in ($1, $2)",
      [currentStore.banner_id, currentStore.id],
    )).rows.map((row) => row.id);

    const pinHash = createHmac("sha256", process.env.SESSION_SECRET).update(`credential:${pin}`).digest("base64url");
    await pool.query(
      "insert into pos_staff (id, name, pin_hash, is_manager) values ($1, 'Schedule test manager', $2, true)",
      [staff, pinHash],
    );
    const staffSignIn = await call("/auth/login", "POST", { code: pin });
    assert.equal(staffSignIn.status, 200);
    const staffToken = staffSignIn.data.token;
    assert.equal((await call("/shifts/clock-in", "POST", { role: "Manager" }, staffToken)).status, 200);
    assert.equal((await call("/admin/schedule")).status, 401);

    const adminSignIn = await call("/office/sign-in", "POST", { code: process.env.BELL_ADMIN_PIN });
    assert.equal(adminSignIn.status, 200);
    const adminToken = adminSignIn.data.token;
    const bannerPath = `/office/banners/${currentStore.banner_id}`;
    const storePath = `/office/stores/${currentStore.id}/schedule`;
    const siblingPath = `/office/stores/${siblingStore.id}/schedule`;
    const before = await call("/admin/schedule", "GET", undefined, staffToken);
    assert.equal(before.status, 200);
    assert.deepEqual(before.data.bannerDefaults, originalBanner.shift_defaults);
    assert.ok(before.data.roles.some((role) => role.id === "role-server"));

    const changedDefaults = {
      first: { from: "07:30", to: "15:30" },
      second: { from: "15:30", to: "23:30" },
      third: { from: "23:30", to: "07:30" },
    };
    const bannerSave = await call(bannerPath, "POST", { shiftDefaults: changedDefaults }, adminToken);
    assert.equal(bannerSave.status, 200);
    const storeRead = await call(storePath, "GET", undefined, adminToken);
    const siblingRead = await call(siblingPath, "GET", undefined, adminToken);
    assert.equal(storeRead.status, 200);
    assert.equal(siblingRead.status, 200);
    assert.deepEqual(storeRead.data.bannerDefaults, changedDefaults);
    assert.deepEqual(siblingRead.data.bannerDefaults, changedDefaults);

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const date = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;
    const weekly = {
      weekday: 1,
      shifts: {
        first: { from: "09:00", to: "17:00" },
        second: { from: "17:00", to: "01:00" },
        third: { from: "01:00", to: "09:00" },
      },
    };
    const dateOverride = {
      date,
      shifts: {
        first: { from: "10:00", to: "18:00" },
        second: { from: "18:00", to: "02:00" },
        third: { from: "02:00", to: "10:00" },
      },
    };
    const nextMonday = new Date();
    nextMonday.setHours(12, 0, 0, 0);
    nextMonday.setDate(nextMonday.getDate() + (((8 - nextMonday.getDay()) % 7) || 7));
    const weekOf = `${nextMonday.getFullYear()}-${String(nextMonday.getMonth() + 1).padStart(2, "0")}-${String(nextMonday.getDate()).padStart(2, "0")}`;
    const input = {
      weeklyOverrides: [weekly],
      dateOverrides: [dateOverride],
      breakRules: [{ roleId: "role-server", durationMinutes: 30, afterHours: 4.5 }],
      employeeWeeklySchedule: {
        weekOf,
        repeatWeekly: true,
        assignments: [{
          staffId: staff,
          days: ["first", "second", "third", "day_off", "unassigned", "first", "day_off"],
        }],
      },
    };
    const saved = await call(storePath, "PUT", input, adminToken);
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.data.weeklyOverrides, [weekly]);
    assert.deepEqual(saved.data.dateOverrides, [dateOverride]);
    assert.deepEqual(saved.data.employeeWeeklySchedule, input.employeeWeeklySchedule);
    assert.deepEqual(saved.data.roles.find((role) => role.id === "role-server").breakRule, input.breakRules[0]);

    const managerRead = await call("/admin/schedule", "GET", undefined, staffToken);
    assert.equal(managerRead.status, 200);
    assert.deepEqual(managerRead.data.weeklyOverrides, [weekly]);
    assert.deepEqual(managerRead.data.dateOverrides, [dateOverride]);
    assert.deepEqual(managerRead.data.employeeWeeklySchedule, input.employeeWeeklySchedule);
    assert.ok(managerRead.data.employees.some((employee) => employee.id === staff));
    assert.deepEqual(managerRead.data.roles.find((role) => role.id === "role-server").breakRule, input.breakRules[0]);
    const storedCurrent = (await pool.query("select schedule from pos_stores where id = $1", [currentStore.id])).rows[0].schedule;
    const storedSibling = (await pool.query("select schedule from pos_stores where id = $1", [siblingStore.id])).rows[0].schedule;
    assert.deepEqual(storedCurrent, input);
    assert.deepEqual(storedSibling, siblingSchedule);

    const invalidShift = structuredClone(input);
    invalidShift.weeklyOverrides[0].shifts.first.to = invalidShift.weeklyOverrides[0].shifts.first.from;
    assert.equal((await call(storePath, "PUT", invalidShift, adminToken)).status, 400);
    const invalidDate = structuredClone(input);
    invalidDate.dateOverrides[0].date = "2026-02-30";
    assert.equal((await call(storePath, "PUT", invalidDate, adminToken)).status, 400);
    const duplicateWeekday = structuredClone(input);
    duplicateWeekday.weeklyOverrides.push({ ...weekly, shifts: changedDefaults });
    assert.equal((await call(storePath, "PUT", duplicateWeekday, adminToken)).status, 400);
    const unknownRole = structuredClone(input);
    unknownRole.breakRules[0].roleId = "not-a-role";
    assert.equal((await call(storePath, "PUT", unknownRole, adminToken)).status, 400);
    const invalidBreak = structuredClone(input);
    invalidBreak.breakRules[0].afterHours = 0;
    assert.equal((await call(storePath, "PUT", invalidBreak, adminToken)).status, 400);
    const invalidWeekStart = structuredClone(input);
    const notMonday = new Date(`${weekOf}T12:00:00`);
    notMonday.setDate(notMonday.getDate() + 1);
    invalidWeekStart.employeeWeeklySchedule.weekOf = `${notMonday.getFullYear()}-${String(notMonday.getMonth() + 1).padStart(2, "0")}-${String(notMonday.getDate()).padStart(2, "0")}`;
    assert.equal((await call(storePath, "PUT", invalidWeekStart, adminToken)).status, 400);
    const duplicateEmployee = structuredClone(input);
    duplicateEmployee.employeeWeeklySchedule.assignments.push(structuredClone(duplicateEmployee.employeeWeeklySchedule.assignments[0]));
    assert.equal((await call(storePath, "PUT", duplicateEmployee, adminToken)).status, 400);
    const unknownEmployee = structuredClone(input);
    unknownEmployee.employeeWeeklySchedule.assignments[0].staffId = "not-an-active-employee";
    assert.equal((await call(storePath, "PUT", unknownEmployee, adminToken)).status, 400);
  } finally {
    if (currentStore && currentSchedule) {
      await pool.query("update pos_stores set schedule = $2::jsonb where id = $1", [currentStore.id, JSON.stringify(currentSchedule)]);
    }
    if (siblingStore && siblingSchedule) {
      await pool.query("update pos_stores set schedule = $2::jsonb where id = $1", [siblingStore.id, JSON.stringify(siblingSchedule)]);
    }
    if (currentStore && originalBanner) {
      await pool.query("update pos_banners set shift_defaults = $2::jsonb where id = $1", [currentStore.banner_id, JSON.stringify(originalBanner.shift_defaults)]);
      await pool.query(
        "delete from pos_audit where actor_id = 'bell-admin' and object_id in ($1, $2) and not (id = any($3::text[]))",
        [currentStore.banner_id, currentStore.id, auditIds],
      );
    }
    await pool.query("delete from pos_audit where actor_id = $1", [staff]);
    await pool.query("delete from pos_shifts where staff_id = $1", [staff]);
    await pool.query("delete from pos_staff where id = $1", [staff]);
    await pool.end();
  }
});
