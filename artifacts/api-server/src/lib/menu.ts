import { asc, eq, sql } from "drizzle-orm";
import { db, posCategories, posMenuItems, posMenus, posProductGroups } from "@workspace/db";
import { randomUUID } from "./auth";

const DRINKS = /drink|cocktail|wine|beer|coffee|beverage/i;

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
    const categories = await tx.select().from(posCategories).orderBy(asc(posCategories.name));
    const groups = await tx.select().from(posProductGroups).orderBy(asc(posProductGroups.name));
    const items = await tx.select().from(posMenuItems).orderBy(asc(posMenuItems.category), asc(posMenuItems.name));
    if (!menus.length) menus.push(...await tx.insert(posMenus).values({ id: `menu-${randomUUID()}`, name: "Main menu" }).returning());
    if (!groups.length) groups.push(...await tx.insert(posProductGroups).values(["Drinks", "Food"].map((name) => ({ id: `group-${randomUUID()}`, name }))).returning());

    const taken = new Set(items.flatMap((item) => item.sku ?? []));
    for (const item of items) {
      if (item.archived || (item.sku && item.categoryId && item.groupId)) continue;
      let category = categories.find((entry) => entry.id === item.categoryId) ?? categories.find((entry) => !entry.parentId && entry.name === item.category);
      if (!category) {
        [category] = await tx.insert(posCategories).values({ id: `category-${randomUUID()}`, menuId: menus[0].id, name: item.category }).returning();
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
