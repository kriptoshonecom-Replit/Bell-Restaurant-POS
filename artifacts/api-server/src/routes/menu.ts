// Menu management for business managers: menus, categories, product groups and items.
import { eq } from "drizzle-orm";
import { Router, type IRouter, type Response } from "express";
import {
  CreateCategoryBody, CreateMenuBody, CreateMenuItemBody, CreateProductGroupBody,
  ReorderMenuCategoriesBody, SetMenuItemActiveBody, UpdateCategoryBody, UpdateMenuBody, UpdateMenuItemBody, UpdateProductGroupBody,
} from "@workspace/api-zod";
import { db, posCategories, posMenuItems, posMenus, posProductGroups, posStores, type PosMenuModifierGroup } from "@workspace/db";
import { audit, isAdmin, randomUUID, Refusal, requireManagerTools, requireStaff, staffOf } from "../lib/auth";
import { bannerMenu, nextSku, storeMenu } from "../lib/menu";

const router: IRouter = Router();

const valid = <T>(result: { success: boolean; data?: T }): T => {
  if (!result.success) throw new Refusal("Check the details and try again.", 400);
  return result.data as T;
};
const named = (name: string, others: { id: string; name: string }[], id: string | null) => {
  const clean = name.trim();
  if (!clean) throw new Refusal("Give it a name.", 400);
  if (others.some((other) => other.id !== id && other.name.toLowerCase() === clean.toLowerCase())) throw new Refusal(`${clean} already exists.`);
  return clean;
};
const found = <T>(entry: T | undefined): T => {
  if (!entry) throw new Refusal("That no longer exists. Reload the page.", 404);
  return entry;
};

// The Bell administrator edits a banner's shared menus; a business manager edits the store's.
router.use("/admin/menu-setup", (req, res, next) => {
  const banner = req.header("x-bell-banner");
  if (banner && isAdmin(req)) {
    res.locals.banner = banner;
    res.locals.actor = "bell-admin";
    next();
    return;
  }
  void requireStaff(req, res, () => requireManagerTools(req, res, () => {
    res.locals.actor = staffOf(res).id;
    next();
  }));
});

type Scope = Awaited<ReturnType<typeof bannerMenu>> & Partial<Awaited<ReturnType<typeof storeMenu>>>;
const scoped = (res: Response): Promise<Scope> => (res.locals.banner ? bannerMenu(String(res.locals.banner)) : storeMenu());
const actorOf = (res: Response) => String(res.locals.actor);
const LOCKED = "This belongs to the banner's menu. It is changed in the back office.";
/** Stores may not change the shape of a banner menu. */
const ownMenu = (setup: Scope, res: Response, menuId: string | undefined) => {
  if (!res.locals.banner && setup.menus.some((menu) => menu.id === menuId && menu.shared)) throw new Refusal(LOCKED, 403);
};

/** A store's change to a banner item: price and availability only, and only with permission. */
async function override(setup: Scope, res: Response, id: string, change: { priceCents?: number; available?: boolean }): Promise<boolean> {
  const item = setup.items.find((entry) => entry.id === id);
  if (res.locals.banner || !item || !setup.sharedCategories?.has(item.categoryId!)) return false;
  if (!setup.editable) throw new Refusal("The banner does not let this store change its menu items.", 403);
  const next = { priceCents: item.priceCents, available: item.available, ...change };
  await db.update(posStores).set({ menuOverrides: { ...setup.store!.menuOverrides, [id]: next } }).where(eq(posStores.id, setup.store!.id));
  await audit(actorOf(res), "menu-override", id, `${item.name} ${next.priceCents} ${next.available ? "on" : "off"}`);
  return true;
}

router.get("/admin/menu-setup", async (_req, res): Promise<void> => {
  const { menus, categories, groups, items, editable } = await scoped(res);
  res.json({ menus, categories, groups, items, editable: editable ?? true });
});

router.post("/admin/menu-setup/menus", async (req, res): Promise<void> => {
  const body = valid(CreateMenuBody.safeParse(req.body));
  const { menus } = await scoped(res);
  const id = `menu-${randomUUID()}`;
  await db.insert(posMenus).values({ id, name: named(body.name, menus, null), active: body.active, sortOrder: menus.length, bannerId: res.locals.banner ?? null });
  await audit(actorOf(res), "menu-create", id, body.name);
  res.json({ message: "Menu added.", id });
});
router.post("/admin/menu-setup/menus/:id", async (req, res): Promise<void> => {
  const body = valid(UpdateMenuBody.safeParse(req.body));
  const setup = await scoped(res);
  const { menus } = setup;
  const menu = found(menus.find((entry) => entry.id === req.params.id));
  ownMenu(setup, res, menu.id);
  await db.update(posMenus).set({ name: named(body.name, menus, menu.id), active: body.active }).where(eq(posMenus.id, menu.id));
  await audit(actorOf(res), "menu-change", menu.id, `${body.name}${body.active ? "" : " (off)"}`);
  res.json({ message: "Menu saved.", id: menu.id });
});
router.post("/admin/menu-setup/menus/:id/delete", async (req, res): Promise<void> => {
  const setup = await scoped(res);
  const { menus, categories } = setup;
  const menu = found(menus.find((entry) => entry.id === req.params.id));
  ownMenu(setup, res, menu.id);
  if (!res.locals.banner && menus.length < 2) throw new Refusal("Keep at least one menu.");
  if (categories.some((entry) => entry.menuId === menu.id)) throw new Refusal("Remove its categories first.");
  await db.delete(posMenus).where(eq(posMenus.id, menu.id));
  await audit(actorOf(res), "menu-delete", menu.id, menu.name);
  res.json({ message: "Menu removed.", id: menu.id });
});

router.post("/admin/menu-setup/categories", async (req, res): Promise<void> => {
  const body = valid(CreateCategoryBody.safeParse(req.body));
  const setup = await scoped(res);
  const { menus, categories } = setup;
  found(menus.find((entry) => entry.id === body.menuId));
  ownMenu(setup, res, body.menuId);
  if (body.parentId && !categories.some((entry) => entry.id === body.parentId && entry.menuId === body.menuId && !entry.parentId)) throw new Refusal("Sub-categories go one level deep.", 400);
  const id = `category-${randomUUID()}`;
  const name = named(body.name, categories.filter((entry) => entry.menuId === body.menuId && entry.parentId === body.parentId), null);
  const sortOrder = categories
    .filter((entry) => entry.menuId === body.menuId && entry.parentId === body.parentId)
    .reduce((highest, entry) => Math.max(highest, entry.sortOrder), -1) + 1;
  await db.insert(posCategories).values({ id, menuId: body.menuId, parentId: body.parentId, name, sortOrder });
  res.json({ message: `${name} added.`, id });
});
router.post("/admin/menu-setup/categories/reorder", async (req, res): Promise<void> => {
  const body = valid(ReorderMenuCategoriesBody.safeParse(req.body));
  const setup = await scoped(res);
  found(setup.menus.find((entry) => entry.id === body.menuId));
  ownMenu(setup, res, body.menuId);
  if (body.parentId && !setup.categories.some((entry) => entry.id === body.parentId && entry.menuId === body.menuId && !entry.parentId)) {
    throw new Refusal("Sub-categories must belong to a top-level category.", 400);
  }
  const siblings = setup.categories
    .filter((entry) => entry.menuId === body.menuId && entry.parentId === body.parentId)
    .map((entry) => entry.id);
  if (new Set(body.categoryIds).size !== body.categoryIds.length ||
      body.categoryIds.length !== siblings.length ||
      body.categoryIds.some((id) => !siblings.includes(id))) {
    throw new Refusal("Reload the menu and try reordering these categories again.", 400);
  }
  await db.transaction(async (tx) => {
    for (const [sortOrder, id] of body.categoryIds.entries()) {
      await tx.update(posCategories).set({ sortOrder }).where(eq(posCategories.id, id));
    }
  });
  await audit(actorOf(res), "menu-category-reorder", body.menuId, `${body.parentId ?? "top-level"}: ${body.categoryIds.join(",")}`);
  res.json({ message: "Category order saved.", id: body.menuId });
});
router.post("/admin/menu-setup/categories/:id", async (req, res): Promise<void> => {
  const body = valid(UpdateCategoryBody.safeParse(req.body));
  const setup = await scoped(res);
  const { categories } = setup;
  const category = found(categories.find((entry) => entry.id === req.params.id));
  ownMenu(setup, res, category.menuId);
  const name = named(body.name, categories.filter((entry) => entry.menuId === category.menuId && entry.parentId === category.parentId), category.id);
  await db.update(posCategories).set({ name }).where(eq(posCategories.id, category.id));
  await db.update(posMenuItems).set({ category: name }).where(eq(posMenuItems.categoryId, category.id));
  res.json({ message: `${name} saved.`, id: category.id });
});
router.post("/admin/menu-setup/categories/:id/delete", async (req, res): Promise<void> => {
  const setup = await scoped(res);
  const { categories, items } = setup;
  const category = found(categories.find((entry) => entry.id === req.params.id));
  ownMenu(setup, res, category.menuId);
  if (categories.some((entry) => entry.parentId === category.id)) throw new Refusal("Remove its sub-categories first.");
  if (items.some((item) => item.categoryId === category.id)) throw new Refusal("Move or remove its items first.");
  await db.delete(posCategories).where(eq(posCategories.id, category.id));
  res.json({ message: `${category.name} removed.`, id: category.id });
});

router.post("/admin/menu-setup/groups", async (req, res): Promise<void> => {
  const body = valid(CreateProductGroupBody.safeParse(req.body));
  const { groups } = await scoped(res);
  const id = `group-${randomUUID()}`;
  await db.insert(posProductGroups).values({ id, name: named(body.name, groups, null), taxRateBps: body.taxRateBps });
  await audit(actorOf(res), "group-add", id, `${body.name} ${body.taxRateBps ?? "store rate"}`);
  res.json({ message: "Group added.", id });
});
router.post("/admin/menu-setup/groups/:id", async (req, res): Promise<void> => {
  const body = valid(UpdateProductGroupBody.safeParse(req.body));
  const { groups } = await scoped(res);
  const group = found(groups.find((entry) => entry.id === req.params.id));
  await db.update(posProductGroups).set({ name: named(body.name, groups, group.id), taxRateBps: body.taxRateBps }).where(eq(posProductGroups.id, group.id));
  await audit(actorOf(res), "group-change", group.id, `${body.name} ${body.taxRateBps ?? "store rate"}`);
  res.json({ message: "Group saved.", id: group.id });
});
router.post("/admin/menu-setup/groups/:id/delete", async (req, res): Promise<void> => {
  const { groups, items } = await scoped(res);
  const group = found(groups.find((entry) => entry.id === req.params.id));
  if (groups.length < 2) throw new Refusal("Keep at least one group.");
  if (items.some((item) => item.groupId === group.id) || (await db.select().from(posMenuItems).where(eq(posMenuItems.groupId, group.id))).some((item) => !item.archived)) throw new Refusal("Move its items to another group first.");
  await db.delete(posProductGroups).where(eq(posProductGroups.id, group.id));
  res.json({ message: "Group removed.", id: group.id });
});

function checkedModifiers(groups: PosMenuModifierGroup[]): PosMenuModifierGroup[] {
  const unique = (values: string[]) => new Set(values).size === values.length;
  if (!unique(groups.map((group) => group.id)) || groups.some((group) =>
    !group.name.trim() || !group.options.length || !unique(group.options.map((option) => option.id)) || group.options.some((option) => !option.name.trim()) ||
    (group.defaultOptionId && !group.options.some((option) => option.id === group.defaultOptionId)))) {
    throw new Refusal("Every modifier group needs a name and named options.", 400);
  }
  return groups;
}

async function itemRow(res: Response, input: ReturnType<typeof CreateMenuItemBody.parse>, id: string | null) {
  const setup = await scoped(res);
  const { categories, groups, items } = setup;
  const existing = id ? found(items.find((item) => item.id === id)) : undefined;
  const category = found(categories.find((entry) => entry.id === input.categoryId));
  ownMenu(setup, res, category.menuId);
  found(groups.find((entry) => entry.id === input.groupId));
  // Archived items keep their SKU, so it is never handed out twice.
  const all = await db.select().from(posMenuItems);
  const sku = input.sku.trim().toUpperCase() || nextSku(new Set(all.flatMap((item) => item.sku ?? [])));
  if (!/^[A-Z0-9._-]+$/.test(sku)) throw new Refusal("A SKU uses letters, numbers, dots, dashes or underscores.", 400);
  if (all.some((item) => item.id !== id && item.sku === sku)) throw new Refusal(`SKU ${sku} is already used.`);
  if (!input.name.trim() || !input.station.trim()) throw new Refusal("An item needs a name and a station.", 400);
  const imageUrl = input.imageUrl === undefined ? existing?.imageUrl ?? null : input.imageUrl;
  if (imageUrl !== null && !/^menu\/[a-z0-9-]+\.jpg$|^\/objects\/uploads\/[a-f0-9-]{36}$/.test(imageUrl)) {
    throw new Refusal("Choose a JPEG uploaded for this menu item.", 400);
  }
  return {
    name: input.name.trim(), sku, categoryId: category.id, category: category.name, groupId: input.groupId,
    description: input.description.trim(), priceCents: input.priceCents, station: input.station.trim(),
    available: input.available, modifierGroups: checkedModifiers(input.modifierGroups),
    imageUrl,
  };
}

router.post("/admin/menu-setup/items", async (req, res): Promise<void> => {
  const row = await itemRow(res, valid(CreateMenuItemBody.safeParse(req.body)), null);
  const id = `item-${randomUUID()}`;
  await db.insert(posMenuItems).values({ id, ...row });
  await audit(actorOf(res), "menu-add", id, `${row.sku} ${row.name}`);
  res.json({ message: `${row.name} added.`, id });
});
router.post("/admin/menu-setup/items/:id", async (req, res): Promise<void> => {
  const id = String(req.params.id);
  const input = valid(UpdateMenuItemBody.safeParse(req.body));
  if (await override(await scoped(res), res, id, { priceCents: input.priceCents, available: input.available })) {
    res.json({ message: "Price and availability saved for this store.", id });
    return;
  }
  const row = await itemRow(res, input, id);
  await db.update(posMenuItems).set(row).where(eq(posMenuItems.id, id));
  await audit(actorOf(res), "menu-edit", id, `${row.sku} ${row.name} ${row.priceCents}`);
  res.json({ message: `${row.name} saved.`, id });
});
router.post("/admin/menu-setup/items/:id/active", async (req, res): Promise<void> => {
  const { active } = valid(SetMenuItemActiveBody.safeParse(req.body));
  const setup = await scoped(res);
  const current = found(setup.items.find((entry) => entry.id === req.params.id));
  if (await override(setup, res, current.id, { available: active })) {
    res.json({ message: `${current.name} ${active ? "available" : "hidden"} in this store.`, id: current.id });
    return;
  }
  const [item] = await db.update(posMenuItems).set({ available: active }).where(eq(posMenuItems.id, current.id)).returning();
  await audit(staffOf(res).id, active ? "menu-on" : "menu-off", item.id, item.name);
  res.json({ message: `${item.name} ${active ? "available" : "hidden"}.`, id: item.id });
});
router.post("/admin/menu-setup/items/:id/delete", async (req, res): Promise<void> => {
  const setup = await scoped(res);
  const current = found(setup.items.find((entry) => entry.id === req.params.id));
  ownMenu(setup, res, setup.categories.find((entry) => entry.id === current.categoryId)?.menuId);
  const [item] = await db.update(posMenuItems).set({ archived: true, available: false }).where(eq(posMenuItems.id, current.id)).returning();
  await audit(actorOf(res), "menu-remove", item.id, item.name);
  res.json({ message: `${item.name} removed.`, id: item.id });
});

export default router;
