import { eq } from "drizzle-orm";
import { db, posBanners, posStores } from "@workspace/db";
import { SETTINGS, tipChoices } from "@workspace/db/store-settings";

export type Look = { primary?: string | null; base?: string | null; logo?: string | null };

export async function currentStore() {
  return (await db.select().from(posStores).where(eq(posStores.isCurrent, true)))[0];
}

export async function bannerOf(store: typeof posStores.$inferSelect | undefined) {
  return store ? (await db.select().from(posBanners).where(eq(posBanners.id, store.bannerId)))[0] : undefined;
}

export const currentBanner = async () => bannerOf(await currentStore());

/** The suggested tips at checkout: the store's own, else the banner's, else Bell's. */
export async function currentTipChoices(): Promise<number[]> {
  const store = await currentStore();
  const banner = await bannerOf(store);
  return tipChoices(store?.settings["tip-set"] ?? banner?.settings["tip-set"] ?? SETTINGS.find((def) => def.id === "tip-set")!.banner);
}

const full = (look: Look = {}) => ({ primary: look.primary ?? null, base: look.base ?? null, logo: look.logo ?? null });

/** A banner look is shared by default; a store changes it only with permission. */
export function lookOf(store?: typeof posStores.$inferSelect, banner?: typeof posBanners.$inferSelect) {
  const own = full(store?.brand);
  const inherited = full(banner?.brand);
  const locked = !banner?.allow.look && Object.values(inherited).some(Boolean);
  const effective = locked ? inherited : { primary: own.primary ?? inherited.primary, base: own.base ?? inherited.base, logo: own.logo ?? inherited.logo };
  return { own, inherited, locked, effective };
}
