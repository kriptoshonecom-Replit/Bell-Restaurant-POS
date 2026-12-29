// Back office for the Bell administrator: stores and nodes, store settings and node setup.
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getGetOfficeQueryKey, useGetOffice } from '@workspace/api-client-react';
import type { OfficeBanner, OfficeStore } from '@workspace/api-client-react';
import { errorText, setToken, useKept } from '@/session';
import { Shell, type Go, type Page } from './shell';
import { AdminSignIn } from './sign-in';
import { FloorDesigner } from '@/floor-designer';
import { Navigator } from './navigator';
import { StoreSettings } from './store-settings';
import { BannerSettings } from './banner-settings';
import { MenuManagement } from '@/menu-manager';
import { NodeSetup } from './node-setup';
import { GuestManager } from '@/guests';
import { OfficeStaff } from './staff';
import { ProviderSettingsPanel } from '@/provider-settings';
import { applySurfaceTheme, readSurfaceTheme, saveSurfaceTheme } from '@/surface-theme';
import './office.css';

export type PageProps = { banners: OfficeBanner[]; banner: OfficeBanner; store: OfficeStore; nodeId: string | null; go: Go; refresh: () => void; onSignOut: () => void; isDark: boolean; onToggleTheme: () => void };

export default function Office() {
  const [isDark, setIsDark] = useState(() => readSurfaceTheme('office'));
  useEffect(() => {
    document.title = 'Bell POS BOH';
    return () => { document.title = 'Bell POS'; };
  }, []);
  useEffect(() => {
    applySurfaceTheme(isDark);
    saveSurfaceTheme('office', isDark);
  }, [isDark]);

  const qc = useQueryClient();
  const [signedIn, setSignedIn] = useKept('signedIn', false);
  const [at, setAt] = useKept<{ page: Page; storeId: string; nodeId?: string }>('at', { page: 'Navigator', storeId: '' });
  const office = useGetOffice({ query: { queryKey: getGetOfficeQueryKey(), enabled: signedIn, refetchInterval: 30_000, retry: false } });
  const status = (office.error as { status?: number } | null)?.status;
  const signOut = () => { setToken(null); setSignedIn(false); qc.clear(); };
  useEffect(() => { if (status === 401) signOut(); }, [status]);

  if (!signedIn) return <AdminSignIn isDark={isDark} onToggleTheme={() => setIsDark((dark) => !dark)} onSignIn={(token) => { setToken(token); qc.clear(); setSignedIn(true); }} />;

  const banners = office.data?.banners ?? [];
  if (!banners.length) return <main className="kitchen-screen">{office.isError ? <div className="error-banner" role="alert">{errorText(office.error)} <button className="button small" onClick={() => void office.refetch()}>Retry</button></div> : <p>Loading back office…</p>}</main>;
  const banner = banners.find((b) => b.stores.some((s) => s.id === at.storeId)) ?? banners[0];
  const store = banner.stores.find((s) => s.id === at.storeId) ?? banner.stores[0];
  const props: PageProps = {
    banners, banner, store, nodeId: at.nodeId ?? null, onSignOut: signOut,
    isDark, onToggleTheme: () => setIsDark((dark) => !dark),
    go: (page, storeId, nodeId) => setAt({ page, storeId, nodeId }),
    refresh: () => void qc.invalidateQueries({ queryKey: getGetOfficeQueryKey() }),
  };
  if (at.page === 'BannerSettings') return <BannerSettings key={banner.id} {...props} />;
  if (at.page === 'BannerMenus') return <Shell {...props} page="BannerMenus"><MenuManagement key={banner.id} bannerId={banner.id} /></Shell>;
  if (at.page === 'StoreSettings') return <StoreSettings key={store.id} {...props} />;
  if (at.page === 'NodeSetup') return <NodeSetup key={store.id} {...props} />;
  if (at.page === 'FloorPlans') return <FloorPage {...props} />;
  if (at.page === 'Guests') return <Shell {...props} page="Guests"><GuestManager key={store.id} storeId={store.id} /></Shell>;
  if (at.page === 'Staff') return <OfficeStaff key={store.id} {...props} />;
  if (at.page === 'Payments' || at.page === 'Email') return <Shell {...props} page={at.page}><section className="bo-panel bo-provider"><ProviderSettingsPanel key={at.page} provider={at.page === 'Payments' ? 'stripe' : 'resend'} /></section></Shell>;
  return <Navigator {...props} />;
}

function FloorPage(props: PageProps) {
  const [dirty, setDirty] = useState(false);
  const own = props.banners.flatMap((banner) => banner.stores).find((store) => store.current);
  return <Shell {...props} page="FloorPlans" dirty={dirty}>
    {props.store.current ? <FloorDesigner onDirty={setDirty} /> : <p className="bo-note">Floor design is only for this Bell's own store. {own && <button type="button" className="bo-btn" onClick={() => props.go('FloorPlans', own.id)}>Open {own.name}</button>}</p>}
  </Shell>;
}
