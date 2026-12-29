import { asc, eq, sql } from "drizzle-orm";
import { db, posBanners, posCategories, posMenuItems, posMenus, posProductGroups, posStores } from "@workspace/db";
import { randomUUID } from "./auth";

const DRINKS = /drink|cocktail|wine|beer|coffee|beverage/i;
const DEFAULT_IMAGES: Record<string, string> = {
  "item-lager": "menu/item-lager.jpg",
  "item-espresso": "menu/item-espresso.jpg",
  "item-negroni": "menu/item-negroni.jpg",
  "item-cheesecake": "menu/item-cheesecake.jpg",
  "item-panna-cotta": "menu/item-panna-cotta.jpg",
  "item-cappuccino": "menu/item-cappuccino.jpg",
  "item-lemonade": "menu/item-lemonade.jpg",
  "item-soda": "menu/item-soda.jpg",
  "item-sparkling": "menu/item-sparkling.jpg",
  "item-ribeye": "menu/item-ribeye.jpg",
  "item-chicken": "menu/item-chicken.jpg",
  "item-salmon": "menu/item-salmon.jpg",
  "item-risotto": "menu/item-risotto.jpg",
  "item-pasta": "menu/item-pasta.jpg",
  "item-lasagna": "menu/item-lasagna.jpg",
  "item-carbonara": "menu/item-carbonara.jpg",
  "item-garden-salad": "menu/item-garden-salad.jpg",
  "item-caesar": "menu/item-caesar.jpg",
  "item-mash": "menu/item-mash.jpg",
  "item-fries": "menu/item-fries.jpg",
  "item-side-salad": "menu/item-side-salad.jpg",
  "item-soup": "menu/item-soup.jpg",
  "item-meatballs": "menu/item-meatballs.jpg",
  "item-burrata": "menu/item-burrata.jpg",
  "item-calamari": "menu/item-calamari.jpg",
  "item-sourdough": "menu/item-sourdough.jpg",
  "item-house-white": "menu/item-house-white.jpg",
};

export function nextSku(taken: Set<string>): string {
  let n = 1;
  let sku = "";
  do sku = `SKU-${String(n++).padStart(4, "0")}`;
  while (taken.has(sku));
  taken.add(sku);
  return sku;
}

/** Every item has a menu category, a product group and a SKU; older items get them here. */
export async function ensureMenu() {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('bell-menu'))`);
    const menus = await tx.select().from(posMenus).orderBy(asc(posMenus.sortOrder), asc(posMenus.name));
    const categories = await tx.select().from(posCategories)
      .orderBy(asc(posCategories.menuId), asc(posCategories.sortOrder), asc(posCategories.name));
    const groups = await tx.select().from(posProductGroups).orderBy(asc(posProductGroups.name));
    const items = await tx.select().from(posMenuItems).orderBy(asc(posMenuItems.category), asc(posMenuItems.name));
    if (!menus.length) menus.push(...await tx.insert(posMenus).values({ id: `menu-${randomUUID()}`, name: "Main menu" }).returning());
    if (!groups.length) groups.push(...await tx.insert(posProductGroups).values(["Drinks", "Food"].map((name) => ({ id: `group-${randomUUID()}`, name }))).returning());

    const taken = new Set(items.flatMap((item) => item.sku ?? []));
    for (const item of items) {
      if (!item.imageUrl && DEFAULT_IMAGES[item.id]) {
        item.imageUrl = DEFAULT_IMAGES[item.id];
        await tx.update(posMenuItems).set({ imageUrl: item.imageUrl }).where(eq(posMenuItems.id, item.id));
      }
      if (item.archived || (item.sku && item.categoryId && item.groupId)) continue;
      let category = categories.find((entry) => entry.id === item.categoryId) ?? categories.find((entry) => entry.name === item.category);
      if (!category) {
        [category] = await tx.insert(posCategories).values({ id: `category-${randomUUID()}`, menuId: (menus.find((entry) => !entry.bannerId) ?? menus[0]).id, name: item.category }).returning();
        categories.push(category);
      }
      const group = groups.find((entry) => entry.name === (DRINKS.test(item.category) ? "Drinks" : "Food")) ?? groups[0];
      item.sku ||= nextSku(taken);
      item.categoryId = category.id;
      item.groupId ||= group.id;
      await tx.update(posMenuItems).set({ sku: item.sku, categoryId: item.categoryId, groupId: item.groupId }).where(eq(posMenuItems.id, item.id));
    }
    return { menus, categories, groups, items: items.filter((item) => !item.archived) };
  });
}

/** The menus one set of screens may see, with their categories and items. */
function only(all: Awaited<ReturnType<typeof ensureMenu>>, keep: (bannerId: string | null) => boolean) {
  const menus = all.menus.filter((menu) => keep(menu.bannerId)).map((menu) => ({ ...menu, shared: Boolean(menu.bannerId) }));
  const categories = all.categories
    .filter((category) => menus.some((menu) => menu.id === category.menuId))
    .map(({ parentId: _legacyParentId, ...category }) => category);
  const items = all.items.filter((item) => categories.some((category) => category.id === item.categoryId));
  return { menus, categories, groups: all.groups, items };
}

// In the back office these are the banner's own menus, so nothing is "shared" there.
export async function bannerMenu(bannerId: string) {
  const menu = only(await ensureMenu(), (id) => id === bannerId);
  return { ...menu, menus: menu.menus.map((entry) => ({ ...entry, shared: false })) };
}

/** This Bell's store: its own menus and its banner's, with the store's permitted price changes. */
export async function storeMenu() {
  const all = await ensureMenu();
  const [store] = await db.select().from(posStores).where(eq(posStores.isCurrent, true));
  const [banner] = store ? await db.select().from(posBanners).where(eq(posBanners.id, store.bannerId)) : [];
  const menu = only(all, (id) => !id || id === banner?.id);
  const editable = Boolean(banner?.allow.menu);
  const shared = new Set(menu.categories.filter((category) => menu.menus.some((entry) => entry.shared && entry.id === category.menuId)).map((category) => category.id));
  // Without permission the banner's values apply; the store's are kept for if it returns.
  const items = menu.items.map((item) => ({ ...item, ...(editable && shared.has(item.categoryId!) ? store!.menuOverrides[item.id] : {}) }));
  return { ...menu, items, editable, sharedCategories: shared, store };
}

/** Menu sources an administrator can assign to a particular store. */
export async function menuOptionsForStore(store: Pick<typeof posStores.$inferSelect, "bannerId" | "isCurrent">) {
  const all = await ensureMenu();
  return all.menus
    .filter((menu) => menu.bannerId === store.bannerId || (store.isCurrent && menu.bannerId === null))
    .map((menu) => ({
      id: menu.id,
      name: menu.name,
      active: menu.active,
      source: menu.bannerId === null ? "store" as const : "banner" as const,
    }));
}

/** Main POS menu data is restricted by the store's optional menu assignment. */
export async function storePosMenu() {
  const setup = await storeMenu();
  const assigned = setup.store?.posMenuIds;
  const menus = setup.menus.filter((menu) => menu.active && (assigned == null || assigned.includes(menu.id)));
  const menuIds = new Set(menus.map((menu) => menu.id));
  const categories = setup.categories.filter((category) => menuIds.has(category.menuId));
  const categoryIds = new Set(categories.map((category) => category.id));
  return {
    ...setup,
    menus,
    categories,
    items: setup.items.filter((item) => item.categoryId && categoryIds.has(item.categoryId)),
    sharedCategories: new Set([...setup.sharedCategories].filter((categoryId) => categoryIds.has(categoryId))),
  };
}

/** Ids of the menus online guests see: the manager's choice among the active ones, or all of them. */
export function onlineMenuIds(setup: Awaited<ReturnType<typeof storeMenu>>): Set<string> {
  const chosen = setup.store?.web.menuIds ?? [];
  return new Set(setup.menus.filter((menu) => menu.active && (!chosen.length || chosen.includes(menu.id))).map((menu) => menu.id));
}

/** The item as this store sells it, or nothing when it is hidden or not on its menus. */
export const sellable = async (id: string) => (await storePosMenu()).items.find((item) => item.id === id && item.available);
