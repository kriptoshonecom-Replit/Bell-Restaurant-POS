// Back office (stores, settings, nodes) and the calls a physical unit makes.
import { createHash, randomBytes, randomInt } from "node:crypto";
import { isIP } from "node:net";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { Router, type IRouter, type Request, type RequestHandler } from "express";
import {
  CreateOfficeStoreAnnouncementBody,
  CreateOfficeStoreAnnouncementParams,
  CreateOfficeStoreAnnouncementResponse,
  DeleteOfficeStoreAnnouncementParams,
  GetNodeAnnouncementsBody,
  GetNodeAnnouncementsResponse,
  GetOfficeStoreScheduleResponse,
  ListOfficeStoreAnnouncementsParams,
  ListOfficeStoreAnnouncementsResponse,
  NodeHeartbeatBody,
  OfficeSignInBody,
  PairNodeBody,
  RegisterNodeBody,
  RenameNodeBody,
  ResetStaffPinBody,
  SaveBannerBody,
  SaveBrandBody,
  SaveFloorPlanBody,
  SaveNodeMacAddressBody,
  SaveOfficeStoreScheduleBody,
  SaveStoreSettingsBody,
  UpdateOfficeStoreAnnouncementBody,
  UpdateOfficeStoreAnnouncementParams,
  UpdateOfficeStoreAnnouncementResponse,
} from "@workspace/api-zod";
import { db, posAnnouncements, posBanners, posFloors, posNodes, posOrders, posStaff, posTables, type PosFloorElement, posSettings, posStores } from "@workspace/db";
import { defaultArea, problem, SETTINGS, type Locals } from "@workspace/db/store-settings";
import { adminSignIn, audit, credentialHash, isAdmin, randomUUID, Refusal, requireStaff, staffOf } from "../lib/auth";
import { activeStatuses, storeTaxBps } from "../lib/orders";
import { menuOptionsForStore } from "../lib/menu";
import { resetStaffPin } from "../lib/credentials";
import { ensureFloors } from "../lib/floors";
import { bannerOf, currentStore, lookOf, type Look } from "../lib/banner";
import { bannerDefinedServiceAreas, effectiveServiceAreas, enabledQuickOrderTypes } from "../lib/service-areas";
import { saveScheduleForStore, scheduleForStore, validateShiftDefaults } from "../lib/schedule";

const router: IRouter = Router();
const CODE_MS = 15 * 60 * 1000;
const ONLINE_MS = 90 * 1000;
const COLUMNS = ["name", "address", "phone"] as const;

const valid = <T>(result: { success: boolean; data?: T }): T => {
  if (!result.success) throw new Refusal("Check the details and try again.", 400);
  return result.data as T;
};
const observedIp = (req: Request) => {
  const value = req.ip?.trim();
  return value && isIP(value) ? value : null;
};

// name, address, phone, areas the store does not have
const SAMPLE: [string, string, string, [string, string, string, string[]][]][] = [
  ["Copper Lane Kitchens", "Copper Lane Kitchens Sample LLC", "current", [
    ["Riverside", "12 Sample Street, Riverside", "555-0142", []],
    ["Old Mill", "48 Example Road, Old Mill", "555-0167", ["Takeaway"]],
    ["Station Square", "3 Placeholder Plaza, Station Square", "555-0119", ["Bar"]],
    ["Northgate", "210 Demo Avenue, Northgate", "555-0183", []],
    ["Pier B", "Unit 7, Sample Terminal, Pier B", "555-0128", ["Dining room", "Bar"]],
  ]],
  ["Saffron Yard", "Saffron Yard Sample LLC", "", [
    ["Canal Side", "9 Example Wharf, Canal Side", "555-0155", ["Takeaway"]],
    ["Market Hall", "Stall 22, Sample Market Hall", "555-0174", ["Dining room", "Bar"]],
  ]],
];

/** A new installation gets one store to run; development also gets sample banners. */
async function ensureOffice(): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('bell-office-seed'))`);
    if ((await tx.select().from(posBanners).limit(1)).length) return;
    const sample = process.env.NODE_ENV === "development" ? SAMPLE
      : [["My business", "", "current", [["My store", "", "", []]]]] as typeof SAMPLE;
    for (const [name, legal, current, stores] of sample) {
      const bannerId = `banner-${randomUUID()}`;
      await tx.insert(posBanners).values({ id: bannerId, name, legal });
      await tx.insert(posStores).values(stores.map(([store, address, phone, without], index) => ({
        id: `store-${randomUUID()}`, bannerId, name: store, address, phone,
        settings: Object.fromEntries(without.map((area) => [`area:${area}`, { ...defaultArea(area), on: false }])),
        isCurrent: current === "current" && index === 0,
      })));
    }
  });
}

const TAX = SETTINGS.find((def) => def.id === "tax-rate")!.banner as string;
const bannerRate = (banner?: typeof posBanners.$inferSelect) => String(banner?.settings["tax-rate"] ?? TAX);
const setTax = async (rate: string, actor: string) => {
  const taxRateBps = Math.round(Number(rate) * 100);
  if (taxRateBps === await storeTaxBps()) return;
  await db.insert(posSettings).values({ id: "store", taxRateBps }).onConflictDoUpdate({ target: posSettings.id, set: { taxRateBps } });
  await audit(actor, "tax-rate", "store", String(taxRateBps));
};

/** The tax the POS charges is the single source for the current store's rate. */
async function localsOf(store: typeof posStores.$inferSelect): Promise<Locals> {
  const locals: Locals = { ...(store.settings as Locals), name: store.name, address: store.address, phone: store.phone };
  if (store.isCurrent) {
    const rate = String((await storeTaxBps()) / 100);
    if (rate === bannerRate(await bannerOf(store))) delete locals["tax-rate"];
    else locals["tax-rate"] = rate;
  }
  return locals;
}

const useOf = (node: typeof posNodes.$inferSelect) => {
  const config = node.config as { area?: string; stations?: string[]; reports?: string[]; eod?: boolean };
  if (node.type === "kds") return config.stations?.join(", ") || "Kitchen";
  if (node.type === "boh") return [config.reports?.length ? "Reports" : "", config.eod ? "end of day" : ""].filter(Boolean).join(", ") || "Back office";
  return node.type === "kiosk" ? "Self-order" : config.area || "Orders";
};

async function findStore(id: string) {
  const [store] = await db.select().from(posStores).where(eq(posStores.id, id));
  if (!store) throw new Refusal("Store not found.", 404);
  return store;
}
async function findNode(id: string) {
  const [node] = await db.select().from(posNodes).where(eq(posNodes.id, id));
  if (!node) throw new Refusal("Node not found.", 404);
  return node;
}
async function freeName(storeId: string, name: string, except?: string) {
  const clean = name.trim();
  if (!clean) throw new Refusal("Give this node a name.", 400);
  const nodes = await db.select().from(posNodes).where(eq(posNodes.storeId, storeId));
  if (nodes.some((node) => node.id !== except && node.name.toLowerCase() === clean.toLowerCase())) throw new Refusal("Another node in this store already has this name.");
  return clean;
}

function newCode() {
  const set = "ACDEFGHJKMNPQRTUVWXY34679";
  const pick = () => Array.from({ length: 3 }, () => set[randomInt(set.length)]).join("");
  const code = `${pick()}-${pick()}`;
  return { code, pairCodeHash: credentialHash(code.replace("-", "")), pairExpiresAt: new Date(Date.now() + CODE_MS) };
}

router.post("/office/sign-in", (req, res): void => {
  const { code } = valid(OfficeSignInBody.safeParse(req.body));
  res.json({ token: adminSignIn(req, code) });
});

// The back office is for the Bell administrator only. The one exception is the floor
// plan, which a business manager also edits from the terminal.
const asManager: RequestHandler = (req, res, next) => {
  void requireStaff(req, res, () => {
    if (!staffOf(res).isManager) {
      res.status(403).json({ error: "Manager account required." });
      return;
    }
    res.locals.actor = staffOf(res).id;
    next();
  });
};
router.use("/office", (req, res, next) => {
  if (isAdmin(req)) {
    res.locals.actor = "bell-admin";
    next();
  } else if (req.path === "/floor-plan") asManager(req, res, next);
  else res.status(401).json({ error: "Sign in as the Bell administrator." });
});

router.get("/office", async (_req, res): Promise<void> => {
  await ensureOffice();
  const [banners, stores, nodes] = await Promise.all([
    db.select().from(posBanners).orderBy(asc(posBanners.name)),
    db.select().from(posStores).orderBy(sql`${posStores.isCurrent} desc`, asc(posStores.name)),
    db.select().from(posNodes).orderBy(asc(posNodes.createdAt)),
  ]);
  res.json({
    banners: banners.map(({ id, name, legal, settings }) => ({
      id, name, legal,
      stores: stores.filter((store) => store.bannerId === id).map((store) => {
        const areas = effectiveServiceAreas({ ...settings, ...store.settings });
        return {
          id: store.id, name: store.name, address: store.address, phone: store.phone, current: store.isCurrent,
          areas: areas.filter((area) => area.on).map((area) => area.name),
          quickOrderTypes: enabledQuickOrderTypes(bannerDefinedServiceAreas({ ...settings, ...store.settings })),
          nodes: nodes.filter((node) => node.storeId === store.id).map((node) => ({
            id: node.id, type: node.type, name: node.name, use: useOf(node),
            status: !node.tokenHash ? "waiting" : node.lastSeenAt && Date.now() - node.lastSeenAt.getTime() < ONLINE_MS ? "online" : "offline",
            macAddress: node.macAddress,
            ipAddress: node.ipAddress,
            lastSeenAt: node.lastSeenAt?.toISOString() ?? null,
            pairedAt: node.pairedAt?.toISOString() ?? null,
          })),
        };
      }),
    })).sort((a, b) => Number(b.stores.some((s) => s.current)) - Number(a.stores.some((s) => s.current))),
  });
});

function checkedLook(input: unknown): Look {
  const look = valid(SaveBrandBody.safeParse(input));
  // Only picture data: an address here would make every terminal load it from elsewhere.
  if (look.logo && !/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(look.logo)) throw new Refusal("Use a PNG, JPG or WebP picture for the logo.", 400);
  return look;
}

async function saveBrandOf(store: typeof posStores.$inferSelect, input: unknown, actor: string) {
  await db.update(posStores).set({ brand: checkedLook(input) }).where(eq(posStores.id, store.id));
  await audit(actor, "store-brand", store.id, store.name);
  return { message: `${store.name} look saved.` };
}

const brandState = async (store?: typeof posStores.$inferSelect) => {
  const { own, inherited, locked } = lookOf(store, await bannerOf(store));
  return { own, inherited, locked };
};

// Read before anyone signs in, so the welcome screen already wears the store's look.
router.get("/brand", async (_req, res): Promise<void> => {
  const store = await currentStore();
  res.json(lookOf(store, await bannerOf(store)).effective);
});

// A business manager changes the store this Bell runs. /admin is already manager-only.
router.get("/admin/brand", async (_req, res): Promise<void> => {
  await ensureOffice();
  res.json(await brandState(await currentStore()));
});

router.post("/admin/brand", async (req, res): Promise<void> => {
  await ensureOffice();
  const store = await currentStore();
  if ((await brandState(store)).locked) throw new Refusal("The look is set by the banner. This store may not change it.", 403);
  res.json(await saveBrandOf(store, req.body, staffOf(res).id));
});

router.get("/office/stores/:storeId/brand", async (req, res): Promise<void> => {
  res.json(await brandState(await findStore(String(req.params.storeId))));
});

router.post("/office/stores/:storeId/brand", async (req, res): Promise<void> => {
  res.json(await saveBrandOf(await findStore(String(req.params.storeId)), req.body, String(res.locals.actor)));
});

async function findBanner(id: string) {
  const [banner] = await db.select().from(posBanners).where(eq(posBanners.id, id));
  if (!banner) throw new Refusal("Banner not found.", 404);
  return banner;
}

router.get("/office/banners/:bannerId", async (req, res): Promise<void> => {
  const banner = await findBanner(String(req.params.bannerId));
  res.json({
    settings: banner.settings,
    brand: lookOf(undefined, banner).inherited,
    allow: { look: Boolean(banner.allow.look), menu: Boolean(banner.allow.menu), tax: Boolean(banner.allow.tax) },
    shiftDefaults: banner.shiftDefaults,
  });
});

router.post("/office/banners/:bannerId", async (req, res): Promise<void> => {
  const body = valid(SaveBannerBody.safeParse(req.body));
  const banner = await findBanner(String(req.params.bannerId));
  if (body.shiftDefaults) validateShiftDefaults(body.shiftDefaults);
  for (const [key, value] of Object.entries(body.settings ?? {})) {
    const def = SETTINGS.find((entry) => entry.id === key);
    // Name, address and phone belong to each store.
    if (!def || def.banner === null) throw new Refusal("That setting cannot be changed here.", 400);
    const error = problem(def, value);
    if (error) throw new Refusal(error, 400);
  }
  const next = {
    settings: body.settings ?? banner.settings,
    brand: body.brand ? checkedLook(body.brand) : banner.brand,
    allow: body.allow ?? banner.allow,
    shiftDefaults: body.shiftDefaults ?? banner.shiftDefaults,
  };
  const store = await currentStore();
  const runs = store?.bannerId === banner.id;
  const inherited = runs && String((await storeTaxBps()) / 100) === bannerRate(banner);
  await db.update(posBanners).set(next).where(eq(posBanners.id, banner.id));
  if (runs) {
    const rate = bannerRate({ ...banner, ...next });
    const changed = rate !== bannerRate(banner);
    const forced = next.settings["tax-rate"] !== undefined && !next.allow.tax && (changed || Boolean(banner.allow.tax));
    // A store that was following the banner keeps following it.
    if (forced || (inherited && changed)) await setTax(rate, String(res.locals.actor));
  }
  await audit(String(res.locals.actor), "banner-settings", banner.id, banner.name);
  res.json({ message: `${banner.name} saved.` });
});

router.get("/office/stores/:storeId/settings", async (req, res): Promise<void> => {
  const store = await findStore(String(req.params.storeId));
  res.json({
    locals: await localsOf(store),
    banner: (await bannerOf(store))?.settings ?? {},
    posMenuIds: store.posMenuIds,
    availableMenus: await menuOptionsForStore(store),
  });
});

router.post("/office/stores/:storeId/settings", async (req, res): Promise<void> => {
  const { locals, posMenuIds } = valid(SaveStoreSettingsBody.safeParse(req.body));
  const store = await findStore(String(req.params.storeId));
  if (posMenuIds !== undefined && posMenuIds !== null) {
    const available = new Set((await menuOptionsForStore(store)).map((menu) => menu.id));
    if (new Set(posMenuIds).size !== posMenuIds.length || posMenuIds.some((id) => !available.has(id))) {
      throw new Refusal("Choose only menus available to this store or its banner.", 400);
    }
  }
  for (const [key, value] of Object.entries(locals)) {
    const custom = key.startsWith("area:") && key.length > 5 && key.length <= 45;
    const def = SETTINGS.find((entry) => entry.id === key) ?? (custom ? { kind: "area" as const, label: key.slice(5), locked: false } : null);
    if (!def || def.locked) throw new Refusal("That setting cannot be changed here.", 400);
    const error = problem(def, value);
    if (error) throw new Refusal(error, 400);
  }
  if (COLUMNS.some((key) => typeof locals[key] !== "string")) throw new Refusal("Store name, address and phone are required.", 400);
  const name = String(locals.name).trim();
  const others = await db.select().from(posStores).where(eq(posStores.bannerId, store.bannerId));
  if (others.some((other) => other.id !== store.id && other.name.toLowerCase() === name.toLowerCase())) throw new Refusal("Another store already has this name.");
  const settings = Object.fromEntries(Object.entries(locals).filter(([key]) => !(COLUMNS as readonly string[]).includes(key)));
  await db.update(posStores).set({
    name,
    address: String(locals.address).trim(),
    phone: String(locals.phone).trim(),
    settings,
    ...(posMenuIds !== undefined ? { posMenuIds } : {}),
  }).where(eq(posStores.id, store.id));
  if (store.isCurrent) {
    await setTax(String(locals["tax-rate"] ?? bannerRate(await bannerOf(store))), String(res.locals.actor));
  }
  await audit(String(res.locals.actor), "store-settings", store.id, name);
  res.json({ message: `${name} settings saved.` });
});

router.get("/office/stores/:storeId/schedule", async (req, res): Promise<void> => {
  const store = await findStore(String(req.params.storeId));
  res.json(GetOfficeStoreScheduleResponse.parse(await scheduleForStore(store)));
});

router.put("/office/stores/:storeId/schedule", async (req, res): Promise<void> => {
  const input = valid(SaveOfficeStoreScheduleBody.safeParse(req.body));
  const store = await findStore(String(req.params.storeId));
  res.json(GetOfficeStoreScheduleResponse.parse(await saveScheduleForStore(store, input, String(res.locals.actor))));
});

router.get("/office/stores/:storeId/announcements", async (req, res): Promise<void> => {
  const { storeId } = valid(ListOfficeStoreAnnouncementsParams.safeParse(req.params));
  await findStore(storeId);
  const rows = await db.select().from(posAnnouncements)
    .where(eq(posAnnouncements.storeId, storeId))
    .orderBy(asc(posAnnouncements.sortOrder), asc(posAnnouncements.createdAt));
  res.json(ListOfficeStoreAnnouncementsResponse.parse(rows.map(({ id, title, message, placement, active, sortOrder }) => ({
    id, title, message, placement, active, sortOrder,
  }))));
});

router.post("/office/stores/:storeId/announcements", async (req, res): Promise<void> => {
  const { storeId } = valid(CreateOfficeStoreAnnouncementParams.safeParse(req.params));
  const body = valid(CreateOfficeStoreAnnouncementBody.safeParse(req.body));
  const store = await findStore(storeId);
  const title = body.title.trim();
  const message = body.message.trim();
  if (!title || !message) throw new Refusal("Add a title and message before saving.", 400);
  const existing = await db.select({ id: posAnnouncements.id }).from(posAnnouncements).where(eq(posAnnouncements.storeId, storeId));
  const [created] = await db.insert(posAnnouncements).values({
    id: `announcement-${randomUUID()}`,
    storeId,
    title,
    message,
    placement: body.placement,
    active: body.active,
    sortOrder: existing.length,
  }).returning();
  await audit(String(res.locals.actor), "announcement-add", created.id, `${store.name}: ${title}`);
  res.status(201).json(CreateOfficeStoreAnnouncementResponse.parse({
    id: created.id,
    title: created.title,
    message: created.message,
    placement: created.placement,
    active: created.active,
    sortOrder: created.sortOrder,
  }));
});

router.put("/office/stores/:storeId/announcements/:announcementId", async (req, res): Promise<void> => {
  const params = valid(UpdateOfficeStoreAnnouncementParams.safeParse(req.params));
  const body = valid(UpdateOfficeStoreAnnouncementBody.safeParse(req.body));
  const store = await findStore(params.storeId);
  const title = body.title.trim();
  const message = body.message.trim();
  if (!title || !message) throw new Refusal("Add a title and message before saving.", 400);
  const [updated] = await db.update(posAnnouncements).set({
    title,
    message,
    placement: body.placement,
    active: body.active,
    updatedAt: new Date(),
  }).where(and(eq(posAnnouncements.id, params.announcementId), eq(posAnnouncements.storeId, params.storeId))).returning();
  if (!updated) throw new Refusal("Announcement not found for this store.", 404);
  await audit(String(res.locals.actor), "announcement-edit", updated.id, `${store.name}: ${title}`);
  res.json(UpdateOfficeStoreAnnouncementResponse.parse({
    id: updated.id,
    title: updated.title,
    message: updated.message,
    placement: updated.placement,
    active: updated.active,
    sortOrder: updated.sortOrder,
  }));
});

router.delete("/office/stores/:storeId/announcements/:announcementId", async (req, res): Promise<void> => {
  const params = valid(DeleteOfficeStoreAnnouncementParams.safeParse(req.params));
  const store = await findStore(params.storeId);
  const [removed] = await db.delete(posAnnouncements)
    .where(and(eq(posAnnouncements.id, params.announcementId), eq(posAnnouncements.storeId, params.storeId)))
    .returning();
  if (!removed) throw new Refusal("Announcement not found for this store.", 404);
  await audit(String(res.locals.actor), "announcement-remove", removed.id, store.name);
  res.sendStatus(204);
});

router.get("/office/stores/:storeId/staff", async (req, res): Promise<void> => {
  const store = await findStore(String(req.params.storeId));
  if (!store.isCurrent) throw new Refusal("Staff records are available only for the current store.", 409);
  const staff = await db.select({
    id: posStaff.id,
    name: posStaff.name,
    isManager: posStaff.isManager,
    isKitchen: posStaff.isKitchen,
    active: posStaff.active,
  }).from(posStaff).orderBy(asc(posStaff.name));
  res.json(staff);
});

router.put("/office/stores/:storeId/staff/:staffId/pin", async (req, res): Promise<void> => {
  const { pin } = valid(ResetStaffPinBody.safeParse(req.body));
  const store = await findStore(String(req.params.storeId));
  if (!store.isCurrent) throw new Refusal("Staff records are available only for the current store.", 409);
  const staffId = String(req.params.staffId);
  await resetStaffPin(staffId, pin);
  await audit(String(res.locals.actor), "staff-pin-reset", staffId);
  res.json({ message: "Staff PIN updated." });
});

router.post("/office/stores/:storeId/nodes", async (req, res): Promise<void> => {
  const body = valid(RegisterNodeBody.safeParse(req.body));
  const store = await findStore(String(req.params.storeId));
  const name = await freeName(store.id, body.name);
  if (JSON.stringify(body.config).length > 2000) throw new Refusal("Those node settings are too large.", 400);
  const { code, ...pairing } = newCode();
  const id = `ND-${randomBytes(4).toString("hex").toUpperCase()}`;
  await db.insert(posNodes).values({ id, storeId: store.id, type: body.type, name, config: body.config, ...pairing });
  await audit(String(res.locals.actor), "node-add", id, `${name} in ${store.name}`);
  res.json({ nodeId: id, code, expiresAt: pairing.pairExpiresAt.toISOString() });
});

router.post("/office/nodes/:nodeId/rename", async (req, res): Promise<void> => {
  const body = valid(RenameNodeBody.safeParse(req.body));
  const node = await findNode(String(req.params.nodeId));
  const name = await freeName(node.storeId, body.name, node.id);
  await db.update(posNodes).set({ name }).where(eq(posNodes.id, node.id));
  await audit(String(res.locals.actor), "node-rename", node.id, `${node.name} to ${name}`);
  res.json({ message: `Renamed to ${name}.` });
});

router.post("/office/nodes/:nodeId/mac-address", async (req, res): Promise<void> => {
  const body = valid(SaveNodeMacAddressBody.safeParse(req.body));
  const node = await findNode(String(req.params.nodeId));
  const compact = body.macAddress.trim().replace(/[:-]/g, "").toUpperCase();
  const macAddress = compact ? compact.match(/.{2}/g)!.join(":") : null;
  await db.update(posNodes).set({ macAddress }).where(eq(posNodes.id, node.id));
  await audit(String(res.locals.actor), "node-mac-address", node.id, "MAC address updated");
  res.json({ message: macAddress ? "MAC address saved." : "MAC address cleared." });
});

router.post("/office/nodes/:nodeId/code", async (req, res): Promise<void> => {
  const node = await findNode(String(req.params.nodeId));
  if (node.tokenHash) throw new Refusal("This node is already paired. Unpair it first.");
  const { code, ...pairing } = newCode();
  await db.update(posNodes).set(pairing).where(eq(posNodes.id, node.id));
  res.json({ nodeId: node.id, code, expiresAt: pairing.pairExpiresAt.toISOString() });
});

router.post("/office/nodes/:nodeId/unpair", async (req, res): Promise<void> => {
  const node = await findNode(String(req.params.nodeId));
  await db.delete(posNodes).where(eq(posNodes.id, node.id));
  await audit(String(res.locals.actor), "node-unpair", node.id, node.name);
  res.json({ message: `${node.name} unpaired.` });
});

// A unit has no staff sign-in yet when it pairs, so wrong codes are rate limited.
const misses = new Map<string, { count: number; until: number }>();
function limit(req: Request) {
  const entry = misses.get(req.ip ?? "unknown");
  if (entry && entry.count >= 8 && Date.now() < entry.until) throw new Refusal("Too many wrong codes. Wait one minute.", 429);
  if (entry && Date.now() >= entry.until) misses.delete(req.ip ?? "unknown");
}

const identity = (node: typeof posNodes.$inferSelect, storeName: string) => ({
  nodeId: node.id,
  name: node.name,
  type: node.type,
  storeName,
  ...(node.type === "terminal" ? { defaultOrderType: (node.config as { order?: string }).order ?? "Dine in" } : {}),
});

router.post("/nodes/pair", async (req, res): Promise<void> => {
  limit(req);
  const { code } = valid(PairNodeBody.safeParse(req.body));
  const hash = credentialHash(code.replace(/[^a-z0-9]/gi, ""));
  const live = and(eq(posNodes.pairCodeHash, hash), gt(posNodes.pairExpiresAt, new Date()));
  const [found] = await db.select().from(posNodes).where(live);
  if (!found) {
    const key = req.ip ?? "unknown";
    misses.set(key, { count: (misses.get(key)?.count ?? 0) + 1, until: Date.now() + 60_000 });
    throw new Refusal("That code is wrong or has expired.");
  }
  const store = await findStore(found.storeId);
  if (!store.isCurrent) throw new Refusal(`This node belongs to ${store.name}. This Bell takes orders for another store.`);
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const [node] = await db.update(posNodes)
    .set({ tokenHash: credentialHash(token), pairCodeHash: null, pairExpiresAt: null, pairedAt: now, lastSeenAt: now, ipAddress: observedIp(req) })
    .where(live)
    .returning();
  if (!node) throw new Refusal("That code was just used.");
  res.json({ token, node: identity(node, store.name) });
});

router.post("/nodes/heartbeat", async (req, res): Promise<void> => {
  const { token } = valid(NodeHeartbeatBody.safeParse(req.body));
  const ipAddress = observedIp(req);
  const [node] = await db.update(posNodes).set({ lastSeenAt: new Date(), ...(ipAddress ? { ipAddress } : {}) }).where(eq(posNodes.tokenHash, credentialHash(token))).returning();
  if (!node) throw new Refusal("This unit is no longer paired.", 404);
  res.json(identity(node, (await findStore(node.storeId)).name));
});

router.post("/nodes/announcements", async (req, res): Promise<void> => {
  const { token } = valid(GetNodeAnnouncementsBody.safeParse(req.body));
  const [node] = await db.select().from(posNodes)
    .where(eq(posNodes.tokenHash, credentialHash(token)))
    .limit(1);
  if (!node) {
    res.status(401).json({ error: "This terminal is not paired." });
    return;
  }
  if (node.type !== "terminal") {
    res.json([]);
    return;
  }
  const store = await findStore(node.storeId);
  const rows = await db.select().from(posAnnouncements)
    .where(and(eq(posAnnouncements.storeId, store.id), eq(posAnnouncements.active, true)))
    .orderBy(asc(posAnnouncements.sortOrder), asc(posAnnouncements.createdAt));
  res.json(GetNodeAnnouncementsResponse.parse(rows.map(({ id, title, message, placement }) => ({
    id, title, message, placement,
  }))));
});

type FloorRow = typeof posFloors.$inferSelect;
type TableRow = typeof posTables.$inferSelect;

/** The floor plan as the designer edits it. The revision stops one manager overwriting another. */
function planOf(floors: FloorRow[], tables: TableRow[]) {
  const plan = {
    floors: floors.map(({ id, name, elements }) => ({ id, name, elements })),
    tables: tables.filter((table) => !table.archived).map((table) => ({
      id: table.id, floorId: floors.find((floor) => floor.name === table.section)!.id, label: table.label, seats: table.capacity,
      shape: table.shape, x: table.mapX, y: table.mapY, rotation: table.rotation, reserved: table.status === "reserved",
    })),
  };
  return { revision: createHash("sha256").update(JSON.stringify(plan)).digest("hex"), ...plan };
}

router.get("/office/floor-plan", async (_req, res): Promise<void> => {
  const floors = await ensureFloors();
  res.json(planOf(floors, await db.select().from(posTables).orderBy(asc(posTables.id))));
});

router.post("/office/floor-plan", async (req, res): Promise<void> => {
  const body = valid(SaveFloorPlanBody.safeParse(req.body));
  await ensureFloors();
  const unique = (values: string[]) => new Set(values.map((value) => value.trim().toLowerCase())).size === values.length;
  if (body.floors.some((floor) => !floor.name.trim()) || !unique(body.floors.map((floor) => floor.name))) throw new Refusal("Give every floor its own name.", 400);
  if (body.tables.some((table) => !table.label.trim()) || !unique(body.tables.map((table) => table.label))) throw new Refusal("Give every table its own name.", 400);
  if (!unique(body.floors.map((floor) => floor.id)) || !unique(body.tables.map((table) => table.id))) throw new Refusal("Check the details and try again.", 400);

  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('bell-floor-plan'))`);
    const floors = await tx.select().from(posFloors).orderBy(asc(posFloors.sortOrder), asc(posFloors.name));
    const tables = await tx.select().from(posTables).orderBy(asc(posTables.id)).for("update");
    if (planOf(floors, tables).revision !== body.revision) throw new Refusal("The floor plan changed somewhere else. Discard your changes and try again.");

    const kept = new Set(body.tables.map((table) => table.id));
    const removed = tables.filter((table) => !table.archived && !kept.has(table.id));
    if (removed.length) {
      const orders = await tx.select().from(posOrders).where(inArray(posOrders.tableId, removed.map((table) => table.id)));
      const busy = removed.find((table) => orders.some((order) => order.tableId === table.id && activeStatuses.includes(order.status)));
      if (busy) throw new Refusal(`${busy.label} has an open order. Close it before removing the table.`);
      for (const table of removed) {
        if (orders.some((order) => order.tableId === table.id)) await tx.update(posTables).set({ archived: true, groupId: null }).where(eq(posTables.id, table.id));
        else await tx.delete(posTables).where(eq(posTables.id, table.id));
      }
    }

    const names = new Map<string, string>();
    for (const [sortOrder, floor] of body.floors.entries()) {
      const id = floors.some((entry) => entry.id === floor.id) ? floor.id : `floor-${randomUUID()}`;
      const row = { name: floor.name.trim(), sortOrder, elements: floor.elements as PosFloorElement[] };
      await tx.insert(posFloors).values({ id, ...row }).onConflictDoUpdate({ target: posFloors.id, set: row });
      names.set(floor.id, row.name);
    }
    const gone = floors.filter((floor) => !body.floors.some((entry) => entry.id === floor.id));
    if (gone.length) await tx.delete(posFloors).where(inArray(posFloors.id, gone.map((floor) => floor.id)));

    for (const table of body.tables) {
      const section = names.get(table.floorId);
      if (!section) throw new Refusal(`Choose a floor for ${table.label}.`, 400);
      const current = tables.find((entry) => entry.id === table.id && !entry.archived);
      const status = table.reserved ? "reserved" : current && current.status !== "reserved" ? current.status : "available";
      const row = { label: table.label.trim(), section, capacity: table.seats, shape: table.shape, mapX: table.x, mapY: table.y, rotation: table.rotation, status };
      if (current) await tx.update(posTables).set(row).where(eq(posTables.id, current.id));
      else await tx.insert(posTables).values({ id: `table-${randomUUID()}`, ...row });
    }
  });
  await audit(String(res.locals.actor), "floor-plan", "store", `${body.floors.length} floors, ${body.tables.length} tables`);
  res.json({ message: "Floor plan saved." });
});

export default router;
