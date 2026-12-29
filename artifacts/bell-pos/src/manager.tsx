import { FormEvent, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Contact, ChefHat, X } from 'lucide-react';
import {
  getGetPosBootstrapQueryKey,
  getGetAdminScheduleQueryKey,
  useCreateDevice, useCreateStaff, useGetAdminOverview, useGetAdminSchedule, useResetStaffPin, useSetDeviceActive, useSetStaffActive, useSetStaffRoles, useTestDevice, useUpdateAdminSchedule, useUpdateSettings,
} from '@workspace/api-client-react';
import type { DeviceInputKind, PosTable, RoleRecord } from '@workspace/api-client-react';
import type { ReportData } from '@workspace/db/report';
import { ReportsPanel } from '@/reports';
import { TipsPanel } from '@/tips';
import { CustomizationPanel } from '@/customization';
import { ClosedChecksPanel } from '@/closed-checks';
import { StaffPinResetDialog, type ResettableStaff } from '@/staff-pin-reset';
import { ProviderSettingsPanel } from '@/provider-settings';
import { WebSettingsPanel } from '@/web-settings';
import { TablePanel } from '@/table-manager';
import { RoleSettingsPanel } from '@/role-settings';
import { ScheduleEditor } from '@/schedule-editor';
import { errorText, useKept } from '@/session';

const kinds: Record<DeviceInputKind, string> = {
  receipt_printer: 'Receipt printer', kitchen_printer: 'Kitchen / bar printer', cash_drawer: 'Cash drawer', pin_pad: 'PIN pad', kitchen_display: 'Kitchen display',
};

type TerminalIdentity = { id: string; name: string };

export function ManagerScreen({ tables, onClose, onDayClosed, terminal, paired, onTerminalChange, onOpenPage, onRoleSaved }: {
  paired: boolean;
  tables: PosTable[];
  onOpenPage: (page: 'menu' | 'guests') => void;
  onClose: () => void;
  onDayClosed: (report: { name: string; data: ReportData }) => void;
  terminal: TerminalIdentity;
  onTerminalChange: (terminal: TerminalIdentity) => void;
  onRoleSaved: (role: RoleRecord) => void;
}) {
  const overview = useGetAdminOverview();
  const createStaff = useCreateStaff();
  const staffActive = useSetStaffActive();
  const staffRolesMutation = useSetStaffRoles();
  const settings = useUpdateSettings();
  const createDevice = useCreateDevice();
  const deviceActive = useSetDeviceActive();
  const testDevice = useTestDevice();
  const resetPin = useResetStaffPin();
  const [tab, setTab] = useKept<'reports' | 'tips' | 'checks' | 'devices' | 'staff' | 'tables' | 'store' | 'schedule' | 'brand' | 'terminal' | 'online' | 'payments' | 'email' | 'roles'>('managerTab', 'reports');
  const schedule = useGetAdminSchedule({ query: { queryKey: getGetAdminScheduleQueryKey(), enabled: tab === 'schedule', gcTime: 0 } });
  const scheduleSave = useUpdateAdminSchedule();
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error'; id: number } | null>(null);
  const [resetStaff, setResetStaff] = useState<ResettableStaff | null>(null);
  const [resetPinError, setResetPinError] = useState('');
  const [staff, setStaff] = useState({ name: '', pin: '', card: '', isManager: false, isKitchen: false, roleNames: ['Server'] });
  const [roleAssignments, setRoleAssignments] = useState<Record<string, string[]>>({});
  const [device, setDevice] = useState({ kind: 'receipt_printer' as DeviceInputKind, name: '', station: '', address: '' });
  const [tax, setTax] = useState('');
  const [terminalName, setTerminalName] = useState(terminal.name);
  const showNotice = (text: string, tone: 'success' | 'error' = 'success') => {
    if (!text) {
      setNotice(null);
      return;
    }
    setNotice((current) => ({ text, tone, id: (current?.id ?? 0) + 1 }));
  };
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const handlers = {
    onSuccess: (result: { message: string }) => { showNotice(result.message); void overview.refetch(); },
    onError: (error: unknown) => showNotice(errorText(error), 'error'),
  };
  const data = overview.data;

  const addStaff = (event: FormEvent) => {
    event.preventDefault();
    createStaff.mutate({ data: staff }, { ...handlers, onSuccess: (result) => { handlers.onSuccess(result); setStaff({ name: '', pin: '', card: '', isManager: false, isKitchen: false, roleNames: ['Server'] }); } });
  };
  const addDevice = (event: FormEvent) => {
    event.preventDefault();
    createDevice.mutate({ data: device }, { ...handlers, onSuccess: (result) => { handlers.onSuccess(result); setDevice({ ...device, name: '', address: '' }); } });
  };
  const saveTerminal = (event: FormEvent) => {
    event.preventDefault();
    const name = terminalName.trim();
    if (!name) return;
    onTerminalChange({ id: terminal.id, name });
    showNotice(`This terminal is now named ${name}.`);
  };

  return <div className="shade" role="presentation">
    <section className="dialog manager-dialog" role="dialog" aria-modal="true" aria-labelledby="manager-title" data-testid="dialog-manager">
      <div className="dialog-head">
        <div><h2 id="manager-title">Manage store</h2><div className="manager-links">
          <a className="button small" data-testid="link-kitchen" href={`${import.meta.env.BASE_URL}kitchen`} target="_blank" rel="noreferrer"><ChefHat size={15} /> Open the kitchen display</a>
          <button type="button" className="button small" data-testid="button-open-menu" onClick={() => onOpenPage('menu')}><BookOpen size={15} /> Menu management</button>
          <button type="button" className="button small" data-testid="button-open-guests" onClick={() => onOpenPage('guests')}><Contact size={15} /> Guest CRM</button>
        </div></div>
        <button className="close-button" data-testid="button-close-manager" aria-label="Close" onClick={onClose}><X size={15} /></button>
      </div>
      <div className="section-tabs">{(['reports', 'tips', 'checks', 'devices', 'staff', 'tables', 'store', 'schedule', 'brand', 'terminal', 'online', 'payments', 'email', 'roles'] as const).map((name) => <button key={name} className={`section-tab ${tab === name ? 'active' : ''}`} data-testid={`manager-tab-${name}`} onClick={() => { setTab(name); showNotice(''); }}>{name === 'reports' ? 'Reports' : name === 'tips' ? 'Tips' : name === 'checks' ? 'Closed checks' : name === 'devices' ? 'Devices' : name === 'staff' ? 'Staff' : name === 'tables' ? 'Table management' : name === 'store' ? 'Tax' : name === 'schedule' ? 'Schedule' : name === 'brand' ? 'Customization' : name === 'online' ? 'Online ordering' : name === 'payments' ? 'Payments' : name === 'email' ? 'Email' : name === 'roles' ? 'Roles' : 'Terminal'}</button>)}</div>
      {overview.isError && <div className="error-banner" role="alert">{errorText(overview.error)}</div>}

      {data && tab === 'reports' && <ReportsPanel staff={data.staff} onDayClosed={onDayClosed} />}

      {data && tab === 'tips' && <TipsPanel onNotice={showNotice} />}

      {data && tab === 'brand' && <CustomizationPanel onNotice={showNotice} />}

      {data && tab === 'checks' && <ClosedChecksPanel onNotice={showNotice} />}

      {data && tab === 'devices' && <>
        {data.devices.map((item) => <div className="manager-row" key={item.id}>
          <div><strong>{item.name}</strong><span>{kinds[item.kind]} · {item.station}{item.address && ` · ${item.address}`}{!item.active && ' · off'}</span>{item.lastTestResult && <span>{item.lastTestResult}</span>}</div>
          <button className="button small" data-testid={`test-device-${item.id}`} disabled={!item.active} onClick={() => testDevice.mutate({ deviceId: item.id }, handlers)}>Test</button>
          <button className="button small" onClick={() => deviceActive.mutate({ deviceId: item.id, data: { active: !item.active } }, handlers)}>{item.active ? 'Turn off' : 'Turn on'}</button>
        </div>)}
        <form className="manager-form" onSubmit={addDevice}>
          <select className="field-select" aria-label="Device type" value={device.kind} onChange={(event) => setDevice({ ...device, kind: event.target.value as DeviceInputKind })}>{Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          <input className="field-input" aria-label="Device name" placeholder="Name" required maxLength={60} data-testid="input-device-name" value={device.name} onChange={(event) => setDevice({ ...device, name: event.target.value })} />
          <input className="field-input" aria-label="Station" placeholder="Station: Bar, Hot line…" maxLength={40} value={device.station} onChange={(event) => setDevice({ ...device, station: event.target.value })} />
          <input className="field-input" aria-label="Address" placeholder="IP or serial (optional)" maxLength={80} value={device.address} onChange={(event) => setDevice({ ...device, address: event.target.value })} />
          <button className="button primary" data-testid="button-add-device">Register device</button>
        </form>
        <h3>Print queue</h3>
        <div className="simulator-note">Virtual only: no physical printer or drawer is driven yet.</div>
        {data.jobs.length === 0 && <div className="dialog-copy">Nothing printed yet.</div>}
        {data.jobs.map((job) => <details className="print-job" key={job.id}><summary>{job.title} · {new Date(job.createdAt).toLocaleTimeString()}</summary><pre>{job.body}</pre></details>)}
      </>}

      {data && tab === 'staff' && <>
        {data.staff.map((person) => <div className="manager-row" key={person.id}>
          <div><strong>{person.name}</strong><span>{person.isManager ? 'Manager' : person.isKitchen ? 'Kitchen Expediter' : 'Staff'}{person.roleNames.length > 0 && ` · ${person.roleNames.join(', ')}`}{!person.active && ' · off'}</span></div>
          <button className="button small" type="button" data-testid={`reset-staff-pin-${person.id}`} onClick={() => { setResetPinError(''); setResetStaff(person); }}>Reset PIN</button>
          <button className="button small" onClick={() => staffActive.mutate({ staffId: person.id, data: { active: !person.active } }, handlers)}>{person.active ? 'Turn off' : 'Turn on'}</button>
          <details className="staff-roles-editor">
            <summary>Assign roles</summary>
            <fieldset className="role-permissions">
              <legend>POS roles</legend>
              {data.roles.map((role) => {
                const selected = roleAssignments[person.id] ?? person.roleNames;
                return <label className="role-permission" key={role.id}>
                  <input type="checkbox" data-testid={`checkbox-staff-${person.id}-role-${role.id}`} checked={selected.includes(role.name)} onChange={() => setRoleAssignments((current) => ({
                    ...current,
                    [person.id]: selected.includes(role.name) ? selected.filter((entry) => entry !== role.name) : [...selected, role.name],
                  }))} />
                  <span><strong>{role.name}</strong><small>{role.declaration || 'No declaration provided.'}</small></span>
                </label>;
              })}
              <button type="button" className="button small" data-testid={`button-save-staff-roles-${person.id}`} disabled={staffRolesMutation.isPending} onClick={() => {
                const selected = roleAssignments[person.id] ?? person.roleNames;
                staffRolesMutation.mutate({ staffId: person.id, data: { roleNames: selected } }, {
                  onSuccess: (result) => { setRoleAssignments((current) => ({ ...current, [person.id]: selected })); handlers.onSuccess(result); },
                  onError: handlers.onError,
                });
              }}>Save assigned roles</button>
            </fieldset>
          </details>
        </div>)}
        <form className="manager-form" onSubmit={addStaff}>
          <input className="field-input" aria-label="Staff name" placeholder="Name" required maxLength={60} data-testid="input-staff-name" value={staff.name} onChange={(event) => setStaff({ ...staff, name: event.target.value })} />
          <input className="field-input" aria-label="PIN" placeholder="PIN, 4–8 digits" type="password" autoComplete="new-password" inputMode="numeric" pattern="[0-9]{4,8}" required data-testid="input-staff-pin" value={staff.pin} onChange={(event) => setStaff({ ...staff, pin: event.target.value })} />
          <input className="field-input" aria-label="Card code" placeholder="Card code (optional)" type="password" autoComplete="off" maxLength={40} value={staff.card} onChange={(event) => setStaff({ ...staff, card: event.target.value })} />
          <select className="field-select" aria-label="Account type" data-testid="select-staff-role" value={staff.isManager ? 'manager' : staff.isKitchen ? 'kitchen' : 'staff'} onChange={(event) => setStaff((current) => ({
            ...current,
            isManager: event.target.value === 'manager',
            isKitchen: event.target.value === 'kitchen',
            roleNames: event.target.value === 'kitchen' ? [] : current.roleNames.length ? current.roleNames : ['Server'],
          }))}>
            <option value="staff">Staff (terminal)</option>
            <option value="kitchen">Kitchen Expediter (kitchen display only)</option>
            <option value="manager">Manager (admin)</option>
          </select>
          {!staff.isKitchen && <fieldset className="role-permissions staff-role-picker">
            <legend>Assign POS roles</legend>
            {data.roles.map((role) => <label className="role-permission" key={role.id}>
              <input type="checkbox" data-testid={`checkbox-new-staff-role-${role.id}`} checked={staff.roleNames.includes(role.name)} onChange={() => setStaff((current) => ({
                ...current,
                roleNames: current.roleNames.includes(role.name) ? current.roleNames.filter((entry) => entry !== role.name) : [...current.roleNames, role.name],
              }))} />
              <span><strong>{role.name}</strong><small>{role.declaration || 'No declaration provided.'}</small></span>
            </label>)}
          </fieldset>}
          <button className="button primary" data-testid="button-add-staff" disabled={createStaff.isPending || (!staff.isManager && !staff.isKitchen && staff.roleNames.length === 0)}>Add person</button>
        </form>
      </>}

      {data && tab === 'store' && <form className="manager-form" onSubmit={(event) => { event.preventDefault(); settings.mutate({ data: { taxRateBps: Math.round(Number(tax) * 100) } }, handlers); }}>
        <div className="dialog-copy">Current tax rate: {(data.taxRateBps / 100).toFixed(2)}%. This store rate applies to every item whose product group has no rate of its own. It is added on top of menu prices.</div>
        <input className="field-input" aria-label="Tax rate percent" placeholder="Tax rate %" type="number" min={0} max={40} step={0.01} required data-testid="input-tax-rate" value={tax} onChange={(event) => setTax(event.target.value)} />
        <button className="button primary" data-testid="button-save-tax">Save tax rate</button>
      </form>}

      {tab === 'schedule' && <>
        {schedule.isError && <div className="error-banner" role="alert">{errorText(schedule.error)}</div>}
        {schedule.isLoading && <div className="dialog-copy">Loading schedule…</div>}
        {schedule.data && <ScheduleEditor
          key={JSON.stringify(schedule.data)}
          initial={schedule.data}
          busy={scheduleSave.isPending}
          onSave={async (input) => {
            await scheduleSave.mutateAsync({ data: input });
            await schedule.refetch();
          }}
        />}
      </>}

      {tab === 'tables' && <TablePanel live={tables} onNotice={showNotice} />}

      {tab === 'online' && <WebSettingsPanel onNotice={showNotice} />}

      {tab === 'payments' && <ProviderSettingsPanel key="stripe" provider="stripe" onNotice={showNotice} />}

      {tab === 'email' && <ProviderSettingsPanel key="resend" provider="resend" onNotice={showNotice} />}

      {data && tab === 'roles' && <RoleSettingsPanel roles={data.roles} onMessage={showNotice} onRoleSaved={(role) => { onRoleSaved(role); void overview.refetch(); }} />}

      {tab === 'terminal' && <form className="manager-form terminal-manager-form" onSubmit={saveTerminal}>
        <div className="dialog-copy">Each browser keeps its own terminal identity, so the same POS can identify separate service stations.</div>
        <label className="field-label">Terminal ID<input className="field-input" aria-label="Terminal ID" value={terminal.id} readOnly /></label>
        <label className="field-label">Terminal name<input className="field-input" aria-label="Terminal name" placeholder="Example: Patio register" required maxLength={40} readOnly={paired} value={paired ? terminal.name : terminalName} onChange={(event) => setTerminalName(event.target.value)} /></label>
        {paired ? <div className="dialog-copy">This unit is paired. Ask your Bell administrator to rename it.</div> : <button className="button primary">Save terminal name</button>}
      </form>}
      {resetStaff && <StaffPinResetDialog
        staff={resetStaff}
        busy={resetPin.isPending}
        error={resetPinError}
        onClose={() => setResetStaff(null)}
        onReset={(pin) => resetPin.mutate(
          { staffId: resetStaff.id, data: { pin } },
          {
            onSuccess: (result) => { setResetStaff(null); setResetPinError(''); showNotice(result.message); void overview.refetch(); },
            onError: (error) => setResetPinError(errorText(error)),
          },
        )}
      />}
    </section>
    {notice && createPortal(
      <div key={notice.id} className={`order-notice interaction-notice ${notice.tone === 'error' ? 'interaction-notice-error' : ''}`} role={notice.tone === 'error' ? 'alert' : 'status'} data-testid="manager-message">{notice.text}</div>,
      document.querySelector('.kiosk-shell') ?? document.body,
    )}
  </div>;
}
