import { sql } from "drizzle-orm";
import {
  db,
  posDevices,
  posMenuItems,
  posOrderItems,
  posOrders,
  posSettings,
  posStaff,
  posTables,
  type PosMenuModifierGroup,
} from "@workspace/db";
import { credentialHash } from "./auth";

const demoTables = [
  { id: "table-14", label: "Table 14", section: "Main dining", capacity: 4, mapX: 20, mapY: 52, shape: "round" },
  { id: "table-15", label: "Table 15", section: "Main dining", capacity: 4, mapX: 50, mapY: 52, shape: "round" },
  { id: "table-16", label: "Table 16", section: "Main dining", capacity: 2, mapX: 80, mapY: 52, shape: "round" },
  { id: "table-17", label: "Table 17", section: "Main dining", capacity: 6, mapX: 50, mapY: 80, shape: "square" },
  { id: "booth-01", label: "Booth 01", section: "Window booths", capacity: 4, mapX: 18, mapY: 80, shape: "square" },
  { id: "booth-02", label: "Booth 02", section: "Window booths", capacity: 6, mapX: 82, mapY: 80, shape: "square" },
  { id: "patio-01", label: "Patio 01", section: "Patio", capacity: 4, mapX: 20, mapY: 24, shape: "round" },
  { id: "patio-02", label: "Patio 02", section: "Patio", capacity: 2, mapX: 50, mapY: 24, shape: "round" },
];

const steakModifiers: PosMenuModifierGroup[] = [
  {
    id: "doneness",
    name: "How would you like it cooked?",
    required: true,
    selectionMode: "single",
    defaultOptionId: "medium",
    options: [
      { id: "rare", name: "Rare", priceCents: 0 },
      { id: "medium-rare", name: "Medium rare", priceCents: 0 },
      { id: "medium", name: "Medium", priceCents: 0 },
      { id: "medium-well", name: "Medium well", priceCents: 0 },
      { id: "well-done", name: "Well done", priceCents: 0 },
    ],
  },
  {
    id: "steak-sauce",
    name: "Sauce",
    required: false,
    selectionMode: "single",
    options: [
      { id: "no-sauce", name: "No sauce", priceCents: 0 },
      { id: "peppercorn", name: "Peppercorn", priceCents: 350 },
      { id: "bearnaise", name: "Béarnaise", priceCents: 250 },
    ],
  },
  {
    id: "steak-extras",
    name: "Add-ons",
    required: false,
    selectionMode: "multiple",
    options: [
      { id: "extra-mushrooms", name: "Extra mushrooms", priceCents: 200 },
      { id: "extra-fries", name: "Extra fries", priceCents: 300 },
    ],
  },
];

const pastaModifiers: PosMenuModifierGroup[] = [
  {
    id: "pasta-changes",
    name: "Changes",
    required: false,
    selectionMode: "multiple",
    options: [
      { id: "no-mushrooms", name: "No mushrooms", priceCents: 0 },
      { id: "no-parmesan", name: "No parmesan", priceCents: 0 },
      { id: "gluten-free", name: "Gluten-free pasta", priceCents: 250 },
      { id: "extra-parmesan", name: "Extra parmesan", priceCents: 150 },
    ],
  },
];

const drinkModifiers: PosMenuModifierGroup[] = [
  {
    id: "drink-size",
    name: "Size",
    required: true,
    selectionMode: "single",
    defaultOptionId: "regular",
    options: [
      { id: "regular", name: "Regular", priceCents: 0 },
      { id: "large", name: "Large", priceCents: 100 },
    ],
  },
  {
    id: "drink-ice",
    name: "Preparation",
    required: false,
    selectionMode: "single",
    options: [
      { id: "regular-ice", name: "Regular ice", priceCents: 0 },
      { id: "no-ice", name: "No ice", priceCents: 0 },
      { id: "light-ice", name: "Light ice", priceCents: 0 },
    ],
  },
];

const saladModifiers: PosMenuModifierGroup[] = [
  {
    id: "dressing",
    name: "Dressing",
    required: true,
    selectionMode: "single",
    defaultOptionId: "house-dressing",
    options: [
      { id: "house-dressing", name: "House dressing", priceCents: 0 },
      { id: "caesar-dressing", name: "Caesar dressing", priceCents: 0 },
      { id: "no-dressing", name: "No dressing", priceCents: 0 },
    ],
  },
  {
    id: "salad-extras",
    name: "Add-ons",
    required: false,
    selectionMode: "multiple",
    options: [
      { id: "add-chicken", name: "Grilled chicken", priceCents: 450 },
      { id: "add-avocado", name: "Avocado", priceCents: 250 },
    ],
  },
];

const demoMenuItems: {
  id: string;
  name: string;
  category: string;
  description: string;
  priceCents: number;
  station: string;
  available: boolean;
  modifierGroups: PosMenuModifierGroup[];
}[] = [
  {
    id: "item-sourdough",
    name: "Whipped butter & sourdough",
    category: "Starters",
    description: "Warm sourdough, cultured butter",
    priceCents: 850,
    station: "Cold prep",
    available: true,
    modifierGroups: [],
  },
  {
    id: "item-burrata",
    name: "Burrata & tomato",
    category: "Starters",
    description: "Heirloom tomato, basil oil",
    priceCents: 1450,
    station: "Cold prep",
    available: true,
    modifierGroups: [],
  },
  {
    id: "item-caesar",
    name: "Little gem Caesar",
    category: "Salads",
    description: "Anchovy dressing, parmesan, crisp crumbs",
    priceCents: 1350,
    station: "Cold prep",
    available: true,
    modifierGroups: saladModifiers,
  },
  {
    id: "item-ribeye",
    name: "Ribeye steak",
    category: "Mains",
    description: "280g, peppercorn butter, fries",
    priceCents: 3490,
    station: "Hot line",
    available: true,
    modifierGroups: steakModifiers,
  },
  {
    id: "item-salmon",
    name: "Roast salmon",
    category: "Mains",
    description: "Spring greens, lemon beurre blanc",
    priceCents: 2790,
    station: "Hot line",
    available: true,
    modifierGroups: [
      {
        id: "salmon-sides",
        name: "Side",
        required: true,
        selectionMode: "single",
        defaultOptionId: "spring-greens",
        options: [
          { id: "spring-greens", name: "Spring greens", priceCents: 0 },
          { id: "fries", name: "Rosemary fries", priceCents: 0 },
          { id: "mash", name: "Potato mash", priceCents: 0 },
        ],
      },
      {
        id: "salmon-extras",
        name: "Add-ons",
        required: false,
        selectionMode: "multiple",
        options: [{ id: "extra-salmon", name: "Extra salmon", priceCents: 700 }],
      },
    ],
  },
  {
    id: "item-pasta",
    name: "Wild mushroom pappardelle",
    category: "Mains",
    description: "Parmesan, thyme, crisp sage",
    priceCents: 2390,
    station: "Hot line",
    available: true,
    modifierGroups: pastaModifiers,
  },
  {
    id: "item-fries",
    name: "Rosemary fries",
    category: "Sides",
    description: "Sea salt, rosemary",
    priceCents: 650,
    station: "Hot line",
    available: true,
    modifierGroups: [],
  },
  {
    id: "item-sparkling",
    name: "Sparkling water",
    category: "Drinks",
    description: "Still or sparkling, 750ml",
    priceCents: 650,
    station: "Bar",
    available: true,
    modifierGroups: drinkModifiers,
  },
  {
    id: "item-lemonade",
    name: "House lemonade",
    category: "Drinks",
    description: "Fresh lemon, mint",
    priceCents: 590,
    station: "Bar",
    available: true,
    modifierGroups: [],
  },
  {
    id: "item-espresso",
    name: "Espresso martini",
    category: "Cocktails",
    description: "Vodka, coffee, vanilla",
    priceCents: 1250,
    station: "Bar",
    available: true,
    modifierGroups: [],
  },
  {
    id: "item-cheesecake",
    name: "Basque cheesecake",
    category: "Desserts",
    description: "Burnt top, berry compote",
    priceCents: 990,
    station: "Cold prep",
    available: true,
    modifierGroups: [],
  },
  { id: "item-soup", name: "Roasted tomato soup", category: "Soups", description: "Tomato, basil, sour cream", priceCents: 1050, station: "Hot line", available: true, modifierGroups: [] },
  { id: "item-meatballs", name: "Beef meatballs", category: "Starters", description: "Tomato sugo, parmesan", priceCents: 1490, station: "Hot line", available: true, modifierGroups: [] },
  { id: "item-calamari", name: "Crispy calamari", category: "Starters", description: "Lemon, herb aioli", priceCents: 1590, station: "Hot line", available: true, modifierGroups: [] },
  { id: "item-chicken", name: "Roast chicken", category: "Mains", description: "Herb jus, seasonal vegetables", priceCents: 2490, station: "Hot line", available: true, modifierGroups: [] },
  { id: "item-risotto", name: "Seafood risotto", category: "Mains", description: "Prawns, mussels, saffron", priceCents: 2890, station: "Hot line", available: true, modifierGroups: [] },
  { id: "item-lasagna", name: "Beef lasagna", category: "Pasta", description: "Slow-cooked beef, béchamel", priceCents: 2190, station: "Hot line", available: true, modifierGroups: pastaModifiers },
  { id: "item-carbonara", name: "Spaghetti carbonara", category: "Pasta", description: "Pancetta, egg, pecorino", priceCents: 2250, station: "Hot line", available: true, modifierGroups: pastaModifiers },
  { id: "item-side-salad", name: "Side salad", category: "Sides", description: "Leaves, tomato, house dressing", priceCents: 690, station: "Cold prep", available: true, modifierGroups: saladModifiers },
  { id: "item-mash", name: "Buttered potato mash", category: "Sides", description: "Chive, cultured butter", priceCents: 590, station: "Hot line", available: true, modifierGroups: [] },
  { id: "item-panna-cotta", name: "Vanilla panna cotta", category: "Desserts", description: "Seasonal fruit", priceCents: 890, station: "Cold prep", available: true, modifierGroups: [] },
  { id: "item-soda", name: "Sparkling citrus soda", category: "Drinks", description: "Citrus, bubbles", priceCents: 490, station: "Bar", available: true, modifierGroups: drinkModifiers },
  { id: "item-cappuccino", name: "Cappuccino", category: "Drinks", description: "Double espresso, steamed milk", priceCents: 520, station: "Bar", available: true, modifierGroups: [] },
  { id: "item-negroni", name: "Negroni", category: "Cocktails", description: "Gin, bitter aperitif, sweet vermouth", priceCents: 1400, station: "Bar", available: true, modifierGroups: [] },
  { id: "item-house-white", name: "House white wine", category: "Wine", description: "Seasonal white · sample pour price", priceCents: 1100, station: "Bar", available: true, modifierGroups: [
    {
      id: "wine-pour",
      name: "Pour",
      required: true,
      selectionMode: "single",
      defaultOptionId: "wine-glass",
      options: [
        { id: "wine-glass", name: "Glass", priceCents: 0 },
        { id: "wine-bottle", name: "Bottle", priceCents: 4400 },
      ],
    },
  ] },
  { id: "item-lager", name: "Draft lager", category: "Beer", description: "Crisp house lager · sample price", priceCents: 750, station: "Bar", available: true, modifierGroups: [
    {
      id: "beer-size",
      name: "Size",
      required: true,
      selectionMode: "single",
      defaultOptionId: "beer-half",
      options: [
        { id: "beer-half", name: "Half pint", priceCents: 0 },
        { id: "beer-pint", name: "Pint", priceCents: 350 },
      ],
    },
  ] },
  { id: "item-garden-salad", name: "Garden salad", category: "Salads", description: "Cucumber, tomato, leaves", priceCents: 1250, station: "Cold prep", available: true, modifierGroups: saladModifiers },
];

export async function ensureDemoData(): Promise<void> {
  await db
    .insert(posTables)
    .values(demoTables)
    .onConflictDoUpdate({
      target: posTables.id,
      set: {
        label: sql`excluded.label`,
        section: sql`excluded.section`,
        capacity: sql`excluded.capacity`,
        mapX: sql`excluded.map_x`,
        mapY: sql`excluded.map_y`,
        shape: sql`excluded.shape`,
      },
    });

  await db
    .insert(posMenuItems)
    .values(demoMenuItems)
    .onConflictDoUpdate({
      target: posMenuItems.id,
      set: {
        name: sql`excluded.name`,
        category: sql`excluded.category`,
        description: sql`excluded.description`,
        priceCents: sql`excluded.price_cents`,
        station: sql`excluded.station`,
        available: sql`excluded.available`,
        modifierGroups: sql`excluded.modifier_groups`,
      },
    });

  await db
    .insert(posOrders)
    .values({
      id: "demo-order-table-14",
      tableId: "table-14",
      mode: "table",
      label: "Table 14",
      status: "sent",
      guestCount: 4,
      ownerStaffId: "demo-jackie",
      openedAt: new Date(Date.now() - 24 * 60 * 1000),
      sentAt: new Date(Date.now() - 12 * 60 * 1000),
    })
    .onConflictDoNothing({ target: posOrders.id });

  await db
    .insert(posOrderItems)
    .values([
      {
        id: "demo-line-ribeye",
        orderId: "demo-order-table-14",
        menuItemId: "item-ribeye",
        name: "Ribeye steak",
        seatNumber: 1,
        quantity: 1,
        unitPriceCents: 3490,
        notes: "Medium rare",
        status: "sent",
      },
      {
        id: "demo-line-caesar",
        orderId: "demo-order-table-14",
        menuItemId: "item-caesar",
        name: "Little gem Caesar",
        seatNumber: 1,
        quantity: 1,
        unitPriceCents: 1350,
        notes: "",
        status: "sent",
      },
      {
        id: "demo-line-sparkling",
        orderId: "demo-order-table-14",
        menuItemId: "item-sparkling",
        name: "Sparkling water",
        seatNumber: 2,
        quantity: 1,
        unitPriceCents: 650,
        notes: "",
        status: "sent",
      },
    ])
    .onConflictDoNothing({ target: posOrderItems.id });

  await db.insert(posSettings).values({ id: "store" }).onConflictDoNothing();

  await db
    .insert(posDevices)
    .values([
      { id: "dev-receipt-01", kind: "receipt_printer", name: "Receipt printer 01" },
      { id: "dev-kitchen-hot", kind: "kitchen_printer", name: "Hot line printer", station: "Hot line" },
      { id: "dev-kitchen-cold", kind: "kitchen_printer", name: "Cold prep printer", station: "Cold prep" },
      { id: "dev-bar-01", kind: "kitchen_printer", name: "Bar printer", station: "Bar" },
      { id: "dev-drawer-01", kind: "cash_drawer", name: "Cash drawer 01" },
      { id: "dev-pinpad-01", kind: "pin_pad", name: "Stripe test PIN pad 01" },
    ])
    .onConflictDoNothing();

  await ensureStaff();
}

// Sample accounts with published PINs exist only in development. A published
// store gets its first manager from the BELL_MANAGER_PIN secret instead.
async function ensureStaff(): Promise<void> {
  const account = (id: string, name: string, pin: string, card: string | null, isManager: boolean) => ({
    id,
    name,
    pinHash: credentialHash(pin),
    cardHash: card ? credentialHash(card) : null,
    isManager,
  });
  if (process.env.NODE_ENV === "development") {
    await db
      .insert(posStaff)
      .values([
        account("demo-jackie", "Jackie", "1008", "CARD-1008", false),
        account("demo-mark", "Mark", "1009", "CARD-1009", false),
        account("demo-manager", "Morgan", "2468", "MGR-2468", true),
      ])
      .onConflictDoNothing();
    return;
  }
  const pin = process.env.BELL_MANAGER_PIN;
  if (pin && /^[0-9]{6,8}$/.test(pin)) {
    await db.insert(posStaff).values(account("first-manager", "Manager", pin, null, true)).onConflictDoNothing();
  }
}
