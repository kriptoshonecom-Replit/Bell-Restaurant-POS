import { defaultArea, ORDER_TYPES, SETTINGS, type Area } from "@workspace/db/store-settings";
import { bannerOf, currentStore } from "./banner";

export type ServiceArea = { name: string; on: boolean; order: string };
export type QuickOrderType = "Quick service" | "Takeaway";
export type QuickOrderMode = "quick_service" | "takeaway";

/** Resolve each store's local overrides over the banner's service-area defaults. */
export function effectiveServiceAreas(settings: Record<string, unknown>): ServiceArea[] {
  const names = new Set(SETTINGS.filter((def) => def.kind === "area").map((def) => def.label));
  for (const key of Object.keys(settings)) if (key.startsWith("area:") && key.length > 5) names.add(key.slice(5));
  return [...names].map((name) => {
    const value = settings[`area:${name}`];
    const configured = typeof value === "object" && value !== null ? value as Partial<Area> : {};
    const fallback = defaultArea(name);
    return {
      name,
      on: typeof configured.on === "boolean" ? configured.on : true,
      order: typeof configured.order === "string" && ORDER_TYPES.includes(configured.order) ? configured.order : fallback.order,
    };
  });
}

/** Keep POS order types tied to the service areas declared at banner level. */
export function bannerDefinedServiceAreas(settings: Record<string, unknown>): ServiceArea[] {
  const bannerNames = new Set(SETTINGS.filter((def) => def.kind === "area").map((def) => def.label));
  return effectiveServiceAreas(settings).filter((area) => bannerNames.has(area.name));
}

export const enabledQuickOrderTypes = (areas: ServiceArea[]): QuickOrderType[] =>
  [...new Set(areas.filter((area) => area.on && (area.order === "Quick service" || area.order === "Takeaway")).map((area) => area.order as QuickOrderType))];

export async function currentQuickOrderModes(): Promise<QuickOrderMode[]> {
  const store = await currentStore();
  const banner = await bannerOf(store);
  const areas = bannerDefinedServiceAreas({ ...(banner?.settings ?? {}), ...(store?.settings ?? {}) });
  return enabledQuickOrderTypes(areas).map((order) => order === "Quick service" ? "quick_service" : "takeaway");
}
