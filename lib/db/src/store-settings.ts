/** Store settings shared by the API and the back office. Banner values are fixed until a banner page exists. */
export type Hours = { open: string; close: string; closed: boolean };
export type Area = { on: boolean; order: string };
export type SettingValue = string | boolean | Hours | Area;
export type Locals = Record<string, SettingValue>;
export type SettingDef = {
  id: string;
  section: string;
  label: string;
  help?: string;
  kind: "text" | "percent" | "tips" | "select" | "toggle" | "hours" | "area";
  /** null means the banner has no value, so the store always sets its own */
  banner: SettingValue | null;
  locked?: boolean;
  options?: string[];
};

export const ORDER_TYPES = ["Dine in", "Quick service", "Takeaway"];
export const TIMES = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const hours = (open: string, close: string): Hours => ({ open, close, closed: false });

export const SETTINGS: SettingDef[] = [
  { id: "name", section: "Details", label: "Store name", kind: "text", banner: null },
  { id: "address", section: "Details", label: "Address", help: "Printed on receipts", kind: "text", banner: null },
  { id: "phone", section: "Details", label: "Phone", kind: "text", banner: null },
  { id: "currency", section: "Details", label: "Currency", kind: "text", banner: "US dollar (USD)", locked: true },
  { id: "footer", section: "Details", label: "Receipt message", kind: "text", banner: "Thanks for eating with us" },
  { id: "h-week", section: "Opening hours", label: "Monday to Thursday", kind: "hours", banner: hours("11:00", "22:00") },
  { id: "h-fri", section: "Opening hours", label: "Friday", kind: "hours", banner: hours("11:00", "23:00") },
  { id: "h-sat", section: "Opening hours", label: "Saturday", kind: "hours", banner: hours("10:00", "23:00") },
  { id: "h-sun", section: "Opening hours", label: "Sunday", kind: "hours", banner: hours("10:00", "21:00") },
  { id: "day-end", section: "Business day", label: "Business day ends at", help: "Later sales count toward the next day", kind: "select", banner: "04:00", options: TIMES.slice(0, 13) },
  { id: "day-open", section: "Business day", label: "Orders still open", help: "What happens at business day end", kind: "select", banner: "Block end of day", locked: true },
  { id: "tax-rate", section: "Tax", label: "Sales tax rate", kind: "percent", banner: "8.25" },
  { id: "tax-incl", section: "Tax", label: "Menu prices include tax", kind: "toggle", banner: false, locked: true },
  { id: "tax-away", section: "Tax", label: "Tax takeaway orders", kind: "toggle", banner: true },
  { id: "sc-on", section: "Service charge", label: "Add a service charge", kind: "toggle", banner: true },
  { id: "sc-rate", section: "Service charge", label: "Service charge rate", kind: "percent", banner: "18" },
  { id: "sc-party", section: "Service charge", label: "Applies to", kind: "select", banner: "Parties of 6 or more", options: ["Every dine-in order", "Parties of 6 or more", "Parties of 8 or more", "Parties of 10 or more"] },
  { id: "sc-tax", section: "Service charge", label: "Tax the service charge", kind: "toggle", banner: true, locked: true },
  { id: "tip-on", section: "Tips", label: "Ask for a tip on card payments", kind: "toggle", banner: true },
  { id: "tip-set", section: "Tips", label: "Suggested tips", help: "Up to four percentages, separated by commas", kind: "tips", banner: "15%, 18%, 20%" },
  { id: "tip-base", section: "Tips", label: "Work out tips on", kind: "select", banner: "Subtotal before tax", locked: true },
  { id: "area:Dining room", section: "Service areas", label: "Dining room", kind: "area", banner: { on: true, order: "Dine in" } },
  { id: "area:Bar", section: "Service areas", label: "Bar", kind: "area", banner: { on: true, order: "Quick service" } },
  { id: "area:Takeaway", section: "Service areas", label: "Takeaway", kind: "area", banner: { on: true, order: "Takeaway" } },
];

export const defaultArea = (name: string): Area => ({ on: true, order: name === "Bar" ? "Quick service" : name === "Takeaway" ? "Takeaway" : "Dine in" });

/** "12, 17.5%, 22" as numbers, or nothing when it is not a valid list. */
export function tipChoices(value: unknown): number[] {
  const parts = typeof value === "string" ? value.split(",").map((part) => part.trim()) : [];
  const ok = parts.length <= 4 && parts.every((part) => /^\d{1,3}(\.\d{1,2})?\s*%?$/.test(part) && parseFloat(part) >= 1 && parseFloat(part) <= 100);
  return ok ? [...new Set(parts.map(parseFloat))] : [];
}

/** Why a value cannot be saved, or null when it can. */
export function problem(def: Pick<SettingDef, "kind" | "label" | "options">, value: unknown): string | null {
  const v = value as never;
  const bad = `${def.label} has an invalid value`;
  if (def.kind === "toggle") return typeof value === "boolean" ? null : bad;
  if (def.kind === "area") return typeof (v as Area | null)?.on === "boolean" && ORDER_TYPES.includes((v as Area).order) ? null : bad;
  if (def.kind === "hours") {
    const h = v as Hours | null;
    return h && typeof h.closed === "boolean" && TIMES.includes(h.open) && TIMES.includes(h.close) ? null : bad;
  }
  if (typeof value !== "string") return bad;
  if (def.kind === "tips") return tipChoices(value).length ? null : "Enter up to four percentages from 1 to 100, for example 12, 17.5, 22";
  if (def.kind === "select") return def.options?.includes(value) ? null : bad;
  if (def.kind === "percent") return /^\d+(\.\d{1,2})?$/.test(value) && Number(value) <= 40 ? null : "Enter a number from 0 to 40";
  if (!value.trim()) return `${def.label} can't be empty`;
  return value.length <= 160 ? null : `${def.label} is too long`;
}
