export type WebPickupStatus =
  | "received"
  | "preparing"
  | "ready"
  | "picked_up"
  | "payment_pending"
  | "complete"
  | "not_applicable";

type PickupLine = { status: string; readyAt: Date | null; pickedUpAt: Date | null };

export function webPickupStatus(order: { source: string | null; status: string }, lines: PickupLine[]): WebPickupStatus {
  if (order.source !== "web") return "not_applicable";
  if (order.status === "payment_pending") return "payment_pending";
  if (lines.length > 0 && lines.every((line) => line.pickedUpAt)) return "picked_up";
  if (lines.length > 0 && lines.every((line) => line.readyAt)) return "ready";
  if (order.status === "sent" || lines.some((line) => line.status === "sent")) return "preparing";
  if (order.status === "open") return "received";
  return "complete";
}
