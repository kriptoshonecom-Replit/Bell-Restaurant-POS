import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  ChevronRight,
  ChevronsUpDown,
  Laptop,
  Monitor,
  MonitorCog,
  Columns3,
  SlidersHorizontal,
  Smartphone,
  Store as StoreIcon,
  type LucideIcon,
} from "lucide-react";
import { loadBanners, pageUrl, type Banner, type NodeType, type Page, type Store } from "./data";

export const TYPE_ICON: Record<NodeType, LucideIcon> = {
  terminal: Monitor,
  kiosk: Smartphone,
  boh: Laptop,
  kds: Columns3,
};

const NAV: { page: Page; label: string; icon: LucideIcon }[] = [
  { page: "Navigator", label: "Stores and nodes", icon: StoreIcon },
  { page: "StoreSettings", label: "Store settings", icon: SlidersHorizontal },
  { page: "NodeSetup", label: "Node setup", icon: MonitorCog },
];

type ShellProps = {
  page: Page;
  banner: Banner;
  store: Store;
  children: ReactNode;
  footer?: ReactNode;
};

export function Shell({ page, banner, store, children, footer }: ShellProps) {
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
    <div className="bo">
      <aside className="bo-side">
        <a className="bo-logo" href={pageUrl("Navigator")}>
          <img src={`${import.meta.env.BASE_URL.replace(/\/$/, "")}/images/bell-logo.png`} alt="Bell" width={104} height={50} />
        </a>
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
              {loadBanners().map((b) => (
                <a key={b.id} href={pageUrl("Navigator", { store: b.stores[0].id })}>
                  <span>
                    <strong>{b.name}</strong>
                    <small>{b.stores.length} stores</small>
                  </span>
                  {b.id === banner.id && <Check size={17} aria-label="Current banner" />}
                </a>
              ))}
            </div>
          )}
        </div>
        <nav className="bo-nav" aria-label="Back office">
          {NAV.map(({ page: target, label, icon: Icon }) => (
            <a
              key={target}
              href={pageUrl(target, { store: store.id })}
              aria-current={target === page ? "page" : undefined}
            >
              <Icon size={18} />
              {label}
            </a>
          ))}
        </nav>
        <p className="bo-side-foot">Service, answered.</p>
      </aside>
      <main className="bo-main">
        <div className="bo-top">
          <nav className="bo-crumbs" aria-label="Location">
            <a href={pageUrl("Navigator", { store: banner.stores[0].id })}>{banner.name}</a>
            <ChevronRight size={14} />
            {page === "Navigator" ? (
              <span aria-current="page">{store.name}</span>
            ) : (
              <>
                <a href={pageUrl("Navigator", { store: store.id })}>{store.name}</a>
                <ChevronRight size={14} />
                <span aria-current="page">{page === "StoreSettings" ? "Settings" : "New node"}</span>
              </>
            )}
          </nav>
          <span className="bo-sample">Sample data</span>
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
