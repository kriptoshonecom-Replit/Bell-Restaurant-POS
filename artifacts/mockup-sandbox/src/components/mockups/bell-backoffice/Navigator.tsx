import { useState } from "react";
import { ChevronDown, Plus, Search, SlidersHorizontal, WifiOff } from "lucide-react";
import "./_group.css";
import { Shell, TYPE_ICON } from "./_shared/Shell";
import {
  findStore,
  loadBanners,
  pageUrl,
  param,
  saveBanners,
  TYPE_LABEL,
  type BellNode,
  type NodeType,
} from "./_shared/data";

const TYPES: { id: NodeType; label: string }[] = [
  { id: "terminal", label: "Terminals" },
  { id: "kiosk", label: "Kiosks" },
  { id: "kds", label: "Kitchen" },
  { id: "boh", label: "Back of house" },
];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function Navigator() {
  const [banners, setBanners] = useState(loadBanners);
  const [storeId, setStoreId] = useState(param("store"));
  const [query, setQuery] = useState("");
  const [offlineOnly, setOfflineOnly] = useState(false);
  const [type, setType] = useState<NodeType | "all">("all");
  const [openId, setOpenId] = useState<string | null>(param("node"));
  const [mode, setMode] = useState<"view" | "rename" | "unpair">("view");
  const [draft, setDraft] = useState("");

  const { banner, store: chosen } = findStore(banners, storeId);
  const q = query.trim().toLowerCase();
  const nodeHit = (n: BellNode) =>
    (!offlineOnly || !n.online) && (!q || `${n.name} ${TYPE_LABEL[n.type]} ${n.use}`.toLowerCase().includes(q));
  const storeHit = (name: string) => !!q && name.toLowerCase().includes(q);
  const stores = banner.stores.filter(
    (s) => (!q && !offlineOnly) || s.nodes.some(nodeHit) || (storeHit(s.name) && !offlineOnly),
  );
  const store = stores.find((s) => s.id === chosen.id) ?? stores[0] ?? chosen;
  const matching = stores.length
    ? store.nodes.filter((n) => nodeHit(n) || (storeHit(store.name) && (!offlineOnly || !n.online)))
    : [];
  const visible = matching.filter((n) => type === "all" || n.type === type);

  const all = banner.stores.flatMap((s) => s.nodes);
  const offline = all.filter((n) => !n.online).length;

  const updateNodes = (fn: (nodes: BellNode[]) => BellNode[]) => {
    const next = banners.map((b) => ({
      ...b,
      stores: b.stores.map((s) => (s.id === store.id ? { ...s, nodes: fn(s.nodes) } : s)),
    }));
    setBanners(next);
    saveBanners(next);
    setMode("view");
  };

  const toggle = (id: string) => {
    setOpenId(openId === id ? null : id);
    setMode("view");
  };

  const clear = () => {
    setQuery("");
    setOfflineOnly(false);
    setType("all");
  };

  const name = draft.trim();
  const taken = store.nodes.some((n) => n.id !== openId && n.name.toLowerCase() === name.toLowerCase());

  return (
    <Shell page="Navigator" banner={banner} store={store}>
      <header className="bo-head">
        <div>
          <h1>{banner.name}</h1>
          <p>
            {plural(banner.stores.length, "store")}, {plural(all.length, "node")}, {offline} offline. Legal entity:{" "}
            {banner.legal}
          </p>
        </div>
        <div className="bo-tools">
          <div className="bo-search">
            <Search size={16} />
            <input
              className="bo-input"
              type="search"
              aria-label="Find a store or node"
              placeholder="Find a store or node"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="bo-seg">
            <button type="button" aria-pressed={offlineOnly} onClick={() => setOfflineOnly(!offlineOnly)}>
              <WifiOff size={16} /> Offline only
            </button>
          </div>
        </div>
      </header>

      <div className="bo-nv">
        <ul className="bo-stores" aria-label="Stores">
          {stores.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className="bo-store"
                aria-pressed={s.id === store.id}
                onClick={() => {
                  setStoreId(s.id);
                  setOpenId(null);
                  setType("all");
                }}
              >
                <span className="bo-store-top">
                  <strong>{s.name}</strong>
                  <span className="small muted">{s.nodes.length ? plural(s.nodes.length, "node") : "Not set up"}</span>
                </span>
                <span className="bo-pips">
                  {s.nodes.map((n) => {
                    const Icon = TYPE_ICON[n.type];
                    return (
                      <span key={n.id} className={`bo-pip ${n.online ? "" : "off"}`} title={`${n.name}: ${n.online ? "online" : "offline"}`}>
                        <Icon aria-hidden />
                      </span>
                    );
                  })}
                  {!s.nodes.length && <span className="small muted">Register its first node</span>}
                  <span className="sr">{s.nodes.filter((n) => !n.online).length} offline</span>
                </span>
              </button>
            </li>
          ))}
          {!stores.length && <li className="muted small">No stores match.</li>}
        </ul>

        <section className="bo-panel" aria-label={stores.length ? `${store.name} nodes` : "No results"}>
          {stores.length > 0 && (
            <>
              <div className="bo-sthead">
                <div>
                  <h2>{store.name}</h2>
                  <p>{store.address}</p>
                  <p>Service areas: {store.areas.join(", ")}</p>
                </div>
                <div className="bo-acts">
                  <a className="bo-btn" href={pageUrl("StoreSettings", { store: store.id })}>
                    <SlidersHorizontal size={16} /> Settings
                  </a>
                  <a className="bo-btn primary" href={pageUrl("NodeSetup", { store: store.id })}>
                    <Plus size={17} /> Register node
                  </a>
                </div>
              </div>
              {store.nodes.length > 0 && (
                <div className="bo-filter bo-seg">
                  <button type="button" aria-pressed={type === "all"} onClick={() => setType("all")}>
                    All <span className="mono">{matching.length}</span>
                  </button>
                  {TYPES.map((t) => {
                    const count = matching.filter((n) => n.type === t.id).length;
                    return count || type === t.id ? (
                      <button key={t.id} type="button" aria-pressed={type === t.id} onClick={() => setType(t.id)}>
                        {t.label} <span className="mono">{count}</span>
                      </button>
                    ) : null;
                  })}
                </div>
              )}
            </>
          )}

          {visible.length > 0 ? (
            <>
              <div className="bo-cols" aria-hidden>
                <span>Node</span>
                <span>Used for</span>
                <span>Status</span>
                <span>Last seen</span>
                <span />
              </div>
              <ul>
                {visible.map((n) => {
                  const Icon = TYPE_ICON[n.type];
                  const open = openId === n.id;
                  return (
                    <li key={n.id} className={`bo-node ${open ? "open" : ""}`}>
                      <button type="button" aria-expanded={open} onClick={() => toggle(n.id)}>
                        <span className="bo-nname">
                          <Icon />
                          <span>
                            <strong>{n.name}</strong>
                            <small>{TYPE_LABEL[n.type]}</small>
                          </span>
                        </span>
                        <span className="muted">{n.use}</span>
                        <span className={`bo-status ${n.online ? "" : "off"}`}>{n.online ? "Online" : "Offline"}</span>
                        <span className={n.online ? "muted" : ""}>{n.seen}</span>
                        <ChevronDown size={17} />
                      </button>
                      {open && (
                        <div className="bo-detail">
                          {!n.online && (
                            <p className="small">
                              Bell last heard from this node {n.seen.toLowerCase()}. Check that it has power and is on the
                              store network.
                            </p>
                          )}
                          <dl>
                            <div>
                              <dt>Node ID</dt>
                              <dd className="mono">{n.id}</dd>
                            </div>
                            <div>
                              <dt>Used for</dt>
                              <dd>{n.use}</dd>
                            </div>
                            <div>
                              <dt>Paired</dt>
                              <dd>{n.paired}</dd>
                            </div>
                          </dl>
                          {mode === "view" && (
                            <div className="bo-inline">
                              <button
                                type="button"
                                className="bo-btn"
                                onClick={() => {
                                  setDraft(n.name);
                                  setMode("rename");
                                }}
                              >
                                Rename
                              </button>
                              <button type="button" className="bo-btn danger" onClick={() => setMode("unpair")}>
                                Unpair node
                              </button>
                            </div>
                          )}
                          {mode === "rename" && (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (name && !taken) updateNodes((ns) => ns.map((x) => (x.id === n.id ? { ...x, name } : x)));
                              }}
                            >
                              <div className="bo-inline">
                                <input
                                  autoFocus
                                  className="bo-input"
                                  aria-label="Node name"
                                  aria-invalid={!name || taken}
                                  maxLength={28}
                                  value={draft}
                                  onChange={(e) => setDraft(e.target.value)}
                                />
                                <button className="bo-btn primary" disabled={!name || taken}>
                                  Save name
                                </button>
                                <button type="button" className="bo-btn quiet" onClick={() => setMode("view")}>
                                  Cancel
                                </button>
                              </div>
                              {taken && <p className="bo-error">Another node in {store.name} already has this name.</p>}
                            </form>
                          )}
                          {mode === "unpair" && (
                            <div className="bo-inline" role="alert">
                              <span>{n.name} will stop working until it is paired again.</span>
                              <button
                                type="button"
                                className="bo-btn danger"
                                onClick={() => updateNodes((ns) => ns.filter((x) => x.id !== n.id))}
                              >
                                Unpair {n.name}
                              </button>
                              <button type="button" className="bo-btn quiet" onClick={() => setMode("view")}>
                                Keep it
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : stores.length && !store.nodes.length ? (
            <div className="bo-empty">
              <h3>No nodes in {store.name} yet</h3>
              <p>Register a terminal, kiosk, kitchen display or back-of-house computer to start taking orders here.</p>
              <a className="bo-btn primary" href={pageUrl("NodeSetup", { store: store.id })}>
                <Plus size={17} /> Register first node
              </a>
            </div>
          ) : (
            <div className="bo-empty">
              <h3>Nothing matches</h3>
              <p>No store or node fits this search and these filters.</p>
              <button type="button" className="bo-btn" onClick={clear}>
                Clear search and filters
              </button>
            </div>
          )}
        </section>
      </div>
    </Shell>
  );
}
