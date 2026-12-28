// Pure bill-splitting arithmetic, shared so the screen and the server always agree.
export type SplitLine = { id: string; seatNumber: number; quantity: number; unitPriceCents: number; modifierPriceCents: number; status: string; taxRateBps?: number | null };
export type SplitBill = { totalCents: number; balanceCents: number; guestCount: number; equalPaid: number; paidSeats: number[]; paidItemIds: string[]; taxRateBps?: number };

// Each line weighs its price plus its tax, so checks stay right when groups are taxed differently.
const weigh = (lines: SplitLine[], storeBps = 0) => lines.reduce((sum, line) => sum + line.quantity * (line.unitPriceCents + line.modifierPriceCents) * (10_000 + (line.taxRateBps ?? storeBps)), 0);
const live = (lines: SplitLine[]) => lines.filter((line) => line.status !== "voided");

/** Seats that still owe something. Shared items are divided evenly between all seats. */
export function seatsOwing(bill: SplitBill, lines: SplitLine[]): number[] {
  const shared = live(lines).some((line) => line.seatNumber === 0);
  return Array.from({ length: bill.guestCount }, (_, index) => index + 1).filter(
    (seat) => !bill.paidSeats.includes(seat) && (shared || live(lines).some((line) => line.seatNumber === seat)),
  );
}

/** The amount for one check, including its part of any discount and tax. The last check takes the rounding. */
export function splitCents(bill: SplitBill, lines: SplitLine[], split: { kind: "equal" | "seat" | "items"; seat?: number; itemIds?: string[] }): number {
  const cents = (part: SplitLine[]) => weigh(part, bill.taxRateBps);
  const items = live(lines);
  const subtotal = cents(items);
  const share = (part: number) => Math.min(bill.balanceCents, subtotal ? Math.round((bill.totalCents * part) / subtotal) : 0);
  if (split.kind === "equal") {
    const left = bill.guestCount - bill.equalPaid;
    return left <= 1 ? bill.balanceCents : Math.ceil(bill.balanceCents / left);
  }
  if (split.kind === "seat") {
    const owing = seatsOwing(bill, lines);
    if (!split.seat || !owing.includes(split.seat)) return 0;
    if (owing.length === 1) return bill.balanceCents;
    const own = cents(items.filter((line) => line.seatNumber === split.seat));
    return share(own + cents(items.filter((line) => line.seatNumber === 0)) / bill.guestCount);
  }
  const unpaid = items.filter((line) => !bill.paidItemIds.includes(line.id));
  const chosen = unpaid.filter((line) => split.itemIds?.includes(line.id));
  if (!chosen.length || chosen.length !== split.itemIds?.length) return 0;
  return chosen.length === unpaid.length ? bill.balanceCents : share(cents(chosen));
}
