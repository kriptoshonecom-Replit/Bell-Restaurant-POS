import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  Contact,
  Users,
  CreditCard,
  Mail,
  ChevronRight,
  ChevronsUpDown,
  Building2,
  Laptop,
  UtensilsCrossed,
  Monitor,
  MonitorCog,
  Moon,
  Columns3,
  PencilRuler,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Store as StoreIcon,
  type LucideIcon,
} from "lucide-react";
import type { NodeType, OfficeBanner, OfficeStore } from "@workspace/api-client-react";

export type Page = "Navigator" | "BannerSettings" | "BannerMenus" | "StoreSettings" | "NodeSetup" | "FloorPlans" | "Guests" | "Staff" | "Payments" | "Email";
export type Go = (page: Page, storeId: string, nodeId?: string) => void;
export const TYPE_LABEL: Record<NodeType, string> = { terminal: "POS terminal", kiosk: "Kiosk", boh: "Back-of-house computer", kds: "Kitchen display" };

export const TYPE_ICON: Record<NodeType, LucideIcon> = {
  terminal: Monitor,
  kiosk: Smartphone,
  boh: Laptop,
  kds: Columns3,
};

const NAV: { page: Page; label: string; icon: LucideIcon }[] = [
  { page: "Navigator", label: "Stores and nodes", icon: StoreIcon },
  { page: "BannerSettings", label: "Banner settings", icon: Building2 },
  { page: "BannerMenus", label: "Banner menus", icon: UtensilsCrossed },
  { page: "StoreSettings", label: "Store settings", icon: SlidersHorizontal },
  { page: "NodeSetup", label: "Node setup", icon: MonitorCog },
  { page: "FloorPlans", label: "Floor design", icon: PencilRuler },
  { page: "Guests", label: "Guest CRM", icon: Contact },
  { page: "Staff", label: "Staff", icon: Users },
  { page: "Payments", label: "Payments", icon: CreditCard },
  { page: "Email", label: "Email", icon: Mail },
];

type ShellProps = {
  page: Page;
  banners: OfficeBanner[];
  banner: OfficeBanner;
  store: OfficeStore;
  go: Go;
  onSignOut: () => void;
  children: ReactNode;
  footer?: ReactNode;
  isDark: boolean;
  onToggleTheme: () => void;
  /** Unsaved changes: leaving would lose them. */
  dirty?: boolean;
};

export function Shell({ page, banners, banner, store, go: move, onSignOut, children, footer, isDark, onToggleTheme, dirty }: ShellProps) {
  const go: Go = (...to) => {
    if (dirty && !window.confirm("Leave without saving your changes?")) return;
    move(...to);
  };
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div className="bo" data-theme={isDark ? "dark" : "light"}>
      <aside className="bo-side">
        <button type="button" className="bo-logo bo-link" onClick={() => go("Navigator", store.id)}>
          <img src={`${import.meta.env.BASE_URL}${isDark ? "bell-logo.png" : "bell-logo-light.png"}`} alt="Bell" width={104} height={50} />
        </button>
        <div className="bo-banner" ref={menu}>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span>
              <small>Banner</small>
              <strong>{banner.name}</strong>
            </span>
            <ChevronsUpDown size={16} />
          </button>
          {open && (
            <div className="bo-menu">
              {banners.map((b) => (
                <button type="button" className="bo-link" key={b.id} onClick={() => { setOpen(false); go("Navigator", b.stores[0].id); }}>
                  <strong>{b.name}</strong> · {b.stores.length} {b.stores.length === 1 ? "store" : "stores"}
                  {b.id === banner.id && <Check size={15} aria-label="Current banner" />}
                </button>
              ))}
            </div>
          )}
        </div>
        <nav className="bo-nav" aria-label="Back office">
          {NAV.map(({ page: target, label, icon: Icon }) => (
            <button type="button" className="bo-nav-item" key={target} onClick={() => go(target, store.id)} aria-current={target === page ? "page" : undefined}>
              <Icon size={18} />
              {label}
            </button>
          ))}
        </nav>
        <div className="bo-side-foot">
          <p><a href={import.meta.env.BASE_URL}>Back to POS</a></p>
          <button type="button" className="bo-link" data-testid="button-office-sign-out" onClick={onSignOut}>Sign out</button>
        </div>
      </aside>
      <main className="bo-main">
        <div className="bo-top">
          <nav className="bo-crumbs" aria-label="Location">
            <span>{banner.name}</span>
            <ChevronRight size={14} />
            <span aria-current="page">{page === "BannerSettings" ? "Banner settings" : page === "BannerMenus" ? "Banner menus" : page === "Payments" || page === "Email" ? page : store.name}{page === "StoreSettings" ? " · Settings" : page === "NodeSetup" ? " · New node" : page === "FloorPlans" ? " · Floor design" : page === "Guests" ? " · Guests" : page === "Staff" ? " · Staff" : ""}</span>
          </nav>
          <div className="bo-top-actions">
            {store.current && !page.startsWith("Banner") && page !== "Payments" && page !== "Email" && <span className="bo-sample">This Bell's store</span>}
            <button type="button" className="bo-theme-toggle" aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"} aria-pressed={isDark} title={isDark ? "Switch to light theme" : "Switch to dark theme"} data-testid="button-office-theme" onClick={onToggleTheme}>
              {isDark ? <Sun size={15} /> : <Moon size={15} />}
              <span>{isDark ? "Light theme" : "Dark theme"}</span>
            </button>
          </div>
        </div>
        <div className="bo-scroll">{children}</div>
        {footer}
      </main>
    </div>
  );
}

export function Switch(props: { on: boolean; onChange: (v: boolean) => void; label: string; text?: string }) {
  return (
    <button
      type="button"
      role="switch"
      className="bo-switch"
      aria-checked={props.on}
      aria-label={props.label}
      onClick={() => props.onChange(!props.on)}
    >
      <i />
      <span>{props.text ?? (props.on ? "On" : "Off")}</span>
    </button>
  );
}

export function Select(props: {
  value: string;
  options: string[];
  onChange: (v: string) => void;
  label?: string;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <select
      id={props.id}
      className="bo-select"
      aria-label={props.label}
      value={props.value}
      disabled={props.disabled}
      onChange={(e) => props.onChange(e.target.value)}
    >
      {props.options.map((o) => (
        <option key={o}>{o}</option>
      ))}
    </select>
  );
}
