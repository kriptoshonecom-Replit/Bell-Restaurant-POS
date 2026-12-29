import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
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

test("store announcements support CRUD and paired terminals only receive active messages for their store", async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const suffix = randomUUID();
  const currentNodeId = `test-announcement-node-a-${suffix}`;
  const siblingNodeId = `test-announcement-node-b-${suffix}`;
  const currentToken = `TESTNODEA${suffix.replaceAll("-", "").toUpperCase()}`;
  const siblingToken = `TESTNODEB${suffix.replaceAll("-", "").toUpperCase()}`;
  const announcementIds = [];
  let currentStore;
  let siblingStore;

  try {
    assert.ok(process.env.BELL_ADMIN_PIN, "BELL_ADMIN_PIN is required for announcement integration tests");
    currentStore = (await pool.query("select id, banner_id from pos_stores where is_current limit 1")).rows[0];
    assert.ok(currentStore, "a current store must exist");
    siblingStore = (await pool.query("select id from pos_stores where banner_id = $1 and id <> $2 limit 1", [currentStore.banner_id, currentStore.id])).rows[0];
    assert.ok(siblingStore, "a sibling store is needed to check announcement isolation");

    const adminLogin = await call("/office/sign-in", "POST", { code: process.env.BELL_ADMIN_PIN });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token;
    const hashToken = (token) => createHmac("sha256", process.env.SESSION_SECRET).update(`credential:${token}`).digest("base64url");
    await pool.query(
      "insert into pos_nodes (id, store_id, type, name, token_hash) values ($1, $2, 'terminal', 'Announcement test A', $3), ($4, $5, 'terminal', 'Announcement test B', $6)",
      [currentNodeId, currentStore.id, hashToken(currentToken), siblingNodeId, siblingStore.id, hashToken(siblingToken)],
    );
    const currentPath = `/office/stores/${currentStore.id}/announcements`;
    const siblingPath = `/office/stores/${siblingStore.id}/announcements`;
    assert.equal((await call(currentPath)).status, 401);
    const currentList = await call(currentPath, "GET", undefined, adminToken);
    const siblingList = await call(siblingPath, "GET", undefined, adminToken);
    assert.equal(currentList.status, 200);
    assert.equal(siblingList.status, 200);

    const create = async (storePath, data) => {
      const result = await call(storePath, "POST", data, adminToken);
      assert.equal(result.status, 201);
      announcementIds.push(result.data.id);
      return result.data;
    };
    const left = await create(currentPath, {
      title: "Service update",
      message: "Please check the new opening checklist.",
      placement: "left",
      active: true,
    });
    const rightPaused = await create(currentPath, {
      title: "Paused message",
      message: "This should not appear on a terminal.",
      placement: "right",
      active: false,
    });
    const siblingNotice = await create(siblingPath, {
      title: "Other store",
      message: "This message belongs to another store.",
      placement: "right",
      active: true,
    });

    const currentNodeRead = await call("/nodes/announcements", "POST", { token: currentToken });
    const siblingNodeRead = await call("/nodes/announcements", "POST", { token: siblingToken });
    assert.equal(currentNodeRead.status, 200);
    assert.equal(siblingNodeRead.status, 200);
    assert.deepEqual(currentNodeRead.data.map((entry) => entry.id), [left.id]);
    assert.deepEqual(currentNodeRead.data[0].placement, "left");
    assert.deepEqual(siblingNodeRead.data.map((entry) => entry.id), [siblingNotice.id]);
    assert.equal((await call("/nodes/announcements", "POST", { token: "invalid-paired-node-token-000" })).status, 401);

    const edited = await call(`${currentPath}/${left.id}`, "PUT", {
      title: "Service update revised",
      message: "Check the updated opening checklist.",
      placement: "right",
      active: true,
    }, adminToken);
    assert.equal(edited.status, 200);
    assert.equal(edited.data.placement, "right");
    assert.equal(edited.data.title, "Service update revised");
    assert.equal((await call(`${siblingPath}/${left.id}`, "PUT", {
      title: "Wrong store",
      message: "Must not update.",
      placement: "left",
      active: true,
    }, adminToken)).status, 404);

    const afterEdit = await call("/nodes/announcements", "POST", { token: currentToken });
    assert.deepEqual(afterEdit.data, [{
      id: left.id,
      title: "Service update revised",
      message: "Check the updated opening checklist.",
      placement: "right",
    }]);
    assert.equal((await call(`${currentPath}/${rightPaused.id}`, "DELETE", undefined, adminToken)).status, 204);
    assert.equal((await call(`${currentPath}/${rightPaused.id}`, "DELETE", undefined, adminToken)).status, 404);
    const finalCurrentRead = await call("/nodes/announcements", "POST", { token: currentToken });
    assert.deepEqual(finalCurrentRead.data.map((entry) => entry.id), [left.id]);
  } finally {
    if (announcementIds.length) {
      await pool.query("delete from pos_audit where actor_id = 'bell-admin' and object_id = any($1::text[])", [announcementIds]);
      await pool.query("delete from pos_announcements where id = any($1::text[])", [announcementIds]);
    }
    if (currentNodeId && siblingNodeId) await pool.query("delete from pos_nodes where id = any($1::text[])", [[currentNodeId, siblingNodeId]]);
    await pool.end();
  }
});
