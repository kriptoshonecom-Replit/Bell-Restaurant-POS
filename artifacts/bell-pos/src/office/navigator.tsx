import { useState } from "react";
import { ChevronDown, Plus, Search, SlidersHorizontal, WifiOff } from "lucide-react";
import { useRenameNode, useRenewNodeCode, useSaveNodeMacAddress, useUnpairNode } from "@workspace/api-client-react";
import type { NodeType, OfficeNode, PairingCode } from "@workspace/api-client-react";
import { errorText } from "@/session";
import { Shell, TYPE_ICON, TYPE_LABEL } from "./shell";
import type { PageProps } from "./index";

const TYPES: { id: NodeType; label: string }[] = [
  { id: "terminal", label: "Terminals" },
  { id: "kiosk", label: "Kiosks" },
  { id: "kds", label: "Kitchen" },
  { id: "boh", label: "Back of house" },
];

const STATUS = { online: "Online", offline: "Offline", waiting: "Waiting to pair" };
const MAC_PATTERN = /^(?:[0-9a-f]{12}|(?:[0-9a-f]{2}:){5}[0-9a-f]{2}|(?:[0-9a-f]{2}-){5}[0-9a-f]{2})?$/i;
const seen = (at: string | null) => {
  if (!at) return "Never";
  const mins = Math.floor((Date.now() - new Date(at).getTime()) / 60000);
  return mins < 2 ? "Just now" : mins < 60 ? `${mins} min ago` : new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function Navigator(props: PageProps) {
  const { banner, store: chosen, go, refresh } = props;
  const [query, setQuery] = useState("");
  const [offlineOnly, setOfflineOnly] = useState(false);
  const [type, setType] = useState<NodeType | "all">("all");
  const [openId, setOpenId] = useState<string | null>(props.nodeId);
  const [mode, setMode] = useState<"view" | "rename" | "mac" | "unpair">("view");
  const [draft, setDraft] = useState("");
  const [macDraft, setMacDraft] = useState("");
  const [code, setCode] = useState<PairingCode | null>(null);
  const [error, setError] = useState("");
  const rename = useRenameNode();
  const saveMac = useSaveNodeMacAddress();
  const unpair = useUnpairNode();
  const renew = useRenewNodeCode();
  const done = { onSuccess: () => { setMode("view"); setError(""); refresh(); }, onError: (e: unknown) => setError(errorText(e)) };

  const q = query.trim().toLowerCase();
  const nodeHit = (n: OfficeNode) =>
    (!offlineOnly || n.status === "offline") && (!q || `${n.name} ${TYPE_LABEL[n.type]} ${n.use}`.toLowerCase().includes(q));
  const storeHit = (name: string) => !!q && name.toLowerCase().includes(q);
  const stores = banner.stores.filter(
    (s) => (!q && !offlineOnly) || s.nodes.some(nodeHit) || (storeHit(s.name) && !offlineOnly),
  );
  const store = stores.find((s) => s.id === chosen.id) ?? stores[0] ?? chosen;
  const matching = stores.length
    ? store.nodes.filter((n) => nodeHit(n) || (storeHit(store.name) && (!offlineOnly || n.status === "offline")))
    : [];
  const visible = matching.filter((n) => type === "all" || n.type === type);

  const all = banner.stores.flatMap((s) => s.nodes);
  const offline = all.filter((n) => n.status === "offline").length;

  const toggle = (id: string) => {
    setOpenId(openId === id ? null : id);
    setMode("view");
    setError("");
  };

  const clear = () => {
    setQuery("");
    setOfflineOnly(false);
    setType("all");
  };

  const name = draft.trim();
  const taken = store.nodes.some((n) => n.id !== openId && n.name.toLowerCase() === name.toLowerCase());
  const macValid = MAC_PATTERN.test(macDraft.trim());

  return (
    <Shell {...props} page="Navigator" store={store}>
      <header className="bo-head">
        <div>
          <h1>{banner.name}</h1>
          <p>
            {plural(banner.stores.length, "store")}, {plural(all.length, "node")}, {offline} offline.{banner.legal && ` Legal entity: ${banner.legal}`}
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
                  go("Navigator", s.id);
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
                      <span key={n.id} className={`bo-pip ${n.status === "online" ? "" : "off"}`} title={`${n.name}: ${STATUS[n.status].toLowerCase()}`}>
                        <Icon aria-hidden />
                      </span>
                    );
                  })}
                  {!s.nodes.length && <span className="small muted">Register its first node</span>}
                  <span className="sr">{s.nodes.filter((n) => n.status === "offline").length} offline</span>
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
                  <p>Service areas: {store.areas.join(", ") || "none"}</p>
                </div>
                <div className="bo-acts">
                  <button type="button" className="bo-btn" onClick={() => go("StoreSettings", store.id)}>
                    <SlidersHorizontal size={16} /> Settings
                  </button>
                  <button type="button" className="bo-btn primary" onClick={() => go("NodeSetup", store.id)}>
                    <Plus size={17} /> Register node
                  </button>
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
                        <span className={`bo-status ${n.status === "offline" ? "off" : n.status}`}>{STATUS[n.status]}</span>
                        <span className={n.status === "online" ? "muted" : ""}>{seen(n.lastSeenAt)}</span>
                        <ChevronDown size={17} />
                      </button>
                      {open && (
                        <div className="bo-detail">
                          {n.status === "offline" && (
                            <p className="small">
                              Bell last heard from this node: {seen(n.lastSeenAt).toLowerCase()}. Check that it has power and is on the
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
                              <dd>{n.pairedAt ? new Date(n.pairedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "Not yet"}</dd>
                            </div>
                            <div>
                              <dt>MAC address</dt>
                              <dd className="mono">{n.macAddress || "Not entered"}</dd>
                            </div>
                            <div>
                              <dt>Public IP (last connection)</dt>
                              <dd className="mono">{n.ipAddress || "Not reported yet"}</dd>
                            </div>
                          </dl>
                          <p className="small muted">This is the store network’s public IP. Devices on the same network can share it; it is not the node’s local DHCP address.</p>
                          {error && <p className="bo-error" role="alert">{error}</p>}
                          {code?.nodeId === n.id && n.status === "waiting" && <p role="status">Pairing code <strong className="mono">{code.code}</strong>, valid for 15 minutes.</p>}
                          {mode === "view" && (
                            <div className="bo-inline">
                              {n.status === "waiting" && <button type="button" className="bo-btn" onClick={() => renew.mutate({ nodeId: n.id }, { onSuccess: setCode, onError: done.onError })}>New pairing code</button>}
                              <button
                                type="button"
                                className="bo-btn"
                                onClick={() => {
                                  setMacDraft(n.macAddress ?? "");
                                  setMode("mac");
                                }}
                              >
                                Edit MAC
                              </button>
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
                                if (name && !taken) rename.mutate({ nodeId: n.id, data: { name } }, done);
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
                          {mode === "mac" && (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (macValid) saveMac.mutate({ nodeId: n.id, data: { macAddress: macDraft.trim() } }, done);
                              }}
                            >
                              <div className="bo-inline">
                                <input
                                  autoFocus
                                  className="bo-input"
                                  aria-label="Node MAC address"
                                  aria-invalid={!macValid}
                                  maxLength={17}
                                  placeholder="AA:BB:CC:DD:EE:FF"
                                  value={macDraft}
                                  onChange={(e) => setMacDraft(e.target.value)}
                                />
                                <button className="bo-btn primary" disabled={!macValid || saveMac.isPending}>
                                  Save MAC
                                </button>
                                <button type="button" className="bo-btn quiet" onClick={() => setMode("view")}>
                                  Cancel
                                </button>
                              </div>
                              <p className="small muted">Enter 12 hexadecimal digits, with optional colons or hyphens. Leave blank to clear.</p>
                              {!macValid && <p className="bo-error" role="alert">Use a valid 48-bit MAC address.</p>}
                            </form>
                          )}
                          {mode === "unpair" && (
                            <div className="bo-inline" role="alert">
                              <span>{n.name} will stop working until it is paired again.</span>
                              <button
                                type="button"
                                className="bo-btn danger"
                                onClick={() => unpair.mutate({ nodeId: n.id }, done)}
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
              <button type="button" className="bo-btn primary" onClick={() => go("NodeSetup", store.id)}>
                <Plus size={17} /> Register first node
              </button>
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
