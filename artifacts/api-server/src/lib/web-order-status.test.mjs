import assert from "node:assert/strict";
import test from "node:test";
import { webPickupStatus } from "./web-order-status.ts";

const mark = () => new Date("2026-12-29T00:00:00Z");
const line = (status = "sent", readyAt = null, pickedUpAt = null) => ({ status, readyAt, pickedUpAt });
const webOrder = (status) => ({ source: "web", status });

test("WEB pickup state follows the order from received through pickup", () => {
  assert.equal(webPickupStatus(webOrder("open"), [line("new")]), "received");
  assert.equal(webPickupStatus(webOrder("sent"), [line()]), "preparing");
  assert.equal(webPickupStatus(webOrder("sent"), [line("sent", mark())]), "ready");
  assert.equal(webPickupStatus(webOrder("paid"), [line("sent", mark(), mark())]), "picked_up");
});

test("a multi-item order is ready only when every non-voided item is ready", () => {
  assert.equal(webPickupStatus(webOrder("sent"), [line("sent", mark()), line()]), "preparing");
  assert.equal(webPickupStatus(webOrder("sent"), [line("sent", mark()), line("sent", mark())]), "ready");
});

test("a ready alert stays until every item is picked up", () => {
  assert.equal(webPickupStatus(webOrder("paid"), [line("sent", mark(), mark()), line("sent", mark())]), "ready");
  assert.equal(webPickupStatus(webOrder("closed"), [line("sent", mark(), mark()), line("sent", mark(), mark())]), "picked_up");
});

test("pending payment and non-WEB orders do not show pickup alerts", () => {
  assert.equal(webPickupStatus(webOrder("payment_pending"), [line("sent", mark())]), "payment_pending");
  assert.equal(webPickupStatus({ source: "pos", status: "sent" }, [line(mark())]), "not_applicable");
});

test("a closed order with unfinished sent items remains in preparation", () => {
  assert.equal(webPickupStatus(webOrder("closed"), [line("sent", mark()), line()]), "preparing");
});
