import { eq } from "drizzle-orm";
import type { StoreScheduleInput } from "@workspace/api-zod";
import { DEFAULT_SHIFT_DEFAULTS, EMPTY_STORE_SCHEDULE, db, posStores, type PosStoreRecord, type RoleBreakRule, type ShiftDefaults, type StoreSchedule as StoredSchedule } from "@workspace/db";
import { audit, Refusal } from "./auth";
import { bannerOf } from "./banner";
import { listRoles } from "./roles";

function normalizedSchedule(value: StoredSchedule | null | undefined): StoredSchedule {
  const raw = (value ?? EMPTY_STORE_SCHEDULE) as Partial<StoredSchedule>;
  return {
    weeklyOverrides: Array.isArray(raw?.weeklyOverrides) ? raw.weeklyOverrides : [],
    dateOverrides: Array.isArray(raw?.dateOverrides) ? raw.dateOverrides : [],
    breakRules: Array.isArray(raw?.breakRules) ? raw.breakRules : [],
  };
}

function dateIsValid(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function validateShiftDefaults(shifts: ShiftDefaults): void {
  for (const [name, window] of Object.entries(shifts)) {
    if (window.from === window.to) throw new Refusal(`The ${name} shift must have different start and end times.`, 400);
  }
}

export async function scheduleForStore(store: PosStoreRecord) {
  const [banner, roles] = await Promise.all([bannerOf(store), listRoles()]);
  const schedule = normalizedSchedule(store.schedule);
  const breakRules = new Map(schedule.breakRules.map((rule) => [rule.roleId, rule]));
  return {
    bannerDefaults: banner?.shiftDefaults ?? DEFAULT_SHIFT_DEFAULTS,
    weeklyOverrides: [...schedule.weeklyOverrides].sort((a, b) => a.weekday - b.weekday),
    dateOverrides: [...schedule.dateOverrides].sort((a, b) => a.date.localeCompare(b.date)),
    roles: roles.map((role) => ({
      id: role.id,
      name: role.name,
      breakRule: breakRules.get(role.id) ?? null,
    })),
  };
}

export async function saveScheduleForStore(store: PosStoreRecord, input: StoreScheduleInput, actorId: string) {
  for (const override of input.weeklyOverrides) validateShiftDefaults(override.shifts);
  for (const override of input.dateOverrides) {
    if (!dateIsValid(override.date)) throw new Refusal("Choose a valid date for each schedule override.", 400);
    validateShiftDefaults(override.shifts);
  }

  const weekdays = input.weeklyOverrides.map((override) => override.weekday);
  const dates = input.dateOverrides.map((override) => override.date);
  const ruleIds = input.breakRules.map((rule) => rule.roleId);
  if (new Set(weekdays).size !== weekdays.length) throw new Refusal("A weekday can have only one recurring override.", 400);
  if (new Set(dates).size !== dates.length) throw new Refusal("A calendar date can have only one override.", 400);
  if (new Set(ruleIds).size !== ruleIds.length) throw new Refusal("Each role can have only one break rule.", 400);

  const roles = await listRoles();
  const roleIds = new Set(roles.map((role) => role.id));
  if (ruleIds.some((roleId) => !roleIds.has(roleId))) throw new Refusal("Choose a role that exists in this store.", 400);

  const schedule: StoredSchedule = {
    weeklyOverrides: input.weeklyOverrides,
    dateOverrides: input.dateOverrides,
    breakRules: input.breakRules.map(({ roleId, durationMinutes, afterHours }): RoleBreakRule => ({
      roleId,
      durationMinutes,
      afterHours,
    })),
  };
  await db.update(posStores).set({ schedule }).where(eq(posStores.id, store.id));
  await audit(actorId, "store-schedule", store.id, `${schedule.weeklyOverrides.length} weekly and ${schedule.dateOverrides.length} date overrides`);
  return scheduleForStore({ ...store, schedule });
}

