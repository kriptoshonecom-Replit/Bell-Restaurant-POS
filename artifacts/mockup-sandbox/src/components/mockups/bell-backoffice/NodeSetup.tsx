import { useEffect, useState, type ReactNode } from "react";
import { Check, CreditCard, HandPlatter, Minus, Plus, RefreshCw } from "lucide-react";
import "./_group.css";
import { Select, Shell, Switch, TYPE_ICON } from "./_shared/Shell";
import { findStore, loadBanners, pageUrl, param, saveBanners, TYPE_LABEL, type NodeType } from "./_shared/data";

const TYPES: NodeType[] = ["terminal", "kiosk", "boh", "kds"];
const NAMES: Record<NodeType, string[]> = {
  terminal: ["Terrace till", "Front counter", "Upstairs bar", "Host stand"],
  kiosk: ["Lobby kiosk", "Kiosk by the door", "Kiosk by the window"],
  boh: ["Back office", "Stockroom computer", "Manager's desk"],
  kds: ["Fryer screen", "Hot line", "Collection screen"],
};
const STATIONS = ["Grill", "Fryer", "Cold", "Bar", "Pass"];
const REPORTS = ["Sales", "Staff hours", "Tips", "Stock"];
const CODE_SECONDS = 15 * 60;

function newCode() {
  const set = "ACDEFGHJKMNPQRTUVWXY34679";
  const pick = () => Array.from({ length: 3 }, () => set[Math.floor(Math.random() * set.length)]).join("");
  return `${pick()}-${pick()}`;
}

const DEFAULTS = {
  area: "Dining room",
  order: "Dine in",
  printer: "Front receipt printer",
  drawer: true,
  pinpad: "Counter PIN pad",
  menu: "All-day self-order menu",
  reader: "Built-in card reader",
  counter: false,
  idle: "Tap to order",
  idleAfter: 60,
  office: "Managers only",
  reports: ["Sales", "Staff hours"],
  eod: true,
  stations: ["Grill", "Fryer"],
  layout: "Columns",
  warn: 8,
  late: 14,
  sound: true,
};
type Config = typeof DEFAULTS;

function Opt({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <div>
      <span className="bo-flabel">
        {label}
        {help && <small>{help}</small>}
      </span>
      <div>{children}</div>
    </div>
  );
}

function One({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <div className="bo-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)}>
          {o}
        </button>
      ))}
    </div>
  );
}

function Many({ label, value, options, onChange }: { label: string; value: string[]; options: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="bo-seg" role="group" aria-label={label}>
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <button key={o} type="button" aria-pressed={on} onClick={() => onChange(options.filter((x) => (x === o ? !on : value.includes(x))))}>
            {on && <Check size={15} />}
            {o}
          </button>
        );
      })}
    </div>
  );
}

function Stepper(props: { label: string; value: number; min: number; max: number; step?: number; unit: string; onChange: (v: number) => void }) {
  const step = props.step ?? 1;
  return (
    <div className="bo-step" role="group" aria-label={props.label}>
      <button type="button" aria-label={`Less: ${props.label}`} disabled={props.value - step < props.min} onClick={() => props.onChange(props.value - step)}>
        <Minus size={16} />
      </button>
      <output className="mono">
        {props.value} {props.unit}
      </output>
      <button type="button" aria-label={`More: ${props.label}`} disabled={props.value + step > props.max} onClick={() => props.onChange(props.value + step)}>
        <Plus size={16} />
      </button>
    </div>
  );
}

/** Drawing of the unit; its screen follows the choices in the form. */
function Unit({ type, name, c }: { type: NodeType; name: string; c: Config }) {
  return (
    <div className={`bo-dev ${type}`} aria-hidden>
      <div className="bo-scr">
        {type === "terminal" && (
          <>
            <header>
              <span>{name}</span>
              <span>{c.order}</span>
            </header>
            <span className="muted">{c.area}</span>
            <div className="bo-tiles">
              {Array.from({ length: 6 }, (_, i) => (
                <i key={i} className={i === 5 ? "hot" : ""} />
              ))}
            </div>
          </>
        )}
        {type === "kiosk" && (
          <>
            {c.idle === "Menu highlights" ? (
              <div className="bo-tiles" style={{ gridTemplateColumns: "1fr 1fr" }}>
                {Array.from({ length: 6 }, (_, i) => (
                  <i key={i} />
                ))}
              </div>
            ) : (
              <div className="bo-idle">
                <HandPlatter size={30} />
                {c.idle === "Store name" ? name : "Hungry?"}
              </div>
            )}
            <div className="bo-tap">Tap to order</div>
          </>
        )}
        {type === "boh" && (
          <>
            <header>
              <span>{name}</span>
              <span>{c.eod ? "End of day" : ""}</span>
            </header>
            <span className="muted">{c.reports.join(", ") || "No reports"}</span>
            <div className="bo-bars">
              {(c.reports.length ? [38, 55, 47, 72, 91, 80, 44] : []).map((h, i) => (
                <i key={i} style={{ height: `${h}%` }} />
              ))}
            </div>
          </>
        )}
        {type === "kds" && (
          <>
            <header>
              <span>{name}</span>
              <span>{c.stations.length === STATIONS.length ? "All stations" : c.stations.slice(0, 3).join(", ")}</span>
            </header>
            <div className={`bo-tk ${c.layout.toLowerCase()}`}>
              {Array.from({ length: c.layout === "Grid" ? 6 : 4 }, (_, i) => (
                <i key={i} />
              ))}
            </div>
          </>
        )}
      </div>
      <div className="bo-foot" />
      {type === "terminal" && c.drawer && <div className="bo-drawer" />}
    </div>
  );
}

export function NodeSetup() {
  const [banners, setBanners] = useState(loadBanners);
  const [storeId, setStoreId] = useState(param("store"));
  const { banner, store } = findStore(banners, storeId);
  const [type, setType] = useState<NodeType>(() => TYPES.find((t) => t === param("type")) ?? "terminal");
  const [name, setName] = useState(() => NAMES[type].find((n) => !store.nodes.some((x) => x.name === n)) ?? "");
  const [config, setConfig] = useState<Config>(DEFAULTS);
  const [code, setCode] = useState(newCode);
  const [left, setLeft] = useState(CODE_SECONDS);
  const [stage, setStage] = useState<"edit" | "waiting" | "done">("edit");
  const [doneId, setDoneId] = useState("");

  useEffect(() => {
    if (stage === "done") return;
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [stage]);

  const set = <K extends keyof Config>(key: K, value: Config[K]) => setConfig((c) => ({ ...c, [key]: value }));
  const area = store.areas.includes(config.area) ? config.area : store.areas[0] ?? "None";
  const c: Config = { ...config, area };

  const clean = name.trim();
  const taken = stage !== "done" && store.nodes.some((n) => n.name.toLowerCase() === clean.toLowerCase());
  const nameError = !clean ? "Give this node a name" : taken ? `${store.name} already has a node called ${clean}` : null;
  const optionError = type === "kds" && !c.stations.length ? "Choose at least one station" : null;
  const blocked = !!nameError || !!optionError;
  const free = NAMES[type].filter((n) => !store.nodes.some((x) => x.name === n) && n !== clean).slice(0, 3);
  const expired = left === 0;
  const locked = stage !== "edit";

  const chooseType = (t: NodeType) => {
    setType(t);
    setName(NAMES[t].find((n) => !store.nodes.some((x) => x.name === n)) ?? "");
  };
  const refresh = () => {
    setCode(newCode());
    setLeft(CODE_SECONDS);
  };

  const finish = () => {
    const id = `ND-${2000 + Math.floor(Math.random() * 7000)}`;
    const use =
      type === "kds"
        ? c.stations.length === STATIONS.length ? "All stations" : c.stations.join(", ")
        : type === "boh"
          ? [c.reports.length ? "Reports" : "", c.eod ? "end of day" : ""].filter(Boolean).join(", ") || "Back office"
          : type === "kiosk" ? "Self-order" : area;
    const paired = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    const next = banners.map((b) => ({
      ...b,
      stores: b.stores.map((s) =>
        s.id === store.id ? { ...s, nodes: [...s.nodes, { id, type, name: clean, use, online: true, seen: "Just now", paired }] } : s,
      ),
    }));
    setBanners(next);
    saveBanners(next);
    setDoneId(id);
    setStage("done");
  };

  const again = () => {
    refresh();
    setStage("edit");
    setConfig(DEFAULTS);
    chooseType(type);
  };

  return (
    <Shell page="NodeSetup" banner={banner} store={store}>
      <header className="bo-head">
        <div>
          <h1>Register a node to {store.name}</h1>
          <p>Set it up here, then enter the pairing code on the unit.</p>
        </div>
      </header>

      <div className="bo-ns">
        <fieldset className="bo-form" disabled={locked}>
          <section>
            <h2>What kind of unit is it?</h2>
            <div className="bo-types" role="radiogroup" aria-label="Node type">
              {TYPES.map((t) => {
                const Icon = TYPE_ICON[t];
                return (
                  <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => chooseType(t)}>
                    <Icon size={25} strokeWidth={1.7} />
                    {TYPE_LABEL[t]}
                  </button>
                );
              })}
            </div>
          </section>

          <section>
            <h2>Name and store</h2>
            <div className="bo-two">
              <div className="bo-field">
                <label htmlFor="node-name">Node name</label>
                <input id="node-name" className="bo-input" maxLength={28} value={name} aria-invalid={!!nameError && !locked} onChange={(e) => setName(e.target.value)} />
                {nameError && !locked && <p className="bo-error">{nameError}</p>}
              </div>
              <div className="bo-field">
                <label htmlFor="node-store">Store</label>
                <Select
                  id="node-store"
                  value={store.name}
                  options={banner.stores.map((s) => s.name)}
                  onChange={(v) => setStoreId(banner.stores.find((s) => s.name === v)?.id ?? null)}
                />
              </div>
            </div>
            {free.length > 0 && (
              <div className="bo-sugg">
                Name it after where it stands:
                {free.map((s) => (
                  <button key={s} type="button" onClick={() => setName(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </section>

          <section>
            <h2>{TYPE_LABEL[type]} settings</h2>
            <div className="bo-panel bo-opts">
              {type === "terminal" && (
                <>
                  <Opt label="Default area" help={`From ${store.name} settings`}>
                    <One label="Default area" value={area} options={store.areas} onChange={(v) => set("area", v)} />
                  </Opt>
                  <Opt label="Default order type">
                    <One label="Default order type" value={c.order} options={["Dine in", "Quick service", "Takeaway"]} onChange={(v) => set("order", v)} />
                  </Opt>
                  <Opt label="Receipt printer">
                    <Select label="Receipt printer" value={c.printer} options={["Front receipt printer", "Bar receipt printer", "No printer"]} onChange={(v) => set("printer", v)} />
                  </Opt>
                  <Opt label="Cash drawer">
                    <Switch label="Cash drawer" on={c.drawer} text={c.drawer ? "Connected, opens on cash sales" : "No cash drawer"} onChange={(v) => set("drawer", v)} />
                  </Opt>
                  <Opt label="PIN pad">
                    <Select label="PIN pad" value={c.pinpad} options={["Counter PIN pad", "Handheld PIN pad", "No PIN pad"]} onChange={(v) => set("pinpad", v)} />
                  </Opt>
                </>
              )}
              {type === "kiosk" && (
                <>
                  <Opt label="Self-order menu">
                    <Select label="Self-order menu" value={c.menu} options={["All-day self-order menu", "Breakfast self-order menu", "Drinks and snacks"]} onChange={(v) => set("menu", v)} />
                  </Opt>
                  <Opt label="Card payment">
                    <Select label="Card payment" value={c.reader} options={["Built-in card reader", "Attached PIN pad", "No card payment"]} onChange={(v) => set("reader", v)} />
                  </Opt>
                  <Opt label="Pay at the counter">
                    <Switch label="Pay at the counter" on={c.counter} text={c.counter ? "Guests can choose it" : "Not offered"} onChange={(v) => set("counter", v)} />
                  </Opt>
                  <Opt label="Idle screen">
                    <One label="Idle screen" value={c.idle} options={["Tap to order", "Menu highlights", "Store name"]} onChange={(v) => set("idle", v)} />
                  </Opt>
                  <Opt label="Return to idle after" help="Clears an abandoned order">
                    <Stepper label="Return to idle after" value={c.idleAfter} min={30} max={180} step={15} unit="sec" onChange={(v) => set("idleAfter", v)} />
                  </Opt>
                </>
              )}
              {type === "boh" && (
                <>
                  <Opt label="Back office access" help="Who can sign in here">
                    <One label="Back office access" value={c.office} options={["Managers only", "Managers and leads", "No access"]} onChange={(v) => set("office", v)} />
                  </Opt>
                  <Opt label="Reports">
                    <Many label="Reports" value={c.reports} options={REPORTS} onChange={(v) => set("reports", v)} />
                  </Opt>
                  <Opt label="End of day" help="Count cash and close the day">
                    <Switch label="End of day" on={c.eod} text={c.eod ? "Can be run from this node" : "Not on this node"} onChange={(v) => set("eod", v)} />
                  </Opt>
                </>
              )}
              {type === "kds" && (
                <>
                  <Opt label="Stations" help="Items shown on this screen">
                    <Many label="Stations" value={c.stations} options={STATIONS} onChange={(v) => set("stations", v)} />
                    {optionError && <p className="bo-error">{optionError}</p>}
                  </Opt>
                  <Opt label="Layout">
                    <One label="Layout" value={c.layout} options={["Columns", "Grid", "List"]} onChange={(v) => set("layout", v)} />
                  </Opt>
                  <Opt label="Turn orange after">
                    <Stepper label="Turn orange after" value={c.warn} min={2} max={c.late - 1} unit="min" onChange={(v) => set("warn", v)} />
                  </Opt>
                  <Opt label="Turn red after">
                    <Stepper label="Turn red after" value={c.late} min={c.warn + 1} max={45} unit="min" onChange={(v) => set("late", v)} />
                  </Opt>
                  <Opt label="Sound when late">
                    <Switch label="Sound when late" on={c.sound} onChange={(v) => set("sound", v)} />
                  </Opt>
                </>
              )}
            </div>
          </section>
        </fieldset>

        <aside className="bo-panel bo-pair" aria-label="Pairing">
          <div className="bo-stage">
            <Unit type={type} name={clean || "Unnamed node"} c={c} />
          </div>
          <div className="bo-pairbody">
            <div>
              <h2>{clean || "Unnamed node"}</h2>
              <p className="muted small">
                {TYPE_LABEL[type]} in {store.name}
              </p>
            </div>

            {stage === "done" ? (
              <>
                <p role="status">
                  <span className="bo-status">Online</span>
                </p>
                <p className="small muted">Paired as <span className="mono">{doneId}</span> and ready to use.</p>
                <a className="bo-btn primary wide" href={pageUrl("Navigator", { store: store.id, node: doneId })}>
                  View in {store.name}
                </a>
                <button type="button" className="bo-btn wide" onClick={again}>
                  Register another
                </button>
              </>
            ) : (
              <>
                <div>
                  <span className="bo-flabel">Pairing code</span>
                  <div className={`bo-code ${expired ? "dead" : ""}`}>
                    <output>{code}</output>
                    <button type="button" className="bo-btn quiet" aria-label="Get a new pairing code" title="Get a new pairing code" onClick={refresh}>
                      <RefreshCw size={17} />
                    </button>
                  </div>
                  <p className="bo-hint">
                    {expired ? (
                      "This code has expired. Get a new one."
                    ) : (
                      <>
                        Open Bell on the unit and enter this code. Expires in{" "}
                        <span className="mono">
                          {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
                        </span>
                      </>
                    )}
                  </p>
                </div>
                {stage === "edit" ? (
                  <button type="button" className="bo-btn primary wide" disabled={blocked || expired} onClick={() => setStage("waiting")}>
                    Save and pair
                  </button>
                ) : (
                  <>
                    <p className="small" role="status">
                      Settings saved. Waiting for the unit to enter the code.
                    </p>
                    <button type="button" className="bo-btn primary wide" disabled={expired} onClick={finish}>
                      I've entered the code
                    </button>
                    <button type="button" className="bo-btn quiet wide" onClick={() => setStage("edit")}>
                      Back to editing
                    </button>
                  </>
                )}
                {type === "kiosk" && c.reader === "No card payment" && !c.counter && (
                  <p className="bo-error">
                    <CreditCard size={14} style={{ display: "inline", verticalAlign: "-2px" }} /> Guests can't pay at this kiosk yet. Turn on card
                    payment or pay at the counter.
                  </p>
                )}
              </>
            )}
          </div>
        </aside>
      </div>
    </Shell>
  );
}
