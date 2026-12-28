/* Sample data only. Edits live in sessionStorage so the three pages stay in step. */
export type NodeType = "terminal" | "kiosk" | "boh" | "kds";

export type BellNode = {
  id: string;
  type: NodeType;
  name: string;
  use: string;
  online: boolean;
  seen: string;
  paired: string;
};

export type Store = {
  id: string;
  name: string;
  address: string;
  phone: string;
  areas: string[];
  nodes: BellNode[];
};

export type Banner = { id: string; name: string; legal: string; stores: Store[] };

export const TYPE_LABEL: Record<NodeType, string> = {
  terminal: "POS terminal",
  kiosk: "Kiosk",
  boh: "Back-of-house computer",
  kds: "Kitchen display",
};

let serial = 1040;
function n(type: NodeType, name: string, use: string, seen = "Just now", online = true): BellNode {
  serial += 7;
  return { id: `ND-${serial}`, type, name, use, online, seen, paired: "14 Mar 2025" };
}

const seed: Banner[] = [
  {
    id: "copper-lane",
    name: "Copper Lane Kitchens",
    legal: "Copper Lane Kitchens Sample LLC",
    stores: [
      {
        id: "riverside",
        name: "Riverside",
        address: "12 Sample Street, Riverside",
        phone: "555-0142",
        areas: ["Dining room", "Bar", "Takeaway"],
        nodes: [
          n("terminal", "Host stand", "Dining room"),
          n("terminal", "Bar till", "Bar"),
          n("terminal", "Patio handheld", "Dining room", "42 min ago", false),
          n("kiosk", "Entrance kiosk", "Takeaway"),
          n("kds", "Grill screen", "Grill, Fryer"),
          n("kds", "Pass screen", "All stations", "1 min ago"),
          n("boh", "Manager's office", "Reports, end of day", "3 min ago"),
        ],
      },
      {
        id: "old-mill",
        name: "Old Mill",
        address: "48 Example Road, Old Mill",
        phone: "555-0167",
        areas: ["Dining room", "Bar"],
        nodes: [
          n("terminal", "Front counter", "Dining room"),
          n("terminal", "Upstairs bar", "Bar"),
          n("kds", "Kitchen line", "All stations"),
          n("boh", "Back office", "Reports, end of day", "2 min ago"),
        ],
      },
      {
        id: "station-square",
        name: "Station Square",
        address: "3 Placeholder Plaza, Station Square",
        phone: "555-0119",
        areas: ["Dining room", "Takeaway"],
        nodes: [
          n("terminal", "Counter left", "Takeaway"),
          n("terminal", "Counter right", "Takeaway"),
          n("kiosk", "Kiosk by the door", "Takeaway"),
          n("kiosk", "Kiosk by the window", "Takeaway", "Yesterday, 23:41", false),
          n("kiosk", "Platform kiosk", "Takeaway", "Yesterday, 23:38", false),
          n("kds", "Assembly screen", "Cold, Fryer"),
          n("kds", "Collection screen", "Pass"),
          n("boh", "Stockroom computer", "Reports", "6 min ago"),
        ],
      },
      {
        id: "northgate",
        name: "Northgate",
        address: "210 Demo Avenue, Northgate",
        phone: "555-0183",
        areas: ["Dining room", "Bar", "Takeaway"],
        nodes: [
          n("terminal", "Host stand", "Dining room"),
          n("terminal", "Bar till", "Bar"),
          n("terminal", "Terrace till", "Dining room"),
          n("kds", "Hot line", "Grill, Fryer"),
          n("boh", "Manager's desk", "Reports, end of day"),
        ],
      },
      {
        id: "pier-b",
        name: "Pier B",
        address: "Unit 7, Sample Terminal, Pier B",
        phone: "555-0128",
        areas: ["Takeaway"],
        nodes: [],
      },
    ],
  },
  {
    id: "saffron-yard",
    name: "Saffron Yard",
    legal: "Saffron Yard Sample LLC",
    stores: [
      {
        id: "canal-side",
        name: "Canal Side",
        address: "9 Example Wharf, Canal Side",
        phone: "555-0155",
        areas: ["Dining room", "Bar"],
        nodes: [
          n("terminal", "Main till", "Dining room"),
          n("kds", "Tandoor screen", "Grill"),
          n("boh", "Office computer", "Reports, end of day"),
        ],
      },
      {
        id: "market-hall",
        name: "Market Hall",
        address: "Stall 22, Sample Market Hall",
        phone: "555-0174",
        areas: ["Takeaway"],
        nodes: [
          n("terminal", "Stall till", "Takeaway", "18 min ago", false),
          n("kiosk", "Stall kiosk", "Takeaway"),
        ],
      },
    ],
  },
];

export function read<T>(key: string, fallback: T): T {
  try {
    const raw = sessionStorage.getItem(`bell-bo:${key}`);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function write(key: string, value: unknown) {
  try {
    sessionStorage.setItem(`bell-bo:${key}`, JSON.stringify(value));
  } catch {
    /* storage unavailable: edits last until the page closes */
  }
}

export const loadBanners = () => read<Banner[]>("banners", seed);
export const saveBanners = (banners: Banner[]) => write("banners", banners);

export const param = (key: string) => new URLSearchParams(window.location.search).get(key);

export function findStore(banners: Banner[], storeId: string | null) {
  for (const banner of banners) {
    const store = banner.stores.find((s) => s.id === storeId);
    if (store) return { banner, store };
  }
  return { banner: banners[0], store: banners[0].stores[0] };
}

export type Page = "Navigator" | "StoreSettings" | "NodeSetup";
export function pageUrl(page: Page, query: Record<string, string> = {}) {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const qs = new URLSearchParams(query).toString();
  return `${base}/preview/bell-backoffice/${page}${qs ? `?${qs}` : ""}`;
}
