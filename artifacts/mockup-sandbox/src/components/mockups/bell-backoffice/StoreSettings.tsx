import { useEffect, useRef, useState } from "react";
import { CornerDownRight, Lock, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import "./_group.css";
import { Select, Shell, Switch } from "./_shared/Shell";
import { findStore, loadBanners, param, read, saveBanners, write, type Store } from "./_shared/data";

type Hours = { open: string; close: string; closed: boolean };
type Area = { on: boolean; order: string };
type Val = string | boolean | Hours | Area;
type Kind = "text" | "percent" | "select" | "toggle" | "hours" | "area";
type Def = {
  id: string;
  section: string;
  label: string;
  help?: string;
  kind: Kind;
  /** null means the banner has no value, so the store always sets its own */
  banner: Val | null;
  locked?: boolean;
  options?: string[];
};
type Origin = "inherited" | "local" | "locked";
type Locals = Record<string, Val>;

const SECTIONS = [
  { id: "Details", note: "Who and where this store is" },
  { id: "Opening hours", note: "When guests can order" },
  { id: "Business day", note: "When one day's sales become the next" },
  { id: "Tax", note: "Applied to every order in this store" },
  { id: "Service charge", note: "Added to the bill before tips" },
  { id: "Tips", note: "What guests see when they pay" },
  { id: "Service areas", note: "Parts of this store that take orders" },
];

const ORDER_TYPES = ["Dine in", "Quick service", "Takeaway"];
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const hours = (open: string, close: string): Hours => ({ open, close, closed: false });

const BASE: Def[] = [
  { id: "name", section: "Details", label: "Store name", kind: "text", banner: null },
  { id: "address", section: "Details", label: "Address", help: "Printed on receipts", kind: "text", banner: null },
  { id: "phone", section: "Details", label: "Phone", kind: "text", banner: null },
  { id: "currency", section: "Details", label: "Currency", kind: "text", banner: "US dollar (USD)", locked: true },
  { id: "footer", section: "Details", label: "Receipt message", kind: "text", banner: "Thanks for eating with us" },
  { id: "h-week", section: "Opening hours", label: "Monday to Thursday", kind: "hours", banner: hours("11:00", "22:00") },
  { id: "h-fri", section: "Opening hours", label: "Friday", kind: "hours", banner: hours("11:00", "23:00") },
  { id: "h-sat", section: "Opening hours", label: "Saturday", kind: "hours", banner: hours("10:00", "23:00") },
  { id: "h-sun", section: "Opening hours", label: "Sunday", kind: "hours", banner: hours("10:00", "21:00") },
  { id: "day-end", section: "Business day", label: "Business day ends at", help: "Later sales count toward the next day", kind: "select", banner: "04:00", options: TIMES.slice(0, 13) },
  { id: "day-open", section: "Business day", label: "Orders still open", help: "What happens at business day end", kind: "select", banner: "Block end of day", locked: true },
  { id: "tax-rate", section: "Tax", label: "Sales tax rate", kind: "percent", banner: "8.25" },
  { id: "tax-incl", section: "Tax", label: "Menu prices include tax", kind: "toggle", banner: false, locked: true },
  { id: "tax-away", section: "Tax", label: "Tax takeaway orders", kind: "toggle", banner: true },
  { id: "sc-on", section: "Service charge", label: "Add a service charge", kind: "toggle", banner: true },
  { id: "sc-rate", section: "Service charge", label: "Service charge rate", kind: "percent", banner: "18" },
  { id: "sc-party", section: "Service charge", label: "Applies to", kind: "select", banner: "Parties of 6 or more", options: ["Every dine-in order", "Parties of 6 or more", "Parties of 8 or more", "Parties of 10 or more"] },
  { id: "sc-tax", section: "Service charge", label: "Tax the service charge", kind: "toggle", banner: true, locked: true },
  { id: "tip-on", section: "Tips", label: "Ask for a tip on card payments", kind: "toggle", banner: true },
  { id: "tip-set", section: "Tips", label: "Suggested tips", kind: "select", banner: "15%, 18%, 20%", options: ["10%, 12%, 15%", "15%, 18%, 20%", "18%, 20%, 22%", "18%, 22%, 25%"] },
  { id: "tip-base", section: "Tips", label: "Work out tips on", kind: "select", banner: "Subtotal before tax", locked: true },
  { id: "area:Dining room", section: "Service areas", label: "Dining room", kind: "area", banner: { on: true, order: "Dine in" } },
  { id: "area:Bar", section: "Service areas", label: "Bar", kind: "area", banner: { on: true, order: "Quick service" } },
  { id: "area:Takeaway", section: "Service areas", label: "Takeaway", kind: "area", banner: { on: true, order: "Takeaway" } },
];

function seedLocals(store: Store): Locals {
  const out: Locals = { name: store.name, address: store.address, phone: store.phone };
  for (const a of ["Dining room", "Bar", "Takeaway"]) {
    if (!store.areas.includes(a)) out[`area:${a}`] = { on: false, order: a === "Bar" ? "Quick service" : a === "Takeaway" ? "Takeaway" : "Dine in" };
  }
  if (store.id === "riverside") {
    out["h-fri"] = hours("11:00", "00:30");
    out["tax-rate"] = "8.875";
    out["tip-set"] = "18%, 20%, 22%";
    out["area:Bar"] = { on: true, order: "Dine in" };
  }
  return out;
}

const loadLocals = (store: Store) => read<Locals>(`settings:${store.id}`, seedLocals(store));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function show(def: Def, v: Val): string {
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "string") return def.kind === "percent" ? `${v}%` : v;
  if ("order" in v) return v.on ? `On, ${v.order.toLowerCase()} orders` : "Off";
  return v.closed ? "Closed" : `${v.open} to ${v.close}`;
}

function problem(def: Def, v: Val): string | null {
  if (def.kind === "text" && !String(v).trim()) return `${def.label} can't be empty`;
  if (def.kind === "percent" && (!/^\d+(\.\d{1,3})?$/.test(String(v)) || Number(v) > 100)) return "Enter a number from 0 to 100";
  return null;
}

const ORIGIN = {
  inherited: { icon: CornerDownRight, text: "Inherited from banner" },
  local: { icon: Pencil, text: "Set locally" },
  locked: { icon: Lock, text: "Locked by banner" },
};

function Control({ def, value, onChange }: { def: Def; value: Val; onChange: (v: Val) => void }) {
  if (typeof value === "boolean") return <Switch on={value} label={def.label} text={value ? "Yes" : "No"} onChange={onChange} />;
  if (typeof value === "object" && "order" in value)
    return (
      <div className="bo-area">
        <Switch on={value.on} label={`${def.label} takes orders`} onChange={(on) => onChange({ ...value, on })} />
        <Select label={`${def.label} order type`} value={value.order} options={ORDER_TYPES} disabled={!value.on} onChange={(order) => onChange({ ...value, order })} />
      </div>
    );
  if (typeof value === "object")
    return (
      <div className="bo-hours">
        <Select label={`${def.label} opens`} value={value.open} options={TIMES} disabled={value.closed} onChange={(open) => onChange({ ...value, open })} />
        <Select label={`${def.label} closes`} value={value.close} options={TIMES} disabled={value.closed} onChange={(close) => onChange({ ...value, close })} />
        <button type="button" aria-pressed={value.closed} onClick={() => onChange({ ...value, closed: !value.closed })}>
          Closed
        </button>
      </div>
    );
  if (def.kind === "select") return <Select label={def.label} value={value} options={def.options ?? [value]} onChange={onChange} />;
  const input = (
    <input
      className="bo-input"
      aria-label={def.label}
      aria-invalid={!!problem(def, value)}
      inputMode={def.kind === "percent" ? "decimal" : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
  return def.kind === "percent" ? (
    <div className="bo-suffix">
      {input}
      <span>%</span>
    </div>
  ) : (
    input
  );
}

export function StoreSettings() {
  const [banners, setBanners] = useState(loadBanners);
  const [storeId, setStoreId] = useState(param("store"));
  const { banner, store } = findStore(banners, storeId);
  const [saved, setSaved] = useState<Locals>(() => loadLocals(store));
  const [draft, setDraft] = useState<Locals>(saved);
  const [filter, setFilter] = useState<Origin | "all">("all");
  const [active, setActive] = useState(SECTIONS[0].id);
  const [adding, setAdding] = useState(false);
  const [areaName, setAreaName] = useState("");
  const [justSaved, setJustSaved] = useState(false);
  const holdUntil = useRef(0);

  const custom: Def[] = Object.keys(draft)
    .filter((k) => k.startsWith("area:") && !BASE.some((d) => d.id === k))
    .map((k) => ({ id: k, section: "Service areas", label: k.slice(5), help: "Only in this store", kind: "area", banner: null }));
  const defs = [...BASE, ...custom];

  const originOf = (d: Def): Origin => (d.locked ? "locked" : d.id in draft ? "local" : "inherited");
  const count = (o: Origin) => defs.filter((d) => originOf(d) === o).length;
  const changed = [...new Set([...Object.keys(saved), ...Object.keys(draft)])].filter((k) => !same(saved[k], draft[k])).length;
  const invalid = defs.some((d) => d.id in draft && problem(d, draft[d.id]));
  const dirty = changed > 0;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        if (performance.now() < holdUntil.current) return;
        const hit = entries.find((e) => e.isIntersecting);
        if (hit) setActive((hit.target as HTMLElement).dataset.section ?? "");
      },
      { rootMargin: "-25% 0px -65% 0px" },
    );
    document.querySelectorAll("[data-section]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [filter, storeId]);

  const set = (id: string, v: Val) => {
    setDraft((d) => ({ ...d, [id]: v }));
    setJustSaved(false);
  };
  const reset = (id: string) => {
    setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== id)));
    setJustSaved(false);
  };

  const save = () => {
    write(`settings:${store.id}`, draft);
    const areas = defs
      .filter((d) => d.kind === "area" && ((draft[d.id] ?? d.banner) as Area).on)
      .map((d) => d.label);
    const next = banners.map((b) => ({
      ...b,
      stores: b.stores.map((s) =>
        s.id === store.id ? { ...s, name: String(draft.name), address: String(draft.address), phone: String(draft.phone), areas } : s,
      ),
    }));
    saveBanners(next);
    setBanners(next);
    setSaved(draft);
    setJustSaved(true);
  };

  const pickStore = (name: string) => {
    const next = banner.stores.find((s) => s.name === name);
    if (!next) return;
    const locals = loadLocals(next);
    setStoreId(next.id);
    setSaved(locals);
    setDraft(locals);
    setJustSaved(false);
    setAdding(false);
  };

  const newArea = areaName.trim();
  const areaTaken = defs.some((d) => d.kind === "area" && d.label.toLowerCase() === newArea.toLowerCase());

  const footer = dirty ? (
    <div className="bo-savebar">
      <span role="status">
        {invalid ? "Fix the highlighted value to save." : `${changed} unsaved ${changed === 1 ? "change" : "changes"} in ${store.name}`}
      </span>
      <div>
        <button type="button" className="bo-btn quiet" onClick={() => setDraft(saved)}>
          Discard
        </button>
        <button type="button" className="bo-btn primary" disabled={invalid} onClick={save}>
          Save changes
        </button>
      </div>
    </div>
  ) : justSaved ? (
    <div className="bo-savebar">
      <span role="status">Saved. Every node in {store.name} now uses these settings.</span>
      <div>
        <button type="button" className="bo-btn quiet" onClick={() => setJustSaved(false)}>
          Dismiss
        </button>
      </div>
    </div>
  ) : null;

  return (
    <Shell page="StoreSettings" banner={banner} store={store} footer={footer}>
      <header className="bo-head">
        <div>
          <h1>{store.name} settings</h1>
          <p>Values come from {banner.name} unless this store sets its own.</p>
        </div>
        <div style={{ width: 220 }} title={dirty ? "Save or discard your changes to switch store" : undefined}>
          <Select label="Store" value={store.name} options={banner.stores.map((s) => s.name)} disabled={dirty} onChange={pickStore} />
        </div>
      </header>

      <div className="bo-set">
        <nav className="bo-secnav" aria-label="Settings sections">
          {SECTIONS.map((s) => {
            const inSection = defs.filter((d) => d.section === s.id);
            const local = inSection.filter((d) => originOf(d) === "local").length;
            return (
              <button
                key={s.id}
                type="button"
                aria-current={active === s.id ? "true" : undefined}
                disabled={filter !== "all" && !inSection.some((d) => originOf(d) === filter)}
                onClick={() => {
                  setActive(s.id);
                  holdUntil.current = performance.now() + 900;
                  document.querySelector(`[data-section="${s.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              >
                {s.id}
                {local > 0 && (
                  <span className="mono" title={`${local} set locally`}>
                    {local}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="bo-secs">
          <div className="bo-seg" role="group" aria-label="Show settings by source">
            <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
              All <span className="mono">{defs.length}</span>
            </button>
            {(["inherited", "local", "locked"] as const).map((o) => {
              const Icon = ORIGIN[o].icon;
              return (
                <button key={o} type="button" aria-pressed={filter === o} onClick={() => setFilter(o)}>
                  <Icon size={15} /> {ORIGIN[o].text} <span className="mono">{count(o)}</span>
                </button>
              );
            })}
          </div>

          {SECTIONS.map((s) => {
            const rows = defs.filter((d) => d.section === s.id && (filter === "all" || originOf(d) === filter));
            if (!rows.length) return null;
            return (
              <section key={s.id} className="bo-panel" data-section={s.id} aria-label={s.id}>
                <div className="bo-sechead">
                  <h2>{s.id}</h2>
                  <p>{s.note}</p>
                </div>
                {rows.map((d) => {
                  const origin = originOf(d);
                  const value = (d.id in draft ? draft[d.id] : d.banner) as Val;
                  const Icon = ORIGIN[origin].icon;
                  const error = origin === "local" ? problem(d, value) : null;
                  return (
                    <div key={d.id} className={`bo-row ${origin}`}>
                      <div className="bo-label">
                        {d.label}
                        {d.help && <small>{d.help}</small>}
                      </div>
                      <div>
                        {origin === "local" ? (
                          <>
                            <Control def={d} value={value} onChange={(v) => set(d.id, v)} />
                            {error && <p className="bo-error">{error}</p>}
                            {d.banner !== null && <p className="bo-was">Banner value: {show(d, d.banner)}</p>}
                          </>
                        ) : (
                          <span className={`bo-val ${origin}`}>{show(d, value)}</span>
                        )}
                      </div>
                      <span className={`bo-origin ${origin}`}>
                        <Icon size={15} />
                        {ORIGIN[origin].text}
                      </span>
                      {origin === "inherited" ? (
                        <button type="button" className="bo-btn" aria-label={`Override ${d.label}`} onClick={() => set(d.id, value)}>
                          Override
                        </button>
                      ) : origin === "local" && d.banner !== null ? (
                        <button type="button" className="bo-btn quiet" aria-label={`Reset ${d.label} to banner value`} onClick={() => reset(d.id)}>
                          <RotateCcw size={15} /> Reset
                        </button>
                      ) : origin === "local" && d.kind === "area" ? (
                        <button type="button" className="bo-btn quiet danger" aria-label={`Remove ${d.label}`} onClick={() => reset(d.id)}>
                          <Trash2 size={15} /> Remove
                        </button>
                      ) : (
                        <span />
                      )}
                    </div>
                  );
                })}
                {s.id === "Service areas" && filter === "all" && (
                  <form
                    className="bo-addarea"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!newArea || areaTaken) return;
                      set(`area:${newArea}`, { on: true, order: "Dine in" });
                      setAreaName("");
                      setAdding(false);
                    }}
                  >
                    {adding ? (
                      <>
                        <input autoFocus className="bo-input" aria-label="New service area name" placeholder="Terrace" maxLength={24} aria-invalid={areaTaken} value={areaName} onChange={(e) => setAreaName(e.target.value)} />
                        <button className="bo-btn primary" disabled={!newArea || areaTaken}>
                          {areaTaken ? "Already exists" : "Add area"}
                        </button>
                        <button type="button" className="bo-btn quiet" onClick={() => setAdding(false)}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button type="button" className="bo-btn" onClick={() => setAdding(true)}>
                        <Plus size={16} /> Add service area
                      </button>
                    )}
                  </form>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </Shell>
  );
}
