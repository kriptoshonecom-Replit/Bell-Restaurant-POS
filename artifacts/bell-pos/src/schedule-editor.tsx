import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import type { EmployeeWeeklySchedule, ShiftDefaults, StaffDayShift, StoreSchedule, StoreScheduleInput, StoreScheduleRole } from "@workspace/api-client-react";
import { errorText } from "@/session";
import { WeeklyStaffScheduleEditor } from "@/weekly-staff-schedule";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAYS_MON_FIRST = [...WEEKDAYS.slice(1), WEEKDAYS[0]];
const SHIFT_KEYS = ["first", "second", "third"] as const;
const SHIFT_LABELS: Record<(typeof SHIFT_KEYS)[number], string> = { first: "I Shift", second: "II Shift", third: "III Shift" };
const DAY_KEYS: Record<number, string> = { 0: "Sunday", 1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday", 5: "Friday", 6: "Saturday" };

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function parseLocalDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

function dateCells(month: Date): Array<number | null> {
  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1, 12);
  const offset = (firstDay.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0, 12).getDate();
  const count = Math.ceil((offset + days) / 7) * 7;
  return Array.from({ length: count }, (_, index) => {
    const day = index - offset + 1;
    return day > 0 && day <= days ? day : null;
  });
}

function upcomingMondayKey(): string {
  const monday = new Date();
  monday.setHours(12, 0, 0, 0);
  monday.setDate(monday.getDate() + (((8 - monday.getDay()) % 7) || 7));
  return dateKey(monday);
}

function employeeScheduleFrom(schedule: StoreSchedule): EmployeeWeeklySchedule {
  const saved = schedule.employeeWeeklySchedule;
  const savedAssignments = new Map(saved?.assignments.map((assignment) => [assignment.staffId, assignment.days]) ?? []);
  return {
    weekOf: saved?.weekOf ?? upcomingMondayKey(),
    repeatWeekly: saved?.repeatWeekly ?? true,
    assignments: schedule.employees.map((employee) => ({
      staffId: employee.id,
      days: [...(savedAssignments.get(employee.id) ?? Array<StaffDayShift>(7).fill("unassigned"))],
    })),
  };
}

function inputFromSchedule(schedule: StoreSchedule): StoreScheduleInput {
  return {
    weeklyOverrides: schedule.weeklyOverrides.map((override) => ({ ...override, shifts: structuredClone(override.shifts) })),
    dateOverrides: schedule.dateOverrides.map((override) => ({ ...override, shifts: structuredClone(override.shifts) })),
    breakRules: schedule.roles.flatMap((role) => role.breakRule ? [structuredClone(role.breakRule)] : []),
    employeeWeeklySchedule: employeeScheduleFrom(schedule),
  };
}

export function ShiftDefaultsEditor({ value, onChange, disabled = false }: {
  value: ShiftDefaults;
  onChange?: (next: ShiftDefaults) => void;
  disabled?: boolean;
}) {
  return <div className="shift-default-grid">
    {SHIFT_KEYS.map((key) => <fieldset className="shift-default-card" key={key}>
      <legend>{SHIFT_LABELS[key]}</legend>
      <label>From
        <input type="time" value={value[key].from} disabled={disabled} onChange={(event) => onChange?.({ ...value, [key]: { ...value[key], from: event.target.value } })} />
      </label>
      <label>To
        <input type="time" value={value[key].to} disabled={disabled} onChange={(event) => onChange?.({ ...value, [key]: { ...value[key], to: event.target.value } })} />
      </label>
    </fieldset>)}
  </div>;
}

export function ScheduleEditor({ initial, onSave, busy = false, roles = initial.roles, onDirtyChange }: {
  initial: StoreSchedule;
  onSave: (input: StoreScheduleInput) => Promise<void>;
  busy?: boolean;
  roles?: StoreScheduleRole[];
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const initialInput = inputFromSchedule(initial);
  const [saved, setSaved] = useState<StoreScheduleInput>(initialInput);
  const [draft, setDraft] = useState<StoreScheduleInput>(initialInput);
  const [selectedDate, setSelectedDate] = useState(() => {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
  });
  const [month, setMonth] = useState(() => {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), 1, 12);
  });
  const [scope, setScope] = useState<"date" | "weekday">("date");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const selectedDateKey = dateKey(selectedDate);
  const weekday = selectedDate.getDay();
  const dateOverride = draft.dateOverrides.find((override) => override.date === selectedDateKey);
  const weekdayOverride = draft.weeklyOverrides.find((override) => override.weekday === weekday);
  const effectiveShifts = dateOverride?.shifts ?? weekdayOverride?.shifts ?? initial.bannerDefaults;
  const editShifts = scope === "date"
    ? dateOverride?.shifts ?? weekdayOverride?.shifts ?? initial.bannerDefaults
    : weekdayOverride?.shifts ?? initial.bannerDefaults;
  const dirty = JSON.stringify(saved) !== JSON.stringify(draft);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  const monthLabel = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(month);
  const cells = dateCells(month);

  const updateShift = (key: (typeof SHIFT_KEYS)[number], field: "from" | "to", value: string) => {
    const shifts = { ...editShifts, [key]: { ...editShifts[key], [field]: value } };
    setDraft((current) => scope === "date"
      ? { ...current, dateOverrides: [...current.dateOverrides.filter((override) => override.date !== selectedDateKey), { date: selectedDateKey, shifts }] }
      : { ...current, weeklyOverrides: [...current.weeklyOverrides.filter((override) => override.weekday !== weekday), { weekday, shifts }] });
    setNotice("");
  };

  const resetOverride = () => {
    setDraft((current) => scope === "date"
      ? { ...current, dateOverrides: current.dateOverrides.filter((override) => override.date !== selectedDateKey) }
      : { ...current, weeklyOverrides: current.weeklyOverrides.filter((override) => override.weekday !== weekday) });
    setNotice("");
  };

  const setBreakRule = (roleId: string, enabled: boolean) => {
    setDraft((current) => {
      const otherRules = current.breakRules.filter((rule) => rule.roleId !== roleId);
      if (!enabled) return { ...current, breakRules: otherRules };
      const existing = current.breakRules.find((rule) => rule.roleId === roleId);
      return { ...current, breakRules: [...otherRules, existing ?? { roleId, durationMinutes: 30, afterHours: 4 }] };
    });
    setNotice("");
  };

  const updateBreakRule = (roleId: string, field: "durationMinutes" | "afterHours", value: number) => {
    setDraft((current) => ({
      ...current,
      breakRules: current.breakRules.map((rule) => rule.roleId === roleId ? { ...rule, [field]: value } : rule),
    }));
    setNotice("");
  };

  const updateEmployeeWeeklySchedule = (employeeWeeklySchedule: EmployeeWeeklySchedule) => {
    setDraft((current) => ({ ...current, employeeWeeklySchedule }));
    setNotice("");
  };

  const save = async () => {
    setError("");
    setNotice("");
    try {
      await onSave(draft);
      setSaved(draft);
      setNotice("Schedule saved.");
    } catch (saveError) {
      setError(errorText(saveError));
    }
  };

  return <div className="schedule-editor">
    <div className="schedule-intro">
      <div><strong>Banner defaults</strong><span>All stores start with these shift times. Store overrides do not change the banner.</span></div>
      <span className="schedule-inherited">Inherited</span>
    </div>
    <ShiftDefaultsEditor value={initial.bannerDefaults} disabled />

    <div className="schedule-section-head">
      <div><h3>Store schedule</h3><p>Date exceptions override weekly settings; weekly settings override the banner.</p></div>
    </div>
    <div className="schedule-workspace">
      <div className="schedule-calendar">
        <div className="schedule-month">
          <button type="button" aria-label="Previous month" disabled={busy} onClick={() => {
            const previous = new Date(month.getFullYear(), month.getMonth() - 1, 1, 12);
            setMonth(previous);
            setSelectedDate(previous);
          }}><ChevronLeft size={17} /></button>
          <h3>{monthLabel}</h3>
          <button type="button" aria-label="Next month" disabled={busy} onClick={() => {
            const next = new Date(month.getFullYear(), month.getMonth() + 1, 1, 12);
            setMonth(next);
            setSelectedDate(next);
          }}><ChevronRight size={17} /></button>
        </div>
        <div className="schedule-calendar-grid" role="grid" aria-label={monthLabel}>
          {WEEKDAYS_MON_FIRST.map((day) => <span className="schedule-day-heading" key={day}>{day.slice(0, 2)}</span>)}
          {cells.map((day, index) => {
            if (day === null) return <span className="schedule-day-empty" key={`empty-${index}`} />;
            const date = new Date(month.getFullYear(), month.getMonth(), day, 12);
            const key = dateKey(date);
            const hasDateOverride = draft.dateOverrides.some((override) => override.date === key);
            const hasWeekdayOverride = draft.weeklyOverrides.some((override) => override.weekday === date.getDay());
            const isSelected = key === selectedDateKey;
            return <button
              type="button"
              role="gridcell"
              key={key}
              aria-pressed={isSelected}
              aria-label={`${monthLabel} ${day}${hasDateOverride ? ", date override" : hasWeekdayOverride ? ", weekly override" : ", banner defaults"}`}
              className={`schedule-day${isSelected ? " selected" : ""}${hasDateOverride ? " date-override" : hasWeekdayOverride ? " week-override" : ""}`}
              disabled={busy}
              onClick={() => setSelectedDate(date)}
            >
              <span>{day}</span>
              <i aria-hidden="true" />
            </button>;
          })}
        </div>
        <div className="schedule-legend">
          <span><i className="date" /> Date override</span>
          <span><i className="weekly" /> Weekly override</span>
          <span><i className="inherited" /> Banner default</span>
        </div>
      </div>

      <section className="schedule-day-editor" aria-label={`Schedule for ${selectedDateKey}`}>
        <div className="schedule-selected-date">
          <div><small>Selected date</small><h3>{new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(selectedDate)}</h3></div>
          <span className="schedule-source">{dateOverride ? "Date override" : weekdayOverride ? "Weekly override" : "Banner defaults"}</span>
        </div>
        <div className="schedule-scope">
          <label htmlFor="schedule-scope">Edit</label>
          <select id="schedule-scope" value={scope} disabled={busy} onChange={(event) => setScope(event.target.value as "date" | "weekday")}>
            <option value="date">This date only</option>
            <option value="weekday">Every {DAY_KEYS[weekday]}</option>
          </select>
          <button type="button" className="button small" disabled={busy || (scope === "date" ? !dateOverride : !weekdayOverride)} onClick={resetOverride}>
            <RotateCcw size={14} /> Use inherited times
          </button>
        </div>
        <ShiftDefaultsEditor value={editShifts} disabled={busy} onChange={(next) => {
          const changed = SHIFT_KEYS.find((key) => next[key] !== editShifts[key]);
          if (changed) {
            const field = next[changed].from !== editShifts[changed].from ? "from" : "to";
            updateShift(changed, field, next[changed][field]);
          }
        }} />
        <p className="schedule-effective">
          Effective for this date: {SHIFT_KEYS.map((key) => `${SHIFT_LABELS[key]} ${effectiveShifts[key].from}–${effectiveShifts[key].to}`).join(" · ")}
        </p>
      </section>
    </div>

    {draft.employeeWeeklySchedule && <WeeklyStaffScheduleEditor
      employees={initial.employees}
      schedule={draft.employeeWeeklySchedule}
      bannerDefaults={initial.bannerDefaults}
      weeklyOverrides={draft.weeklyOverrides}
      dateOverrides={draft.dateOverrides}
      disabled={busy}
      onChange={updateEmployeeWeeklySchedule}
    />}

    <section className="schedule-breaks" aria-label="Role break rules">
      <div className="schedule-section-head">
        <div><h3>Role break rules</h3><p>Save a break length and the hours worked before it is due. Bell does not enforce breaks.</p></div>
      </div>
      {roles.length === 0 && <p className="schedule-empty">No roles are configured yet.</p>}
      {roles.map((role) => {
        const rule = draft.breakRules.find((candidate) => candidate.roleId === role.id);
        return <div className="schedule-role-row" key={role.id}>
          <div className="schedule-role-name"><strong>{role.name}</strong><span>{role.breakRule ? "Saved rule" : "No saved rule"}</span></div>
          <label className="schedule-enable-break">
            <input type="checkbox" checked={!!rule} disabled={busy} onChange={(event) => setBreakRule(role.id, event.currentTarget.checked)} />
            Set break rule
          </label>
          {rule ? <>
            <label>Break length
              <span className="schedule-number"><input type="number" min={5} max={180} step={5} value={rule.durationMinutes} disabled={busy} aria-label={`${role.name} break length in minutes`} onChange={(event) => updateBreakRule(role.id, "durationMinutes", Number(event.target.value))} /><span>minutes</span></span>
            </label>
            <label>Due after
              <span className="schedule-number"><input type="number" min={1} max={24} step={0.25} value={rule.afterHours} disabled={busy} aria-label={`${role.name} break due after hours`} onChange={(event) => updateBreakRule(role.id, "afterHours", Number(event.target.value))} /><span>hours worked</span></span>
            </label>
          </> : <span className="schedule-no-break">No break rule</span>}
        </div>;
      })}
    </section>

    <div className="schedule-actions">
      <div role={error ? "alert" : "status"}>{error || notice || (dirty ? "Unsaved schedule changes." : "Schedule is up to date.")}</div>
      <div>
        <button type="button" className="button small" disabled={busy || !dirty} onClick={() => { setDraft(saved); setError(""); setNotice(""); }}>Discard</button>
        <button type="button" className="button primary small" disabled={busy || !dirty} onClick={() => void save()}>{busy ? "Saving…" : "Save schedule"}</button>
      </div>
    </div>
  </div>;
}
