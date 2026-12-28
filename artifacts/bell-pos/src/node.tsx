// This browser as a physical unit: pairing with the back office and saying it is online.
import { FormEvent, useEffect, useState, useSyncExternalStore } from 'react';
import { useNodeHeartbeat, usePairNode } from '@workspace/api-client-react';
import type { NodeIdentity } from '@workspace/api-client-react';
import { errorText } from '@/session';

type Paired = NodeIdentity & { token: string };
const KEY = 'bell-node';
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); window.addEventListener('storage', listener); return () => { listeners.delete(listener); window.removeEventListener('storage', listener); }; };
const save = (node: Paired | null) => {
  if (node) localStorage.setItem(KEY, JSON.stringify(node));
  else localStorage.removeItem(KEY);
  listeners.forEach((listener) => listener());
};

export function useNode(): Paired | null {
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(KEY));
  return raw ? JSON.parse(raw) as Paired : null;
}

/** Checks in every 30 seconds, picking up renames and unpairing. */
export function NodeHeartbeat() {
  const node = useNode();
  const { mutate } = useNodeHeartbeat();
  const token = node?.token;
  useEffect(() => {
    if (!token) return;
    const beat = () => mutate({ data: { token } }, {
      onSuccess: (identity) => save({ ...identity, token }),
      onError: (error) => { if ((error as { status?: number }).status === 404) save(null); },
    });
    beat();
    const timer = window.setInterval(beat, 30_000);
    return () => window.clearInterval(timer);
  }, [token]);
  return null;
}

export function PairUnit() {
  const node = useNode();
  const pair = usePairNode();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  if (node) return null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    pair.mutate({ data: { code: code.trim() } }, {
      onSuccess: (result) => {
        save({ ...result.node, token: result.token });
        setOpen(false);
        if (result.node.type === 'kds') window.location.assign(`${import.meta.env.BASE_URL}kitchen`);
        if (result.node.type === 'boh') window.location.assign(`${import.meta.env.BASE_URL}office`);
      },
    });
  };
  return <>
    <button type="button" className="pair-link" data-testid="button-pair-unit" onClick={() => { setOpen(true); setCode(''); pair.reset(); }}>Pair this unit</button>
    {open && <div className="shade" role="presentation"><form className="dialog" role="dialog" aria-modal="true" aria-labelledby="pair-title" onSubmit={submit}>
      <div className="dialog-head"><div><h2 id="pair-title">Pair this unit</h2><div className="dialog-copy">Enter the pairing code shown in the back office.</div></div></div>
      <input className="field-input" data-testid="input-pair-code" aria-label="Pairing code" autoFocus autoComplete="off" required minLength={6} maxLength={12} placeholder="ABC-123" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} />
      {pair.isError && <div className="pin-error" role="alert">{errorText(pair.error)}</div>}
      <div className="dialog-actions"><button type="button" className="button" onClick={() => setOpen(false)}>Cancel</button><button className="button primary" data-testid="button-confirm-pair" disabled={pair.isPending}>Pair</button></div>
    </form></div>}
  </>;
}
