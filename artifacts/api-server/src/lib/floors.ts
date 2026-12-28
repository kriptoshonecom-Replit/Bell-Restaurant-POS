import { asc, sql } from "drizzle-orm";
import { db, posFloors, posTables } from "@workspace/db";
import { randomUUID } from "./auth";

/** Every table's section has a floor; older data gets its floors from the sections. */
export async function ensureFloors() {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('bell-floor-plan'))`);
    const floors = await tx.select().from(posFloors).orderBy(asc(posFloors.sortOrder), asc(posFloors.name));
    const tables = await tx.select().from(posTables).orderBy(asc(posTables.id));
    const known = new Set(floors.map((floor) => floor.name));
    const missing = [...new Set(tables.filter((table) => !table.archived).map((table) => table.section))].filter((name) => !known.has(name));
    if (!floors.length && !missing.length) missing.push("Main floor");
    if (missing.length) {
      floors.push(...await tx.insert(posFloors).values(missing.map((name, index) => ({ id: `floor-${randomUUID()}`, name, sortOrder: floors.length + index }))).returning());
    }
    return floors;
  });
}
