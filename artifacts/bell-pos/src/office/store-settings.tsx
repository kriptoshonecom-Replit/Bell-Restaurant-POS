import { useEffect, useRef, useState } from "react";
import { CornerDownRight, Lock, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import {
  getGetFloorPlanQueryKey,
  getGetOfficeStoreScheduleQueryKey,
  getGetStoreSettingsQueryKey,
  useGetFloorPlan,
  useGetOfficeStoreSchedule,
  useGetStoreSettings,
  useSaveOfficeStoreSchedule,
  useSaveStoreSettings,
} from "@workspace/api-client-react";
import type { StoreMenuOption } from "@workspace/api-client-react";
import { ORDER_TYPES, problem, SETTINGS as BASE, TIMES, type Locals, type SettingDef as Def, type SettingValue as Val } from "@workspace/db/store-settings";
import { errorText } from "@/session";
import { Select, Shell, Switch } from "./shell";
import type { PageProps } from "./index";
import { StoreBrand } from "./store-brand";
import { ScheduleEditor } from "@/schedule-editor";
import { AnnouncementManagement } from "./announcements";

type Origin = "inherited" | "local" | "locked";

const SECTIONS = [
  { id: "Details", note: "Who and where this store is" },
  { id: "Opening hours", note: "When guests can order" },
  { id: "Business day", note: "When one day's sales become the next" },
  { id: "Tax", note: "Applied to every order in this store" },
  { id: "Service charge", note: "Added to the bill before tips" },
  { id: "Tips", note: "What guests see when they pay" },
  { id: "Service areas", note: "Parts of this store that take orders" },
  { id: "POS menus", note: "Menus available on the main POS order screen" },
  { id: "Schedule", note: "Inherited shifts and store-specific overrides" },
  { id: "Announcements", note: "Important messages for store employees" },
];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function show(def: Def, v: Val): string {
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "string") return def.kind === "percent" ? `${v}%` : v;
  if ("order" in v) return v.on ? `On, ${v.order.toLowerCase()} orders` : "Off";
  return v.closed ? "Closed" : `${v.open} to ${v.close}`;
}

const ORIGIN = {
  inherited: { icon: CornerDownRight, text: "Inherited from banner" },
  local: { icon: Pencil, text: "Set locally" },
  locked: { icon: Lock, text: "Locked by banner" },
};

export function Control({ def, value, onChange }: { def: Def; value: Val; onChange: (v: Val) => void }) {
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

export function StoreSettings(props: PageProps) {
  const settings = useGetStoreSettings(props.store.id, { query: { queryKey: getGetStoreSettingsQueryKey(props.store.id), gcTime: 0, refetchOnWindowFocus: false } });
  if (!settings.data) return <Shell {...props} page="StoreSettings"><p className="muted">{settings.isError ? errorText(settings.error) : "Loading settings…"}</p></Shell>;
  return <SettingsForm
    key={props.store.id}
    {...props}
    initial={settings.data.locals as Locals}
    fromBanner={(settings.data.banner ?? {}) as Locals}
    initialPosMenuIds={settings.data.posMenuIds}
    availableMenus={settings.data.availableMenus}
  />;
}

function SettingsForm({ initial, fromBanner, initialPosMenuIds, availableMenus, ...props }: PageProps & {
  initial: Locals;
  fromBanner: Locals;
  initialPosMenuIds: string[] | null;
  availableMenus: StoreMenuOption[];
}) {
  const { banner, store, go, refresh } = props;
  const floorPlan = useGetFloorPlan({ query: { queryKey: getGetFloorPlanQueryKey(), enabled: store.current, gcTime: 0 } });
  const [saved, setSaved] = useState<Locals>(initial);
  const [draft, setDraft] = useState<Locals>(initial);
  const [savedPosMenuIds, setSavedPosMenuIds] = useState<string[] | null>(initialPosMenuIds);
  const [draftPosMenuIds, setDraftPosMenuIds] = useState<string[] | null>(initialPosMenuIds);
  const [scheduleDirty, setScheduleDirty] = useState(false);
  const [announcementDirty, setAnnouncementDirty] = useState(false);
  const [filter, setFilter] = useState<Origin | "all">("all");
  const [active, setActive] = useState(SECTIONS[0].id);
  const [adding, setAdding] = useState(false);
  const [areaName, setAreaName] = useState("");
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState("");
  const saving = useSaveStoreSettings();
  const holdUntil = useRef(0);

  const custom: Def[] = Object.keys(draft)
    .filter((k) => k.startsWith("area:") && !BASE.some((d) => d.id === k))
    .map((k) => ({ id: k, section: "Service areas", label: k.slice(5), help: "Only in this store", kind: "area", banner: null }));
  const defs = [...BASE.map((d) => ({ ...d, banner: fromBanner[d.id] ?? d.banner })), ...custom];
  const floorSections = floorPlan.data?.floors.map((floor) => floor.name.trim()).filter(Boolean) ?? [];
  const availableAreas = floorSections.filter((name) => !defs.some((d) => d.kind === "area" && d.label.toLowerCase() === name.toLowerCase()));
  const selectedArea = availableAreas.includes(areaName) ? areaName : availableAreas[0] ?? "";

  const originOf = (d: Def): Origin => (d.locked ? "locked" : d.id in draft ? "local" : "inherited");
  const count = (o: Origin) => defs.filter((d) => originOf(d) === o).length;
  const changed = [...new Set([...Object.keys(saved), ...Object.keys(draft)])].filter((k) => !same(saved[k], draft[k])).length
    + (same(savedPosMenuIds, draftPosMenuIds) ? 0 : 1);
  const invalid = defs.some((d) => d.id in draft && problem(d, draft[d.id]));
  const dirty = changed > 0;
  const availableMenuIds = new Set(availableMenus.map((menu) => menu.id));
  const missingAssignedMenus = draftPosMenuIds?.filter((id) => !availableMenuIds.has(id)).length ?? 0;
  const activeAssignedMenus = draftPosMenuIds === null
    ? availableMenus.filter((menu) => menu.active).length
    : availableMenus.filter((menu) => menu.active && draftPosMenuIds.includes(menu.id)).length;

  useEffect(() => {
    if (!dirty && !scheduleDirty && !announcementDirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, scheduleDirty, announcementDirty]);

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
  }, [filter]);

  const set = (id: string, v: Val) => {
    setDraft((d) => ({ ...d, [id]: v }));
    setJustSaved(false);
  };
  const reset = (id: string) => {
    setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== id)));
    setJustSaved(false);
  };

  const save = () => {
    setError("");
    const cleanPosMenuIds = draftPosMenuIds === null
      ? null
      : draftPosMenuIds.filter((id) => availableMenuIds.has(id));
    saving.mutate({ storeId: store.id, data: { locals: draft, posMenuIds: cleanPosMenuIds } }, {
      onSuccess: () => { setSaved(draft); setSavedPosMenuIds(cleanPosMenuIds); setDraftPosMenuIds(cleanPosMenuIds); setJustSaved(true); refresh(); },
      onError: (e) => setError(errorText(e)),
    });
  };

  const areaTaken = defs.some((d) => d.kind === "area" && d.label.toLowerCase() === selectedArea.toLowerCase());

  const footer = dirty ? (
    <div className="bo-savebar">
      <span role="status">
        {error ? error : invalid ? "Fix the highlighted value to save." : `${changed} unsaved ${changed === 1 ? "change" : "changes"} in ${store.name}`}
      </span>
      <div>
        <button type="button" className="bo-btn quiet" onClick={() => setDraft(saved)}>
          Discard
        </button>
        <button type="button" className="bo-btn primary" disabled={invalid || saving.isPending} onClick={save}>
          Save changes
        </button>
      </div>
    </div>
  ) : justSaved ? (
    <div className="bo-savebar">
      <span role="status">{store.name} settings saved.</span>
      <div>
        <button type="button" className="bo-btn quiet" onClick={() => setJustSaved(false)}>
          Dismiss
        </button>
      </div>
    </div>
  ) : null;

  return (
    <Shell {...props} page="StoreSettings" footer={footer} dirty={dirty || scheduleDirty || announcementDirty}>
      <header className="bo-head">
        <div>
          <h1>{store.name} settings</h1>
          <p>Values come from {banner.name} unless this store sets its own.</p>
        </div>
        <div style={{ width: 220 }} title={dirty || scheduleDirty || announcementDirty ? "Save or discard your changes to switch store" : undefined}>
          <Select label="Store" value={store.name} options={banner.stores.map((s) => s.name)} disabled={dirty || scheduleDirty || announcementDirty} onChange={(name) => go("StoreSettings", banner.stores.find((s) => s.name === name)!.id)} />
        </div>
      </header>

      <p className="bo-note">{store.current ? "Saving the sales tax rate changes what this POS charges on open and new bills. Bell saves the other settings but does not apply them yet." : "This store is not run by this Bell, so its settings are saved for later and not applied yet."}</p>

      <div className="bo-set">
        <nav className="bo-secnav" aria-label="Settings sections">
          {SECTIONS.map((s) => {
            const inSection = defs.filter((d) => d.section === s.id);
            const local = inSection.filter((d) => originOf(d) === "local").length;
            if (s.id === "POS menus" || s.id === "Schedule" || s.id === "Announcements") {
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-current={active === s.id ? "true" : undefined}
                  disabled={s.id === "POS menus" && filter !== "all" && filter !== "local"}
                  onClick={() => {
                    setActive(s.id);
                    holdUntil.current = performance.now() + 900;
                    document.querySelector(`[data-section="${s.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}
                >
                  {s.id}
                  {s.id === "POS menus" && draftPosMenuIds !== null && <span className="mono">{draftPosMenuIds.length}</span>}
                </button>
              );
            }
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
          <button type="button" onClick={() => document.querySelector('[data-section="Customization"]')?.scrollIntoView({ behavior: "smooth", block: "start" })}>
            Customization
          </button>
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
            if (s.id === "POS menus" || s.id === "Schedule" || s.id === "Announcements") return null;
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
                      if (!selectedArea || areaTaken) return;
                      set(`area:${selectedArea}`, { on: true, order: "Dine in" });
                      setAreaName("");
                      setAdding(false);
                    }}
                  >
                    {adding ? (
                      <>
                        {availableAreas.length > 0 ? (
                          <Select label="Floor-plan section" value={selectedArea} options={availableAreas} onChange={setAreaName} />
                        ) : (
                          <span className="bo-was" role="status">
                            {floorPlan.isError ? `Could not load floor-plan sections: ${errorText(floorPlan.error)}` : "No unassigned floor-plan sections are available."}
                          </span>
                        )}
                        {availableAreas.length > 0
                          ? <button className="bo-btn primary" disabled={!selectedArea || areaTaken}>Add area</button>
                          : floorPlan.isError && <button type="button" className="bo-btn" disabled={floorPlan.isFetching} onClick={() => void floorPlan.refetch()}>Retry</button>}
                        <button type="button" className="bo-btn quiet" onClick={() => setAdding(false)}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="bo-btn" disabled={!store.current || !floorPlan.data || availableAreas.length === 0} onClick={() => { setAreaName(availableAreas[0] ?? ""); setAdding(true); }}>
                        <Plus size={16} /> Add service area
                        </button>
                        {!store.current && <span className="bo-was">Only the active store has floor-plan sections to select.</span>}
                        {store.current && floorPlan.isLoading && <span className="bo-was">Loading floor-plan sections…</span>}
                        {store.current && floorPlan.isError && <><span className="bo-error">Could not load floor-plan sections: {errorText(floorPlan.error)}</span><button type="button" className="bo-btn" disabled={floorPlan.isFetching} onClick={() => void floorPlan.refetch()}>Retry</button></>}
                        {store.current && floorPlan.data && availableAreas.length === 0 && <span className="bo-was">All floor-plan sections already have service areas.</span>}
                      </>
                    )}
                  </form>
                )}
              </section>
            );
          })}
          {(filter === "all" || filter === "local") && <section className="bo-panel bo-menu-assignment" data-section="POS menus" aria-label="POS menus">
            <div className="bo-sechead">
              <h2>POS menu assignment</h2>
              <p>Online ordering has its own menu selection.</p>
            </div>
            <div className="bo-menu-controls">
              <div className="bo-label">
                Show all active menus
                <small>Otherwise, choose which available menus this store can use on the POS.</small>
              </div>
              <Switch
                on={draftPosMenuIds === null}
                label="Show all active menus"
                text={draftPosMenuIds === null ? "All active menus" : "Selected menus"}
                onChange={(all) => setDraftPosMenuIds(all ? null : availableMenus.filter((menu) => menu.active).map((menu) => menu.id))}
              />
              <span className="bo-origin local"><Pencil size={15} /> Set locally</span>
            </div>
            {activeAssignedMenus === 0 && <p className="bo-menu-warning" role="status">
              No active menus are assigned. The POS will not show any menu items.
            </p>}
            {draftPosMenuIds !== null && <>
              {missingAssignedMenus > 0 && <p className="bo-menu-warning" role="status">
                {missingAssignedMenus} assigned {missingAssignedMenus === 1 ? "menu is" : "menus are"} no longer available to this store and will be removed when you save.
              </p>}
              {availableMenus.length === 0
                ? <p className="bo-menu-empty">No store or banner menus are available.</p>
                : availableMenus.map((menu) => (
                  <label className="bo-menu-choice" key={menu.id}>
                    <input
                      type="checkbox"
                      aria-label={`Allow ${menu.name} on the POS`}
                      checked={draftPosMenuIds.includes(menu.id)}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setDraftPosMenuIds((current) => {
                          const selected = current ?? availableMenus.filter((entry) => entry.active).map((entry) => entry.id);
                          return checked ? [...selected, menu.id] : selected.filter((id) => id !== menu.id);
                        });
                      }}
                    />
                    <span className="bo-menu-choice-name">{menu.name}</span>
                    <span className="bo-menu-source">{menu.source === "banner" ? "Banner menu" : "Store menu"}</span>
                    {!menu.active && <span className="bo-menu-inactive">Inactive · hidden on POS</span>}
                  </label>
                ))}
            </>}
          </section>}
          <section className="bo-panel" data-section="Schedule" aria-label="Store schedule">
            <div className="bo-sechead">
              <h2>Store schedule</h2>
              <p>Weekly and date-specific shift overrides for {store.name}</p>
            </div>
            <StoreScheduleSection storeId={store.id} onDirtyChange={setScheduleDirty} />
          </section>
          <section className="bo-panel" data-section="Announcements" aria-label="Employee announcements">
            <div className="bo-sechead">
              <h2>Employee announcements</h2>
              <p>Create messages shown on the welcome and staff sign-in screens for {store.name}</p>
            </div>
            <AnnouncementManagement storeId={store.id} onDirtyChange={setAnnouncementDirty} />
          </section>
          {filter === "all" && <StoreBrand storeId={store.id} />}
        </div>
      </div>
    </Shell>
  );
}

function StoreScheduleSection({ storeId, onDirtyChange }: { storeId: string; onDirtyChange: (dirty: boolean) => void }) {
  const schedule = useGetOfficeStoreSchedule(storeId, {
    query: { queryKey: getGetOfficeStoreScheduleQueryKey(storeId), gcTime: 0, refetchOnWindowFocus: false },
  });
  const save = useSaveOfficeStoreSchedule();
  if (!schedule.data) {
    return <p className="muted">{schedule.isError ? errorText(schedule.error) : "Loading schedule…"}</p>;
  }
  return <ScheduleEditor
    key={JSON.stringify(schedule.data)}
    initial={schedule.data}
    busy={save.isPending}
    onDirtyChange={onDirtyChange}
    onSave={async (input) => {
      await save.mutateAsync({ storeId, data: input });
      await schedule.refetch();
    }}
  />;
}
