// Back office for managers: stores and nodes, store settings and node setup.
import { FormEvent, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getGetOfficeQueryKey, useGetOffice, useSignIn } from '@workspace/api-client-react';
import type { OfficeBanner, OfficeStore } from '@workspace/api-client-react';
import { errorText, setToken, useKept } from '@/session';
import { Shell, type Go, type Page } from './shell';
import { FloorDesigner } from '@/floor-designer';
import { Navigator } from './navigator';
import { StoreSettings } from './store-settings';
import { NodeSetup } from './node-setup';
import './office.css';

export type PageProps = { banners: OfficeBanner[]; banner: OfficeBanner; store: OfficeStore; nodeId: string | null; go: Go; refresh: () => void; onSignOut: () => void };

export default function Office() {
  const qc = useQueryClient();
  const signIn = useSignIn();
  const [signedIn, setSignedIn] = useKept('signedIn', false);
  const [at, setAt] = useKept<{ page: Page; storeId: string; nodeId?: string }>('at', { page: 'Navigator', storeId: '' });
  const [code, setCode] = useState('');
  const office = useGetOffice({ query: { queryKey: getGetOfficeQueryKey(), enabled: signedIn, refetchInterval: 30_000, retry: false } });
  const status = (office.error as { status?: number } | null)?.status;
  const signOut = () => { setToken(null); setSignedIn(false); qc.clear(); };
  useEffect(() => { if (status === 401) signOut(); }, [status]);

  if (!signedIn || status === 403) {
    const submit = (event: FormEvent) => {
      event.preventDefault();
      signIn.mutate({ data: { code } }, { onSuccess: (session) => { setCode(''); setToken(session.token); qc.clear(); setSignedIn(true); } });
    };
    return <main className="kitchen-screen">
      <form className="dialog" onSubmit={submit}>
        <h2>Bell back office</h2>
        <label className="field-label" htmlFor="office-code">Manager PIN or card</label>
        <input id="office-code" className="field-input" data-testid="input-office-code" type="password" autoFocus autoComplete="off" required minLength={4} value={code} onChange={(event) => setCode(event.target.value)} />
        {signIn.isError && <div className="error-banner" role="alert">{errorText(signIn.error)}</div>}
        {status === 403 && <div className="error-banner" role="alert">A manager account is required.</div>}
        <div className="dialog-actions">{status === 403 ? <button type="button" className="button" onClick={signOut}>Use another account</button> : <button className="button primary" data-testid="button-office-sign-in">Open</button>}</div>
      </form>
    </main>;
  }

  const banners = office.data?.banners ?? [];
  if (!banners.length) return <main className="kitchen-screen">{office.isError ? <div className="error-banner" role="alert">{errorText(office.error)} <button className="button small" onClick={() => void office.refetch()}>Retry</button></div> : <p>Loading back office…</p>}</main>;
  const banner = banners.find((b) => b.stores.some((s) => s.id === at.storeId)) ?? banners[0];
  const store = banner.stores.find((s) => s.id === at.storeId) ?? banner.stores[0];
  const props: PageProps = {
    banners, banner, store, nodeId: at.nodeId ?? null, onSignOut: signOut,
    go: (page, storeId, nodeId) => setAt({ page, storeId, nodeId }),
    refresh: () => void qc.invalidateQueries({ queryKey: getGetOfficeQueryKey() }),
  };
  if (at.page === 'StoreSettings') return <StoreSettings key={store.id} {...props} />;
  if (at.page === 'NodeSetup') return <NodeSetup key={store.id} {...props} />;
  if (at.page === 'FloorPlans') return <FloorPage {...props} />;
  return <Navigator {...props} />;
}

function FloorPage(props: PageProps) {
  const [dirty, setDirty] = useState(false);
  const own = props.banners.flatMap((banner) => banner.stores).find((store) => store.current);
  return <Shell {...props} page="FloorPlans" dirty={dirty}>
    {props.store.current ? <FloorDesigner onDirty={setDirty} /> : <p className="bo-note">Floor design is only for this Bell's own store. {own && <button type="button" className="bo-btn" onClick={() => props.go('FloorPlans', own.id)}>Open {own.name}</button>}</p>}
  </Shell>;
}
