// A store's own colours and logo, applied to the terminal and kitchen display.
import { useEffect, useState, type ChangeEvent } from 'react';
import { getGetBrandQueryKey, useGetBrand, type Brand } from '@workspace/api-client-react';
import { useLocation } from 'wouter';

const PALETTES: { name: string; primary: string | null; base: string | null }[] = [
  { name: 'Bell ember', primary: null, base: null },
  { name: 'Ocean', primary: '#2f9be0', base: '#1d3a52' },
  { name: 'Forest', primary: '#3fae6a', base: '#1f3d2e' },
  { name: 'Berry', primary: '#e0609f', base: '#43203a' },
  { name: 'Crimson', primary: '#e8584f', base: '#43221f' },
  { name: 'Violet', primary: '#9b7cf5', base: '#2a2350' },
  { name: 'Graphite', primary: '#c4ccd6', base: '#2b313a' },
];
const BELL = { primary: '#fa9d1f', base: '#1f1c19' };

function hsl(hex: string) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  // Black or white text on this colour, whichever reads better.
  const lum = [r, g, b].map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  return { h: Math.round(h * 60), s: Math.round(s * 100), l: Math.round(l * 100), ink: lum > 0.22 };
}

/** Bell's own lightness steps are kept, so text stays readable in both themes; only hue changes. */
function css({ primary, base }: Brand) {
  let out = '';
  if (base) {
    const { h, s } = hsl(base);
    const tone = (sat: number, light: number) => `${h} ${Math.round(Math.min(s, 60) * sat)}% ${light}%`;
    const set = (names: string, value: string) => names.split(' ').map((name) => `--${name}:${value};`).join('');
    out += `:root:root{${set('background', tone(0.6, 94))}${set('card popover', tone(0.6, 98))}${set('border card-border popover-border', tone(0.35, 83))}${set('input', tone(0.35, 78))}${set('secondary muted', tone(0.35, 88))}${set('accent', tone(0.45, 91))}${set('sidebar', tone(0.5, 18))}}`;
    out += `:root.dark{${set('background', tone(0.5, 11))}${set('card popover', tone(0.45, 15))}${set('border card-border popover-border', tone(0.3, 25))}${set('input', tone(0.3, 28))}${set('secondary', tone(0.3, 22))}${set('muted', tone(0.3, 20))}${set('accent', tone(0.4, 21))}${set('sidebar', tone(0.5, 9))}}`;
  }
  if (primary) {
    const { h, s, l, ink } = hsl(primary);
    const color = `${h} ${s}% ${l}%`;
    const text = ink ? '30 14% 10%' : '0 0% 100%';
    out += `:root:root,:root.dark{--primary:${color};--ring:${color};--sidebar-primary:${color};--sidebar-ring:${color};--chart-1:${color};--primary-foreground:${text};--sidebar-primary-foreground:${text};}`;
    out += `:root .kiosk-shell{--kiosk-emphasis:hsl(${h} ${s}% 34%)}:root.dark .kiosk-shell{--kiosk-emphasis:hsl(${h} ${s}% 70%)}`;
    out += `.kiosk-shell .welcome-start,.welcome-start:hover{background:hsl(var(--primary));border-color:hsl(var(--primary));color:hsl(var(--primary-foreground))}.welcome-start:hover,.button.primary:hover{filter:brightness(1.1)}.button.primary:hover{background:hsl(var(--primary))}.nav-button.active{color:hsl(var(--primary));background:hsl(var(--primary)/.12)}`;
  }
  return out;
}

export const useBrand = () => useGetBrand({ query: { queryKey: getGetBrandQueryKey(), refetchInterval: 30_000 } }).data;

/** Mounted once. The back office keeps the Bell look. */
export function BrandTheme() {
  const [path] = useLocation();
  const brand = useBrand();
  const styles = brand && !path.startsWith('/office') ? css(brand) : '';
  useEffect(() => {
    if (!styles) return;
    const tag = document.head.appendChild(document.createElement('style'));
    tag.textContent = styles;
    return () => tag.remove();
  }, [styles]);
  return null;
}

/** The picker used by Manage store and the back office. */
export function BrandEditor({ initial, inherited, locked = false, busy, onSave }: {
  initial: Brand;
  /** The banner's look, which empty choices follow. */
  inherited?: Brand;
  locked?: boolean; busy: boolean; onSave: (brand: Brand) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState('');
  const follows = Boolean(inherited && Object.values(inherited).some(Boolean));
  const own = locked ? { primary: null, base: null, logo: null } : draft;
  const logo = own.logo ?? inherited?.logo ?? null;
  const primary = own.primary ?? inherited?.primary ?? BELL.primary;
  const base = own.base ?? inherited?.base ?? null;
  const tone = base ? `hsl(${hsl(base).h} ${Math.round(Math.min(hsl(base).s, 60) * 0.5)}% 11%)` : BELL.base;
  const pickLogo = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 300_000) { setError('Choose a PNG, JPG or WebP picture under 300 KB.'); return; }
    const reader = new FileReader();
    reader.onload = () => { setError(''); setDraft((current) => ({ ...current, logo: String(reader.result) })); };
    reader.readAsDataURL(file);
  };
  return <div className="brand-editor">
    {locked && <div className="status-message" role="status">The banner sets this look for all its stores. Ask for permission to change it.</div>}
    {!locked && <><strong>Logo</strong>
    <div className="brand-colors">
      {logo && <img className="brand-logo-now" src={logo} alt="Current logo" />}
      <label className="button primary brand-upload">{draft.logo ? 'Replace logo' : 'Upload logo'}<input type="file" data-testid="brand-logo" accept="image/png,image/jpeg,image/webp" onChange={pickLogo} /></label>
      {draft.logo && <button type="button" className="button" onClick={() => setDraft({ ...draft, logo: null })}>{follows && inherited?.logo ? 'Use banner logo' : 'Use Bell logo'}</button>}
      <span>PNG, JPG or WebP, up to 300 KB. A transparent background works best.</span>
    </div>
    {error && <div className="error-banner" role="alert">{error}</div>}
    <strong>Colour palette</strong>
    <div className="brand-palettes">{PALETTES.map((palette) => <button type="button" key={palette.name} data-testid={`palette-${palette.name}`} aria-pressed={draft.primary === palette.primary && draft.base === palette.base} onClick={() => setDraft({ ...draft, primary: palette.primary, base: palette.base })}>
      <i style={{ background: palette.primary ?? BELL.primary }} /><i style={{ background: palette.base ?? BELL.base }} />{follows && !palette.primary ? 'Banner colours' : palette.name}
    </button>)}</div>
    <div className="brand-colors">
      <label>Brand colour<input type="color" data-testid="brand-primary" value={primary} onChange={(event) => setDraft({ ...draft, primary: event.target.value })} /></label>
      <label>Background tone<input type="color" data-testid="brand-base" value={draft.base ?? inherited?.base ?? BELL.base} onChange={(event) => setDraft({ ...draft, base: event.target.value })} /></label>
    </div>
    </>}
    <strong>Welcome screen preview</strong>
    <div className="brand-preview" style={{ background: tone }}>
      <img src={logo ?? `${import.meta.env.BASE_URL}bell-logo.png`} alt="Store logo" />
      <div>Service,<br /><em style={{ color: primary }}>answered.</em></div>
      <span style={{ background: primary, color: hsl(primary).ink ? '#221b10' : '#fff' }}>Begin shift</span>
    </div>
    {!locked && <div className="brand-colors"><button type="button" className="button primary" data-testid="button-save-brand" disabled={busy} onClick={() => onSave(draft)}>Save look</button></div>}
  </div>;
}
