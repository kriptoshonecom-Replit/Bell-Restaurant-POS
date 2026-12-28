import { FormEvent, useState } from 'react';
import { useGetReport, useListReports, usePreviewReport, useRunEndOfDay, getGetReportQueryKey } from '@workspace/api-client-react';
import type { ReportData } from '@workspace/db/report';
import { allSections, downloadReport, sections, type Section } from '@/report-pdf';
import { ReportSummaryView } from '@/report-summary';
import { errorText, money } from '@/session';

type Shown = { name: string; data: ReportData };

export function ReportsPanel({ staff, onDayClosed }: { staff: { id: string; name: string }[]; onDayClosed: (report: Shown) => void }) {
  const preview = usePreviewReport();
  const endOfDay = useRunEndOfDay();
  const saved = useListReports();
  const [savedId, setSavedId] = useState('');
  const savedReport = useGetReport(savedId, { query: { enabled: Boolean(savedId), queryKey: getGetReportQueryKey(savedId) } });
  const [date, setDate] = useState('');
  const [staffId, setStaffId] = useState('');
  const [chosen, setChosen] = useState<Section[]>(allSections);
  const [built, setBuilt] = useState<Shown | null>(null);
  const [confirming, setConfirming] = useState<Shown | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const fail = (failure: unknown) => { setCode(''); setError(errorText(failure)); };
  const shown = savedId ? (savedReport.data as Shown | undefined) ?? null : built;

  // A chosen date means that whole day on this terminal's clock.
  const request = () => ({ ...(date ? { from: new Date(`${date}T00:00:00`).toISOString(), to: new Date(`${date}T23:59:59.999`).toISOString() } : {}), ...(staffId ? { staffId } : {}) });
  const run = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setSavedId('');
    preview.mutate({ data: request() }, { onSuccess: (result) => setBuilt(result as unknown as Shown), onError: fail });
  };
  const review = () => {
    setError('');
    preview.mutate({ data: {} }, { onSuccess: (result) => setConfirming(result as unknown as Shown), onError: fail });
  };
  const settle = (event: FormEvent) => {
    event.preventDefault();
    endOfDay.mutate({ data: { managerCode: code } }, {
      onSuccess: (result) => {
        const report = result as unknown as Shown;
        setCode('');
        downloadReport(report.name, report.data);
        onDayClosed(report);
      },
      onError: fail,
    });
  };

  return <>
    <form className="manager-form" onSubmit={run}>
      <label className="field-label" htmlFor="report-date">Day (empty: since last end of day)</label>
      <input id="report-date" className="field-input" type="date" data-testid="input-report-date" value={date} onChange={(event) => setDate(event.target.value)} />
      <select className="field-select" aria-label="Salesperson" data-testid="select-report-staff" value={staffId} onChange={(event) => setStaffId(event.target.value)}>
        <option value="">All salespersons</option>
        {staff.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select>
      <button className="button primary" data-testid="button-run-report" disabled={preview.isPending}>Show report</button>
    </form>
    {error && <div className="error-banner" role="alert">{error}</div>}

    {shown && <section>
      <h3 data-testid="report-name">{shown.name}{shown.data.staffName && ` · ${shown.data.staffName}`}</h3>
      <ReportSummaryView data={shown.data} />
      <div className="report-sections">{allSections.map((key) => <label className="manager-check" key={key}><input type="checkbox" data-testid={`section-${key}`} checked={chosen.includes(key)} onChange={() => setChosen(chosen.includes(key) ? chosen.filter((entry) => entry !== key) : allSections.filter((entry) => entry === key || chosen.includes(entry)))} /> {sections[key]}</label>)}</div>
      <button className="button primary" data-testid="button-export-pdf" disabled={!chosen.length} onClick={() => downloadReport(shown.name, shown.data, chosen)}>Export PDF</button>
    </section>}

    <h3>End of day</h3>
    {!confirming
      ? <button className="button" data-testid="button-end-of-day" onClick={review} disabled={preview.isPending}>Run end of day…</button>
      : <form className="manager-form" onSubmit={settle} data-testid="end-of-day-confirm">
          <div className="simulator-note">
            <strong>This closes every open table and clocks out everyone, including you.</strong> It cannot be undone.
            <div>On shift: {confirming.data.onShift?.join(', ') || 'nobody'}.</div>
            {confirming.data.unpaid.length === 0
              ? <div>No unpaid tables.</div>
              : <><div>These will be closed without payment:</div>{confirming.data.unpaid.map((row, index) => <div key={index}>{row.label} · {row.staff} · {money(row.cents)}</div>)}</>}
          </div>
          <input className="field-input" type="password" autoComplete="off" required minLength={4} aria-label="Manager PIN or card" placeholder="Manager PIN or card" data-testid="input-eod-code" value={code} onChange={(event) => setCode(event.target.value)} />
          <button className="button primary" data-testid="button-confirm-eod" disabled={endOfDay.isPending}>Close the day</button>
          <button type="button" className="button" onClick={() => setConfirming(null)}>Cancel</button>
        </form>}

    <h3>Saved reports</h3>
    {saved.data?.length === 0 && <div className="dialog-copy">None yet. End-of-day and shift reports are kept here.</div>}
    {saved.data?.map((report) => <div className="manager-row" key={report.id}>
      <div><strong>{report.name}</strong><span>{new Date(report.createdAt).toLocaleTimeString()}</span></div>
      <button className="button small" data-testid="button-open-saved" onClick={() => setSavedId(report.id)}>Open</button>
    </div>)}
  </>;
}
