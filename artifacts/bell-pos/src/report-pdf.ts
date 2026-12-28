import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ReportData } from '@workspace/db/report';
import { money } from '@/session';

export const sections = { summary: 'Summary', staff: 'By salesperson', items: 'Items sold', payments: 'Payments', adjustments: 'Voids, discounts & tip changes', unpaid: 'Unpaid tables' };
export type Section = keyof typeof sections;
export const allSections = Object.keys(sections) as Section[];

export const summaryRows = ({ totals }: ReportData): [string, string][] => [
  ['Payments received (incl. tax)', money(totals.salesCents)],
  ['Cash', money(totals.cashCents)],
  ['Card', money(totals.cardCents)],
  // Early test payments have no tender recorded; show them so the total adds up.
  ...(totals.salesCents > totals.cashCents + totals.cardCents ? [['Tender not recorded', money(totals.salesCents - totals.cashCents - totals.cardCents)] as [string, string]] : []),
  ['Tips', money(totals.tipCents)],
  ['Number of payments', String(totals.payments)],
  ['Checks closed', String(totals.checksClosed)],
  ['Items sold', String(totals.itemsSold)],
  ['Item sales on closed checks', money(totals.grossCents)],
  ['Discounts', money(totals.discountCents)],
  ['Tax', money(totals.taxCents)],
];

const time = (iso: string) => new Date(iso).toLocaleString();

export function downloadReport(name: string, data: ReportData, chosen: Section[] = allSections) {
  const pdf = new jsPDF();
  pdf.setFontSize(18);
  pdf.text(`Bell - ${name}`, 14, 18);
  pdf.setFontSize(9);
  const period = new Date(data.from).getTime() === 0 ? `Up to ${time(data.to)}` : `${time(data.from)} to ${time(data.to)}`;
  const intro = [period, data.staffName ? `Salesperson: ${data.staffName}` : 'All staff', `Prepared by ${data.generatedBy}`, ...data.notes];
  const lines = intro.flatMap((line) => pdf.splitTextToSize(line, 180) as string[]);
  pdf.text(lines, 14, 25);
  let y = 25 + lines.length * 4 + 6;

  const table = (title: string, head: string[], body: (string | number)[][]) => {
    if (y > 260) { pdf.addPage(); y = 18; }
    pdf.setFontSize(12);
    pdf.text(title, 14, y);
    autoTable(pdf, { startY: y + 3, head: [head], body: body.length ? body : [['None', ...head.slice(1).map(() => '')]], styles: { fontSize: 9 }, headStyles: { fillColor: [47, 42, 38] } });
    y = (pdf as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
  };

  for (const section of chosen) {
    if (section === 'summary') table(sections.summary, ['Measure', 'Value'], summaryRows(data));
    if (section === 'staff') table(sections.staff, ['Name', 'Payments', 'Cash', 'Card', 'Tips', 'Total incl. tax'], data.staff.map((row) => [row.name, row.payments, money(row.cashCents), money(row.cardCents), money(row.tipCents), money(row.salesCents)]));
    if (section === 'items') table(sections.items, ['Item', 'Quantity', 'Sales'], data.items.map((row) => [row.name, row.quantity, money(row.cents)]));
    if (section === 'payments') table(sections.payments, ['Time', 'Table', 'Staff', 'Tender', 'Via', 'Amount', 'Tip'], data.payments.map((row) => [time(row.at), row.label, row.staff, row.tender, row.provider, money(row.cents), money(row.tipCents)]));
    if (section === 'adjustments') table(sections.adjustments, ['Time', 'Type', 'Detail', 'Approved by'], data.adjustments.map((row) => [time(row.at), row.kind, row.detail, row.approvedBy]));
    if (section === 'unpaid') table(sections.unpaid, ['Table', 'Server', 'Unpaid'], data.unpaid.map((row) => [row.label, row.staff, money(row.cents)]));
  }
  pdf.save(`${name.replace(/[^\w-]+/g, '-')}.pdf`);
}
