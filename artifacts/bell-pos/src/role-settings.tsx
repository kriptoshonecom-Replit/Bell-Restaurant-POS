import { useState, type FormEvent } from 'react';
import { useCreateAdminRole, useUpdateAdminRole } from '@workspace/api-client-react';
import type { RolePermission, RoleRecord } from '@workspace/api-client-react';
import { errorText } from '@/session';

const accessAreas: Array<{ key: RolePermission; label: string; detail: string }> = [
  { key: 'pos', label: 'POS floor and orders', detail: 'Open the floor and work with tickets.' },
  { key: 'checkout', label: 'Checkout and payment actions', detail: 'Record card and cash payments.' },
  { key: 'kds', label: 'Kitchen display access', detail: 'Open KDS tickets and mark them ready or done.' },
  { key: 'manager_tools', label: 'Reports and manager tools', detail: 'Only applies to manager accounts; it cannot grant manager access.' },
  { key: 'cash_drawer', label: 'Cash drawer access', detail: 'Allow cash tenders that trigger the virtual drawer kick.' },
];

export function RoleSettingsPanel({ roles, onMessage, onRoleSaved }: {
  roles: RoleRecord[];
  onMessage: (message: string, tone?: 'success' | 'error') => void;
  onRoleSaved: (role: RoleRecord) => void;
}) {
  const createRole = useCreateAdminRole();
  const updateRole = useUpdateAdminRole();
  const [name, setName] = useState('');
  const [declaration, setDeclaration] = useState('');
  const [permissions, setPermissions] = useState<RolePermission[]>(['pos', 'checkout']);
  const [editing, setEditing] = useState<Record<string, { declaration: string; permissions: RolePermission[] }>>({});
  const busy = createRole.isPending || updateRole.isPending;

  const toggle = (current: RolePermission[], key: RolePermission) => current.includes(key)
    ? current.filter((permission) => permission !== key)
    : [...current, key];

  const create = (event: FormEvent) => {
    event.preventDefault();
    createRole.mutate({ data: { name: name.trim(), declaration: declaration.trim(), permissions } }, {
      onSuccess: (role) => {
        onRoleSaved(role);
        onMessage(`${role.name} role created.`);
        setName('');
        setDeclaration('');
        setPermissions(['pos', 'checkout']);
      },
      onError: (error) => onMessage(errorText(error), 'error'),
    });
  };

  const save = (role: RoleRecord) => {
    const draft = editing[role.id] ?? { declaration: role.declaration, permissions: role.permissions };
    updateRole.mutate({ roleId: role.id, data: draft }, {
      onSuccess: (updated) => {
        onRoleSaved(updated);
        onMessage(`${updated.name} role saved.`);
      },
      onError: (error) => onMessage(errorText(error), 'error'),
    });
  };

  return <section className="role-settings" aria-label="Role settings">
    <div className="dialog-copy">Create roles, state their responsibilities, and limit access. Manager-only safeguards cannot be granted by a custom role.</div>
    <form className="role-editor" onSubmit={create}>
      <h3>Create a role</h3>
      <label className="field-label">Role name
        <input className="field-input" required minLength={2} maxLength={40} data-testid="input-new-role-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Example: Host" />
      </label>
      <label className="field-label">Declaration
        <textarea className="field-input role-declaration-input" maxLength={240} data-testid="input-new-role-declaration" value={declaration} onChange={(event) => setDeclaration(event.target.value)} placeholder="Describe what this role is responsible for." />
      </label>
      <fieldset className="role-permissions">
        <legend>Access limitations</legend>
        {accessAreas.map(({ key, label, detail }) => <label className="role-permission" key={key}>
          <input type="checkbox" data-testid={`checkbox-new-role-${key}`} checked={permissions.includes(key)} onChange={() => setPermissions((current) => toggle(current, key))} />
          <span><strong>{label}</strong><small>{detail}</small></span>
        </label>)}
      </fieldset>
      <button className="button primary" data-testid="button-create-role" disabled={busy || !name.trim()}>Create role</button>
    </form>

    <div className="role-list">
      <h3>Existing roles</h3>
      {roles.length === 0 && <p className="dialog-copy">No roles have been created yet.</p>}
      {roles.map((role) => {
        const draft = editing[role.id] ?? { declaration: role.declaration, permissions: role.permissions };
        return <article className="role-card" key={role.id} data-testid={`role-card-${role.id}`}>
          <header><div><h4>{role.name}</h4><span>{role.builtIn ? 'Built-in role' : 'Custom role'}</span></div>
            <button className="button small" type="button" data-testid={`button-save-role-${role.id}`} disabled={busy} onClick={() => save(role)}>Save</button>
          </header>
          <label className="field-label">Declaration
            <textarea className="field-input role-declaration-input" maxLength={240} data-testid={`input-role-declaration-${role.id}`} value={draft.declaration} onChange={(event) => setEditing((current) => ({ ...current, [role.id]: { ...draft, declaration: event.target.value } }))} />
          </label>
          <fieldset className="role-permissions">
            <legend>Access limitations</legend>
            {accessAreas.map(({ key, label, detail }) => <label className="role-permission" key={key}>
              <input type="checkbox" data-testid={`checkbox-role-${role.id}-${key}`} checked={draft.permissions.includes(key)} onChange={() => setEditing((current) => ({ ...current, [role.id]: { ...draft, permissions: toggle(draft.permissions, key) } }))} />
              <span><strong>{label}</strong><small>{detail}</small></span>
            </label>)}
          </fieldset>
        </article>;
      })}
    </div>
  </section>;
}
