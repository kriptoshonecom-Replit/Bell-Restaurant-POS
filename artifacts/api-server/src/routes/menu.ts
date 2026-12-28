// Menu management for business managers: menus, categories, product groups and items.
import { eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  CreateCategoryBody, CreateMenuBody, CreateMenuItemBody, CreateProductGroupBody,
  SetMenuItemActiveBody, UpdateCategoryBody, UpdateMenuBody, UpdateMenuItemBody, UpdateProductGroupBody,
} from "@workspace/api-zod";
import { db, posCategories, posMenuItems, posMenus, posProductGroups, type PosMenuModifierGroup } from "@workspace/db";
import { audit, randomUUID, Refusal, requireStaff, staffOf } from "../lib/auth";
import { ensureMenu, nextSku } from "../lib/menu";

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

router.use("/admin/menu-setup", requireStaff, (_req, res, next) => {
  if (!staffOf(res).isManager) {
    res.status(403).json({ error: "Manager account required." });
    return;
  }
  next();
});

router.get("/admin/menu-setup", async (_req, res): Promise<void> => {
  const { menus, categories, groups, items } = await ensureMenu();
  res.json({ menus, categories, groups, items });
});

router.post("/admin/menu-setup/menus", async (req, res): Promise<void> => {
  const body = valid(CreateMenuBody.safeParse(req.body));
  const { menus } = await ensureMenu();
  const id = `menu-${randomUUID()}`;
  await db.insert(posMenus).values({ id, name: named(body.name, menus, null), active: body.active, sortOrder: menus.length });
  await audit(staffOf(res).id, "menu-create", id, body.name);
  res.json({ message: "Menu added.", id });
});
router.post("/admin/menu-setup/menus/:id", async (req, res): Promise<void> => {
  const body = valid(UpdateMenuBody.safeParse(req.body));
  const { menus } = await ensureMenu();
  const menu = found(menus.find((entry) => entry.id === req.params.id));
  await db.update(posMenus).set({ name: named(body.name, menus, menu.id), active: body.active }).where(eq(posMenus.id, menu.id));
  await audit(staffOf(res).id, "menu-change", menu.id, `${body.name}${body.active ? "" : " (off)"}`);
  res.json({ message: "Menu saved.", id: menu.id });
});
router.post("/admin/menu-setup/menus/:id/delete", async (req, res): Promise<void> => {
  const { menus, categories } = await ensureMenu();
  const menu = found(menus.find((entry) => entry.id === req.params.id));
  if (menus.length < 2) throw new Refusal("Keep at least one menu.");
  if (categories.some((entry) => entry.menuId === menu.id)) throw new Refusal("Remove its categories first.");
  await db.delete(posMenus).where(eq(posMenus.id, menu.id));
  await audit(staffOf(res).id, "menu-delete", menu.id, menu.name);
  res.json({ message: "Menu removed.", id: menu.id });
});

router.post("/admin/menu-setup/categories", async (req, res): Promise<void> => {
  const body = valid(CreateCategoryBody.safeParse(req.body));
  const { menus, categories } = await ensureMenu();
  found(menus.find((entry) => entry.id === body.menuId));
  if (body.parentId && !categories.some((entry) => entry.id === body.parentId && entry.menuId === body.menuId && !entry.parentId)) throw new Refusal("Sub-categories go one level deep.", 400);
  const id = `category-${randomUUID()}`;
  const name = named(body.name, categories.filter((entry) => entry.menuId === body.menuId && entry.parentId === body.parentId), null);
  await db.insert(posCategories).values({ id, menuId: body.menuId, parentId: body.parentId, name });
  res.json({ message: `${name} added.`, id });
});
router.post("/admin/menu-setup/categories/:id", async (req, res): Promise<void> => {
  const body = valid(UpdateCategoryBody.safeParse(req.body));
  const { categories } = await ensureMenu();
  const category = found(categories.find((entry) => entry.id === req.params.id));
  const name = named(body.name, categories.filter((entry) => entry.menuId === category.menuId && entry.parentId === category.parentId), category.id);
  await db.update(posCategories).set({ name }).where(eq(posCategories.id, category.id));
  await db.update(posMenuItems).set({ category: name }).where(eq(posMenuItems.categoryId, category.id));
  res.json({ message: `${name} saved.`, id: category.id });
});
router.post("/admin/menu-setup/categories/:id/delete", async (req, res): Promise<void> => {
  const { categories, items } = await ensureMenu();
  const category = found(categories.find((entry) => entry.id === req.params.id));
  if (categories.some((entry) => entry.parentId === category.id)) throw new Refusal("Remove its sub-categories first.");
  if (items.some((item) => item.categoryId === category.id)) throw new Refusal("Move or remove its items first.");
  await db.delete(posCategories).where(eq(posCategories.id, category.id));
  res.json({ message: `${category.name} removed.`, id: category.id });
});

router.post("/admin/menu-setup/groups", async (req, res): Promise<void> => {
  const body = valid(CreateProductGroupBody.safeParse(req.body));
  const { groups } = await ensureMenu();
  const id = `group-${randomUUID()}`;
  await db.insert(posProductGroups).values({ id, name: named(body.name, groups, null), taxRateBps: body.taxRateBps });
  await audit(staffOf(res).id, "group-add", id, `${body.name} ${body.taxRateBps ?? "store rate"}`);
  res.json({ message: "Group added.", id });
});
router.post("/admin/menu-setup/groups/:id", async (req, res): Promise<void> => {
  const body = valid(UpdateProductGroupBody.safeParse(req.body));
  const { groups } = await ensureMenu();
  const group = found(groups.find((entry) => entry.id === req.params.id));
  await db.update(posProductGroups).set({ name: named(body.name, groups, group.id), taxRateBps: body.taxRateBps }).where(eq(posProductGroups.id, group.id));
  await audit(staffOf(res).id, "group-change", group.id, `${body.name} ${body.taxRateBps ?? "store rate"}`);
  res.json({ message: "Group saved.", id: group.id });
});
router.post("/admin/menu-setup/groups/:id/delete", async (req, res): Promise<void> => {
  const { groups, items } = await ensureMenu();
  const group = found(groups.find((entry) => entry.id === req.params.id));
  if (groups.length < 2) throw new Refusal("Keep at least one group.");
  if (items.some((item) => item.groupId === group.id)) throw new Refusal("Move its items to another group first.");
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

async function itemRow(input: ReturnType<typeof CreateMenuItemBody.parse>, id: string | null) {
  const { categories, groups, items } = await ensureMenu();
  if (id) found(items.find((item) => item.id === id));
  const category = found(categories.find((entry) => entry.id === input.categoryId));
  found(groups.find((entry) => entry.id === input.groupId));
  // Archived items keep their SKU, so it is never handed out twice.
  const all = await db.select().from(posMenuItems);
  const sku = input.sku.trim().toUpperCase() || nextSku(new Set(all.flatMap((item) => item.sku ?? [])));
  if (!/^[A-Z0-9._-]+$/.test(sku)) throw new Refusal("A SKU uses letters, numbers, dots, dashes or underscores.", 400);
  if (all.some((item) => item.id !== id && item.sku === sku)) throw new Refusal(`SKU ${sku} is already used.`);
  if (!input.name.trim() || !input.station.trim()) throw new Refusal("An item needs a name and a station.", 400);
  return {
    name: input.name.trim(), sku, categoryId: category.id, category: category.name, groupId: input.groupId,
    description: input.description.trim(), priceCents: input.priceCents, station: input.station.trim(),
    available: input.available, modifierGroups: checkedModifiers(input.modifierGroups),
  };
}

router.post("/admin/menu-setup/items", async (req, res): Promise<void> => {
  const row = await itemRow(valid(CreateMenuItemBody.safeParse(req.body)), null);
  const id = `item-${randomUUID()}`;
  await db.insert(posMenuItems).values({ id, ...row });
  await audit(staffOf(res).id, "menu-add", id, `${row.sku} ${row.name}`);
  res.json({ message: `${row.name} added.`, id });
});
router.post("/admin/menu-setup/items/:id", async (req, res): Promise<void> => {
  const id = String(req.params.id);
  const row = await itemRow(valid(UpdateMenuItemBody.safeParse(req.body)), id);
  await db.update(posMenuItems).set(row).where(eq(posMenuItems.id, id));
  await audit(staffOf(res).id, "menu-edit", id, `${row.sku} ${row.name} ${row.priceCents}`);
  res.json({ message: `${row.name} saved.`, id });
});
router.post("/admin/menu-setup/items/:id/active", async (req, res): Promise<void> => {
  const { active } = valid(SetMenuItemActiveBody.safeParse(req.body));
  const [item] = await db.update(posMenuItems).set({ available: active }).where(eq(posMenuItems.id, String(req.params.id))).returning();
  found(item);
  await audit(staffOf(res).id, active ? "menu-on" : "menu-off", item.id, item.name);
  res.json({ message: `${item.name} ${active ? "available" : "hidden"}.`, id: item.id });
});
router.post("/admin/menu-setup/items/:id/delete", async (req, res): Promise<void> => {
  const [item] = await db.update(posMenuItems).set({ archived: true, available: false }).where(eq(posMenuItems.id, String(req.params.id))).returning();
  found(item);
  await audit(staffOf(res).id, "menu-remove", item.id, item.name);
  res.json({ message: `${item.name} removed.`, id: item.id });
});

export default router;
