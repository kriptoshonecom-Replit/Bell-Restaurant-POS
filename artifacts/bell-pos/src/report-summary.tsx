import type { ReportData } from '@workspace/db/report';
import { summaryRows } from '@/report-pdf';
import { money } from '@/session';

export function ReportSummaryView({ data }: { data: ReportData }) {
  return <div className="report-summary" data-testid="report-summary">
    {summaryRows(data).map(([label, value]) => <div className="total-row" key={label}><span>{label}</span><strong>{value}</strong></div>)}
    {data.staff.length > 0 && <><h3>By salesperson</h3>{data.staff.map((row) => <div className="total-row" key={row.name}><span>{row.name} · cash {money(row.cashCents)} · card {money(row.cardCents)} · tips {money(row.tipCents)}</span><strong>{money(row.salesCents)}</strong></div>)}</>}
  </div>;
}
