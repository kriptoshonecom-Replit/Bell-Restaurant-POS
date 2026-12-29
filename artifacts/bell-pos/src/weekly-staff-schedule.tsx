import { useMemo } from "react";
import type {
  EmployeeWeeklySchedule,
  ScheduleEmployee,
  StoreScheduleDateOverride,
  ShiftDefaults,
  StoreScheduleWeekdayOverride,
  StaffDayShift,
} from "@workspace/api-client-react";

const DAYS = [
  { label: "Monday", short: "Mon" },
  { label: "Tuesday", short: "Tue" },
  { label: "Wednesday", short: "Wed" },
  { label: "Thursday", short: "Thu" },
  { label: "Friday", short: "Fri" },
  { label: "Saturday", short: "Sat" },
  { label: "Sunday", short: "Sun" },
] as const;
const SHIFT_KEYS = ["first", "second", "third"] as const;
const SHIFT_LABELS: Record<(typeof SHIFT_KEYS)[number], string> = {
  first: "I Shift",
  second: "II Shift",
  third: "III Shift",
};

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function parseDate(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

function upcomingMonday(): string {
  const monday = new Date();
  monday.setHours(12, 0, 0, 0);
  monday.setDate(monday.getDate() + (((8 - monday.getDay()) % 7) || 7));
  return dateKey(monday);
}

function normalizeToMonday(value: string): string {
  if (!value) return upcomingMonday();
  const monday = parseDate(value);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return dateKey(monday);
}

function dateAtWeekIndex(weekOf: string, index: number): Date {
  const date = parseDate(weekOf);
  date.setDate(date.getDate() + index);
  return date;
}

function shiftWindowsForDate(
  date: Date,
  bannerDefaults: ShiftDefaults,
  weeklyOverrides: StoreScheduleWeekdayOverride[],
  dateOverrides: StoreScheduleDateOverride[],
): ShiftDefaults {
  const dateOverride = dateOverrides.find((override) => override.date === dateKey(date));
  if (dateOverride) return dateOverride.shifts;
  const weekdayOverride = weeklyOverrides.find((override) => override.weekday === date.getDay());
  return weekdayOverride?.shifts ?? bannerDefaults;
}

function weekRangeLabel(weekOf: string): string {
  const start = parseDate(weekOf);
  const end = dateAtWeekIndex(weekOf, 6);
  const formatter = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  return `${formatter.format(start)}–${formatter.format(end)}`;
}

export function WeeklyStaffScheduleEditor({
  employees,
  schedule,
  bannerDefaults,
  weeklyOverrides,
  dateOverrides,
  disabled = false,
  onChange,
}: {
  employees: ScheduleEmployee[];
  schedule: EmployeeWeeklySchedule;
  bannerDefaults: ShiftDefaults;
  weeklyOverrides: StoreScheduleWeekdayOverride[];
  dateOverrides: StoreScheduleDateOverride[];
  disabled?: boolean;
  onChange: (next: EmployeeWeeklySchedule) => void;
}) {
  const weekOf = normalizeToMonday(schedule.weekOf);
  const dates = useMemo(() => DAYS.map((_, index) => dateAtWeekIndex(weekOf, index)), [weekOf]);
  const assignmentsByStaff = useMemo(
    () => new Map(schedule.assignments.map((assignment) => [assignment.staffId, assignment.days])),
    [schedule.assignments],
  );

  const updateDay = (staffId: string, dayIndex: number, dayValue: StaffDayShift) => {
    const assignments = employees.map((employee) => {
      const existing = assignmentsByStaff.get(employee.id) ?? Array<StaffDayShift>(7).fill("unassigned");
      const days = [...existing];
      if (employee.id === staffId) days[dayIndex] = dayValue;
      return { staffId: employee.id, days };
    });
    onChange({ ...schedule, weekOf, assignments });
  };

  return <section className="weekly-staff-schedule" aria-label="Weekly staff shift schedule">
    <div className="weekly-staff-schedule-head">
      <div>
        <h3>Weekly staff schedule</h3>
        <p>Assign each employee a store shift, mark a day off, or leave a day unscheduled.</p>
      </div>
      <label className="weekly-schedule-week">
        Week starting Monday
        <input
          className="bo-input"
          type="date"
          value={weekOf}
          disabled={disabled}
          onChange={(event) => onChange({ ...schedule, weekOf: normalizeToMonday(event.target.value) })}
        />
      </label>
    </div>
    <div className="weekly-schedule-repeat">
      <label>
        <input
          type="checkbox"
          checked={schedule.repeatWeekly}
          disabled={disabled}
          onChange={(event) => onChange({ ...schedule, weekOf, repeatWeekly: event.currentTarget.checked })}
        />
        Repeat this schedule every week
      </label>
      <span>{schedule.repeatWeekly
        ? `This weekly pattern repeats, starting ${weekRangeLabel(weekOf)}.`
        : `This schedule is for ${weekRangeLabel(weekOf)} only.`} Planning only; it does not restrict clock-in.</span>
    </div>
    {employees.length === 0 ? <p className="schedule-empty">No active employees are available to schedule.</p> : <div className="weekly-schedule-table-wrap">
      <table className="weekly-schedule-table">
        <thead><tr>
          <th scope="col">Employee</th>
          {DAYS.map((day, index) => {
            const date = dates[index];
            const windows = shiftWindowsForDate(date, bannerDefaults, weeklyOverrides, dateOverrides);
            return <th scope="col" key={day.label}>
              <span>{day.short}</span>
              <small>{new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric" }).format(date)}</small>
              <small>{SHIFT_KEYS.map((key) => `${key === "first" ? "I" : key === "second" ? "II" : "III"} ${windows[key].from}–${windows[key].to}`).join(" · ")}</small>
            </th>;
          })}
        </tr></thead>
        <tbody>{employees.map((employee) => {
          const days = assignmentsByStaff.get(employee.id) ?? Array<StaffDayShift>(7).fill("unassigned");
          return <tr key={employee.id}>
            <th scope="row">{employee.name}</th>
            {DAYS.map((day, index) => {
              const windows = shiftWindowsForDate(dates[index], bannerDefaults, weeklyOverrides, dateOverrides);
              return <td key={day.label}>
                <select
                  aria-label={`${employee.name}, ${day.label}`}
                  value={days[index] ?? "unassigned"}
                  disabled={disabled}
                  onChange={(event) => updateDay(employee.id, index, event.target.value as StaffDayShift)}
                >
                  <option value="unassigned">Not scheduled</option>
                  <option value="day_off">Day off</option>
                  {SHIFT_KEYS.map((key) => <option value={key} key={key}>
                    {SHIFT_LABELS[key]} · {windows[key].from}–{windows[key].to}
                  </option>)}
                </select>
              </td>;
            })}
          </tr>;
        })}</tbody>
      </table>
    </div>}
  </section>;
}
