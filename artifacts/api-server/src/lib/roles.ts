import { eq, inArray } from "drizzle-orm";
import { db, posRoles, type PosRoleRecord } from "@workspace/db";

export const rolePermissionKeys = [
  "pos",
  "checkout",
  "kds",
  "manager_tools",
  "cash_drawer",
] as const;

export type RolePermissionKey = (typeof rolePermissionKeys)[number];

const defaultRoles = [
  {
    id: "role-server",
    name: "Server",
    declaration: "Take orders, send them to the kitchen, and complete guest checkout.",
    permissions: ["pos", "checkout", "cash_drawer"],
    builtIn: true,
  },
  {
    id: "role-bartender",
    name: "Bartender",
    declaration: "Handle bar service orders and guest checkout.",
    permissions: ["pos", "checkout", "cash_drawer"],
    builtIn: true,
  },
  {
    id: "role-cashier",
    name: "Cashier",
    declaration: "Take orders and complete guest checkout.",
    permissions: ["pos", "checkout", "cash_drawer"],
    builtIn: true,
  },
];

export async function ensureRoleCatalog(): Promise<void> {
  await db.insert(posRoles).values(defaultRoles).onConflictDoNothing();
}

export async function listRoles(): Promise<PosRoleRecord[]> {
  await ensureRoleCatalog();
  return db.select().from(posRoles).orderBy(posRoles.name);
}

export async function roleSummaries(names: string[]): Promise<Array<{
  name: string;
  declaration: string;
  permissions: string[];
}>> {
  if (!names.length) return [];
  const rows = await db.select().from(posRoles).where(inArray(posRoles.name, names));
  return rows.map(({ name, declaration, permissions }) => ({ name, declaration, permissions }));
}

export async function rolePermissions(name: string, isManager: boolean): Promise<string[]> {
  if (name === "Manager") {
    return isManager ? [...rolePermissionKeys] : [];
  }
  const [role] = await db.select({ permissions: posRoles.permissions }).from(posRoles).where(eq(posRoles.name, name)).limit(1);
  return role?.permissions ?? [];
}

export async function roleAllows(name: string, isManager: boolean, permission: RolePermissionKey): Promise<boolean> {
  return (await rolePermissions(name, isManager)).includes(permission);
}

export function roleDto(role: PosRoleRecord) {
  return {
    id: role.id,
    name: role.name,
    declaration: role.declaration,
    permissions: role.permissions,
    builtIn: role.builtIn,
  };
}

export async function getRoleById(id: string): Promise<PosRoleRecord | null> {
  const [role] = await db.select().from(posRoles).where(eq(posRoles.id, id)).limit(1);
  return role ?? null;
}

export async function roleNamesExist(names: string[]): Promise<boolean> {
  if (!names.length) return true;
  const rows = await db.select({ name: posRoles.name }).from(posRoles).where(inArray(posRoles.name, names));
  return rows.length === new Set(names).size;
}
