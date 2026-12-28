import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  AddPosOrderItemBody,
  AddPosOrderItemParams,
  AddPosOrderItemResponse,
  CreateQuickOrderBody,
  CreateQuickOrderResponse,
  GetPosBootstrapQueryParams,
  GetPosBootstrapResponse,
  GetTableOrderParams,
  GetTableOrderResponse,
  ListPosActivityResponse,
  OpenPosTableBody,
  OpenPosTableParams,
  OpenPosTableResponse,
  RemovePosOrderItemParams,
  RemovePosOrderItemResponse,
  SendPosOrderParams,
  SendPosOrderResponse,
  SimulatePosPaymentBody,
  SimulatePosPaymentParams,
  SimulatePosPaymentResponse,
} from "@workspace/api-zod";
import {
  db,
  posMenuItems,
  posOrderItems,
  posOrders,
  posPayments,
  posTables,
  type PosMenuModifierGroup,
  type PosModifierSelection,
} from "@workspace/db";

const router: IRouter = Router();
const activeOrderStatuses = ["open", "sent"] as const;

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
      options: [
        { id: "beer-half", name: "Half pint", priceCents: 0 },
        { id: "beer-pint", name: "Pint", priceCents: 350 },
      ],
    },
  ] },
  { id: "item-garden-salad", name: "Garden salad", category: "Salads", description: "Cucumber, tomato, leaves", priceCents: 1250, station: "Cold prep", available: true, modifierGroups: saladModifiers },
];

async function ensureDemoData(): Promise<void> {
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
}

function toOrderDto(
  order: typeof posOrders.$inferSelect,
  items: (typeof posOrderItems.$inferSelect)[],
) {
  return {
    id: order.id,
    tableId: order.tableId,
    mode: order.mode as "table" | "quick_service" | "takeaway",
    label: order.label,
    status: order.status as "open" | "sent" | "paid",
    guestCount: order.guestCount,
    openedAt: order.openedAt.toISOString(),
    subtotalCents: items.reduce(
      (sum, item) =>
        sum +
        item.quantity * (item.unitPriceCents + item.modifierPriceCents),
      0,
    ),
    sentAt: order.sentAt?.toISOString() ?? null,
  };
}

function toOrderItemDto(item: typeof posOrderItems.$inferSelect) {
  return {
    id: item.id,
    orderId: item.orderId,
    menuItemId: item.menuItemId,
    name: item.name,
    seatNumber: item.seatNumber,
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    modifierPriceCents: item.modifierPriceCents,
    modifierSelections: item.modifierSelections,
    notes: item.notes,
    status: item.status as "new" | "sent",
  };
}

async function fetchOrder(orderId: string) {
  const [order] = await db
    .select()
    .from(posOrders)
    .where(eq(posOrders.id, orderId))
    .limit(1);
  if (!order) return null;

  const items = await db
    .select()
    .from(posOrderItems)
    .where(eq(posOrderItems.orderId, orderId))
    .orderBy(posOrderItems.createdAt);

  return { order, items, dto: toOrderDto(order, items) };
}

async function activeOrders() {
  return db
    .select()
    .from(posOrders)
    .where(inArray(posOrders.status, [...activeOrderStatuses]))
    .orderBy(desc(posOrders.openedAt));
}

async function recentActivities() {
  const [orders, payments] = await Promise.all([
    db.select().from(posOrders).orderBy(desc(posOrders.openedAt)).limit(12),
    db.select().from(posPayments).orderBy(desc(posPayments.createdAt)).limit(12),
  ]);

  const orderEvents = orders.map((order) => ({
    id: `activity-${order.id}`,
    label:
      order.status === "sent"
        ? `${order.label} sent to kitchen`
        : `${order.label} opened`,
    detail:
      order.status === "sent"
        ? `${order.guestCount} guests · kitchen ticket fired`
        : `${order.guestCount} guests · service started`,
    at: (order.sentAt ?? order.openedAt).toISOString(),
    kind: (order.status === "sent" ? "kitchen" : "order") as
      | "kitchen"
      | "order",
  }));

  const paymentEvents = payments.map((payment) => ({
    id: `activity-${payment.id}`,
    label:
      payment.status === "approved"
        ? `${payment.orderId} checkout approved`
        : `${payment.orderId} payment declined`,
    detail: payment.message,
    at: payment.createdAt.toISOString(),
    kind: "payment" as const,
  }));

  return [...orderEvents, ...paymentEvents]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 8);
}

router.get("/pos/bootstrap", async (req, res): Promise<void> => {
  await ensureDemoData();
  const query = GetPosBootstrapQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: query.error.message });
    return;
  }
  const { shiftId, staffId } = query.data;
  const [tables, menu, orders, payments, activity] = await Promise.all([
    db.select().from(posTables).orderBy(posTables.id),
    db
      .select()
      .from(posMenuItems)
      .where(eq(posMenuItems.available, true))
      .orderBy(asc(posMenuItems.category), asc(posMenuItems.name)),
    activeOrders(),
    db.select().from(posPayments).where(eq(posPayments.status, "approved")),
    recentActivities(),
  ]);

  const openOrderItems =
    orders.length > 0
      ? await db
          .select()
          .from(posOrderItems)
          .where(
            inArray(
              posOrderItems.orderId,
              orders.map((order) => order.id),
            ),
          )
      : [];
  const itemsByOrder = new Map<string, typeof openOrderItems>();
  for (const item of openOrderItems) {
    const current = itemsByOrder.get(item.orderId) ?? [];
    current.push(item);
    itemsByOrder.set(item.orderId, current);
  }
  const orderByTable = new Map(
    orders
      .filter((order) => order.tableId)
      .map((order) => [order.tableId as string, order]),
  );
  const shiftPayments = shiftId && staffId
    ? payments.filter((payment) => payment.shiftId === shiftId && payment.staffId === staffId)
    : [];

  const response = {
    tables: tables.map((table) => {
      const order = orderByTable.get(table.id);
      const orderItems = order ? (itemsByOrder.get(order.id) ?? []) : [];
      return {
        id: table.id,
        label: table.label,
        section: table.section,
        seats: table.capacity,
        x: table.mapX,
        y: table.mapY,
        shape: table.shape as "round" | "square",
        status: order ? "occupied" : (table.status as "available" | "reserved"),
        guests: order?.guestCount ?? null,
        openSince: order?.openedAt.toISOString() ?? null,
        totalCents: orderItems.reduce(
          (sum, item) =>
            sum +
            item.quantity * (item.unitPriceCents + item.modifierPriceCents),
          0,
        ),
      };
    }),
    categories: [...new Set(menu.map((item) => item.category))],
    menuItems: menu.map((item) => ({
      id: item.id,
      name: item.name,
      category: item.category,
      description: item.description,
      priceCents: item.priceCents,
      station: item.station,
      available: item.available,
      modifierGroups: item.modifierGroups,
    })),
    summary: {
      openTables: orders.filter((order) => order.mode === "table").length,
      covers: orders.reduce((sum, order) => sum + order.guestCount, 0),
      sentTickets: orders.filter((order) => order.status === "sent").length,
      netSalesCents: payments.reduce(
        (sum, payment) => sum + payment.amountCents,
        0,
      ),
    },
    shiftSummary: {
      cashCents: shiftPayments.reduce(
        (sum, payment) => sum + (payment.tenderType === "cash" ? payment.amountCents : 0),
        0,
      ),
      cardCents: shiftPayments.reduce(
        (sum, payment) => sum + (payment.tenderType === "card" ? payment.amountCents : 0),
        0,
      ),
      tipCents: shiftPayments.reduce((sum, payment) => sum + payment.tipCents, 0),
      approvedCount: shiftPayments.length,
    },
    recentActivity: activity,
    quickOrders: orders
      .filter((order) => order.mode !== "table")
      .map((order) => toOrderDto(order, itemsByOrder.get(order.id) ?? [])),
  };

  res.json(GetPosBootstrapResponse.parse(response));
});

router.post("/pos/orders", async (req, res): Promise<void> => {
  await ensureDemoData();
  const parsed = CreateQuickOrderBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const id = `order-${randomUUID()}`;
  const label = parsed.data.mode === "takeaway" ? "Takeaway" : "Counter";
  const [order] = await db
    .insert(posOrders)
    .values({
      id,
      tableId: null,
      mode: parsed.data.mode,
      label,
      status: "open",
      guestCount: parsed.data.guestCount,
    })
    .returning();

  res
    .status(201)
    .json(CreateQuickOrderResponse.parse(toOrderDto(order, [])));
});

router.get("/pos/tables/:tableId/order", async (req, res): Promise<void> => {
  await ensureDemoData();
  const params = GetTableOrderParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [table] = await db
    .select()
    .from(posTables)
    .where(eq(posTables.id, params.data.tableId))
    .limit(1);
  if (!table) {
    res.status(404).json({ error: "Table not found" });
    return;
  }

  const [order] = await db
    .select()
    .from(posOrders)
    .where(
      and(
        eq(posOrders.tableId, params.data.tableId),
        inArray(posOrders.status, [...activeOrderStatuses]),
      ),
    )
    .orderBy(desc(posOrders.openedAt))
    .limit(1);

  if (!order) {
    res.json(GetTableOrderResponse.parse({ order: null, items: [] }));
    return;
  }

  const items = await db
    .select()
    .from(posOrderItems)
    .where(eq(posOrderItems.orderId, order.id))
    .orderBy(posOrderItems.createdAt);
  res.json(
    GetTableOrderResponse.parse({
      order: toOrderDto(order, items),
      items: items.map(toOrderItemDto),
    }),
  );
});

router.post("/pos/tables/:tableId/order", async (req, res): Promise<void> => {
  await ensureDemoData();
  const params = OpenPosTableParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = OpenPosTableBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const [table] = await db
    .select()
    .from(posTables)
    .where(eq(posTables.id, params.data.tableId))
    .limit(1);
  if (!table) {
    res.status(404).json({ error: "Table not found" });
    return;
  }
  if (body.data.guestCount > table.capacity) {
    res.status(400).json({ error: "Guest count exceeds table capacity" });
    return;
  }

  const [existing] = await db
    .select()
    .from(posOrders)
    .where(
      and(
        eq(posOrders.tableId, table.id),
        inArray(posOrders.status, [...activeOrderStatuses]),
      ),
    )
    .orderBy(desc(posOrders.openedAt))
    .limit(1);

  if (existing) {
    const current = await fetchOrder(existing.id);
    if (!current) {
      res.status(500).json({ error: "Could not load active order" });
      return;
    }
    res.status(201).json(OpenPosTableResponse.parse(current.dto));
    return;
  }

  const [order] = await db
    .insert(posOrders)
    .values({
      id: `order-${randomUUID()}`,
      tableId: table.id,
      mode: "table",
      label: table.label,
      status: "open",
      guestCount: body.data.guestCount,
    })
    .returning();
  res
    .status(201)
    .json(OpenPosTableResponse.parse(toOrderDto(order, [])));
});

router.post("/pos/orders/:orderId/items", async (req, res): Promise<void> => {
  await ensureDemoData();
  const params = AddPosOrderItemParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const body = AddPosOrderItemBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const orderSnapshot = await fetchOrder(params.data.orderId);
  if (!orderSnapshot || orderSnapshot.order.status === "paid") {
    res.status(404).json({ error: "Active order not found" });
    return;
  }
  if (body.data.seatNumber > orderSnapshot.order.guestCount) {
    res.status(400).json({ error: "Seat number exceeds guest count" });
    return;
  }

  const [menuItem] = await db
    .select()
    .from(posMenuItems)
    .where(
      and(
        eq(posMenuItems.id, body.data.menuItemId),
        eq(posMenuItems.available, true),
      ),
    )
    .limit(1);
  if (!menuItem) {
    res.status(404).json({ error: "Menu item not found or unavailable" });
    return;
  }

  const selectedIds = body.data.modifierOptionIds ?? [];
  const selectedIdSet = new Set(selectedIds);
  if (selectedIdSet.size !== selectedIds.length) {
    res.status(400).json({ error: "Modifier choices cannot be repeated" });
    return;
  }
  const selections: PosModifierSelection[] = [];
  for (const group of menuItem.modifierGroups) {
    const chosen = group.options.filter((option) =>
      selectedIdSet.has(option.id),
    );
    if (group.required && chosen.length === 0) {
      res.status(400).json({ error: `Choose an option for ${group.name}` });
      return;
    }
    if (group.selectionMode === "single" && chosen.length > 1) {
      res.status(400).json({ error: `Choose only one option for ${group.name}` });
      return;
    }
    selections.push(
      ...chosen.map((option) => ({
        groupId: group.id,
        groupName: group.name,
        optionId: option.id,
        optionName: option.name,
        priceCents: option.priceCents,
      })),
    );
  }
  if (selectedIdSet.size !== selections.length) {
    res.status(400).json({ error: "One or more modifier choices are invalid" });
    return;
  }
  const modifierPriceCents = selections.reduce(
    (sum, selection) => sum + selection.priceCents,
    0,
  );

  const [item] = await db
    .insert(posOrderItems)
    .values({
      id: `line-${randomUUID()}`,
      orderId: orderSnapshot.order.id,
      menuItemId: menuItem.id,
      name: menuItem.name,
      seatNumber: body.data.seatNumber,
      quantity: body.data.quantity,
      unitPriceCents: menuItem.priceCents,
      modifierPriceCents,
      modifierSelections: selections,
      notes: body.data.notes ?? "",
      status: "new",
    })
    .returning();
  res.status(201).json(AddPosOrderItemResponse.parse(toOrderItemDto(item)));
});

router.delete(
  "/pos/orders/:orderId/items/:itemId",
  async (req, res): Promise<void> => {
    await ensureDemoData();
    const params = RemovePosOrderItemParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const [item] = await db
      .select()
      .from(posOrderItems)
      .where(
        and(
          eq(posOrderItems.id, params.data.itemId),
          eq(posOrderItems.orderId, params.data.orderId),
        ),
      )
      .limit(1);
    if (!item) {
      res.status(404).json({ error: "Order item not found" });
      return;
    }
    if (item.status !== "new") {
      res.status(409).json({ error: "Items already sent cannot be removed" });
      return;
    }

    await db
      .delete(posOrderItems)
      .where(eq(posOrderItems.id, item.id));
    res.status(204).send();
  },
);

router.post("/pos/orders/:orderId/send", async (req, res): Promise<void> => {
  await ensureDemoData();
  const params = SendPosOrderParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const snapshot = await fetchOrder(params.data.orderId);
  if (!snapshot || snapshot.order.status === "paid") {
    res.status(404).json({ error: "Active order not found" });
    return;
  }
  const unsent = snapshot.items.filter((item) => item.status === "new");
  if (unsent.length === 0) {
    res.status(409).json({ error: "There are no new items to send" });
    return;
  }

  const sentAt = new Date();
  await db
    .update(posOrderItems)
    .set({ status: "sent" })
    .where(
      and(
        eq(posOrderItems.orderId, snapshot.order.id),
        eq(posOrderItems.status, "new"),
      ),
    );
  const [updated] = await db
    .update(posOrders)
    .set({ status: "sent", sentAt })
    .where(eq(posOrders.id, snapshot.order.id))
    .returning();
  const refreshed = await fetchOrder(updated.id);
  if (!refreshed) {
    res.status(500).json({ error: "Could not load updated order" });
    return;
  }
  res.json(SendPosOrderResponse.parse(refreshed.dto));
});

router.post(
  "/pos/orders/:orderId/payments",
  async (req, res): Promise<void> => {
    await ensureDemoData();
    const params = SimulatePosPaymentParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = SimulatePosPaymentBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }

    const snapshot = await fetchOrder(params.data.orderId);
    if (!snapshot) {
      res.status(404).json({ error: "Order not found" });
      return;
    }
    if (snapshot.order.status === "paid") {
      res.status(409).json({ error: "Order is already paid" });
      return;
    }
    if (snapshot.items.some((item) => item.status === "new")) {
      res.status(409).json({ error: "Send new items before checkout" });
      return;
    }
    if (body.data.amountCents !== snapshot.dto.subtotalCents) {
      res.status(409).json({ error: "Payment amount does not match the order" });
      return;
    }

    const message =
      body.data.outcome === "approved"
        ? `Simulator approved as ${body.data.tenderType}. No real payment was processed.`
        : `Simulator declined as ${body.data.tenderType}. No real payment was processed.`;
    const [payment] = await db
      .insert(posPayments)
      .values({
        id: `payment-${randomUUID()}`,
        orderId: snapshot.order.id,
        provider: "simulator",
        status: body.data.outcome,
        tenderType: body.data.tenderType,
        amountCents: body.data.amountCents,
        tipCents: body.data.tipCents,
        shiftId: body.data.shiftId,
        staffId: body.data.staffId,
        message,
      })
      .returning();

    if (body.data.outcome === "approved") {
      await db
        .update(posOrders)
        .set({ status: "paid", closedAt: new Date() })
        .where(eq(posOrders.id, snapshot.order.id));
      if (snapshot.order.tableId) {
        await db
          .update(posTables)
          .set({ status: "available" })
          .where(eq(posTables.id, snapshot.order.tableId));
      }
    }

    res.status(201).json(
      SimulatePosPaymentResponse.parse({
        id: payment.id,
        orderId: payment.orderId,
        provider: "simulator",
        status: payment.status,
        tenderType: body.data.tenderType,
        amountCents: payment.amountCents,
        tipCents: payment.tipCents,
        createdAt: payment.createdAt.toISOString(),
        message: payment.message,
      }),
    );
  },
);

router.get("/pos/activity", async (_req, res): Promise<void> => {
  await ensureDemoData();
  res.json(ListPosActivityResponse.parse(await recentActivities()));
});

export default router;
