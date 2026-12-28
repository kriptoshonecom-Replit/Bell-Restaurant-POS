export type Money = { cashCents: number; cardCents: number; tipCents: number; salesCents: number; payments: number };

/** One sales report, end-of-day settlement or shift statement. */
export type ReportData = {
  from: string;
  to: string;
  /** Set when the report covers one person only. */
  staffName: string | null;
  generatedBy: string;
  totals: Money & { checksClosed: number; grossCents: number; discountCents: number; taxCents: number; itemsSold: number };
  staff: (Money & { name: string })[];
  items: { name: string; quantity: number; cents: number }[];
  payments: { at: string; label: string; staff: string; tender: string; provider: string; cents: number; tipCents: number }[];
  adjustments: { at: string; kind: string; detail: string; approvedBy: string }[];
  /** Open tables at the time of the report, or closed unpaid by end of day. */
  unpaid: { label: string; staff: string; cents: number }[];
  notes: string[];
  /** Who is clocked in, so end of day can say who it will clock out. */
  onShift?: string[];
};
