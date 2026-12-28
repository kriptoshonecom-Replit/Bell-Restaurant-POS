import { ReactNode, useEffect, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import {
  Activity, Check, ChefHat, ChevronDown, Clock3, CreditCard, Minus, Moon,
  Plus, Printer, ReceiptText, Search, ShoppingBag, Sun, Trash2, Utensils, Users, X,
} from 'lucide-react';
import {
  getGetPosBootstrapQueryKey, getGetTableOrderQueryKey, getListPosActivityQueryKey,
  useAddPosOrderItem, useCreateQuickOrder, useGetPosBootstrap, useGetTableOrder,
  useListPosActivity, useOpenPosTable, useRemovePosOrderItem, useSendPosOrder,
  useSimulatePosPayment,
} from '@workspace/api-client-react';
import type { MenuItem, PosOrder, PosOrderItem, PosTable } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Route,
  Switch,
  useLocation,
  Router as WouterRouter,
} from 'wouter';

const queryClient = new QueryClient();

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const since = (date?: string | null) => {
  if (!date) return 'Just opened';
  const mins = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 60000));
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
};

type ReceiptSnapshot = {
  orderLabel: string;
  items: PosOrderItem[];
  amountCents: number;
  tipCents: number;
  transactionId: string;
  createdAt: string;
};

function Home() {
  const qc = useQueryClient();
  const bootstrap = useGetPosBootstrap();
  const activityQuery = useListPosActivity();
  const openTableMutation = useOpenPosTable();
  const createQuickMutation = useCreateQuickOrder();
  const addItemMutation = useAddPosOrderItem();
  const removeMutation = useRemovePosOrderItem();
  const sendMutation = useSendPosOrder();
  const paymentMutation = useSimulatePosPayment();

  const [isDark, setIsDark] = useState(() => localStorage.getItem('bell-theme') !== 'light');
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [quickOrder, setQuickOrder] = useState<PosOrder | null>(null);
  const [quickItems, setQuickItems] = useState<PosOrderItem[]>([]);
  const [activeSeat, setActiveSeat] = useState(1);
  const [guestCount, setGuestCount] = useState(2);
  const [openDialog, setOpenDialog] = useState(false);
  const [quickDialog, setQuickDialog] = useState(false);
  const [quickMode, setQuickMode] = useState<'quick_service' | 'takeaway'>('quick_service');
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptSnapshot | null>(null);
  const [receiptPrintMessage, setReceiptPrintMessage] = useState('');
  const [tipPct, setTipPct] = useState(18);
  const [category, setCategory] = useState('All items');
  const [section, setSection] = useState('All sections');
  const [notice, setNotice] = useState('');
  const [menuSearch, setMenuSearch] = useState('');
  const [screen, setScreen] = useState<'floor' | 'order'>('floor');
  const [modifierItem, setModifierItem] = useState<MenuItem | null>(null);
  const [modifierSelections, setModifierSelections] = useState<Record<string, string[]>>({});

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem('bell-theme', isDark ? 'dark' : 'light');
  }, [isDark]);

  const data = bootstrap.data;
  const tables = data?.tables ?? [];
  const selectedTable = tables.find((table) => table.id === selectedTableId) ?? null;
  const tableOrderQuery = useGetTableOrder(selectedTableId ?? '', {
    query: { enabled: Boolean(selectedTableId) && selectedTable?.status !== 'available', queryKey: getGetTableOrderQueryKey(selectedTableId ?? '') },
  });
  const tableSnapshot = tableOrderQuery.data;
  const currentOrder = quickOrder ?? tableSnapshot?.order ?? null;
  const orderItems = quickOrder ? quickItems : (tableSnapshot?.items ?? []);
  const sections = useMemo(() => ['All sections', ...new Set(tables.map((table) => table.section))], [tables]);
  const categories = ['All items', ...(data?.categories ?? [])];
  const visibleTables = tables.filter((table) => section === 'All sections' || table.section === section);
  const menuItems = (data?.menuItems ?? []).filter((item) =>
    (category === 'All items' || item.category === category) &&
    `${item.name} ${item.description} ${item.category}`.toLowerCase().includes(menuSearch.trim().toLowerCase()),
  );
  const subtotal = orderItems.reduce((sum, item) => sum + (item.unitPriceCents + item.modifierPriceCents) * item.quantity, 0);
  const grandTotal = subtotal;
  const activity = activityQuery.data ?? data?.recentActivity ?? [];
  const waiting = bootstrap.isLoading;
  const loadError = bootstrap.isError;
  const busy = openTableMutation.isPending || createQuickMutation.isPending || addItemMutation.isPending || sendMutation.isPending || paymentMutation.isPending;

  const refreshPos = () => {
    void qc.invalidateQueries({ queryKey: getGetPosBootstrapQueryKey() });
    void qc.invalidateQueries({ queryKey: getListPosActivityQueryKey() });
  };
  const chooseTable = (table: PosTable) => {
    setQuickOrder(null);
    setQuickItems([]);
    setSelectedTableId(table.id);
    setActiveSeat(1);
    setNotice('');
    if (table.status === 'occupied') {
      setScreen('order');
    } else {
      setGuestCount(Math.max(1, Math.min(table.seats, 2)));
      setOpenDialog(true);
    }
  };
  const openTable = () => {
    if (!selectedTable) return;
    openTableMutation.mutate({ tableId: selectedTable.id, data: { guestCount } }, {
      onSuccess: (order) => {
        setOpenDialog(false);
        setNotice(`${selectedTable.label} is open for ${guestCount} guests.`);
        qc.setQueryData(getGetTableOrderQueryKey(selectedTable.id), { order, items: [] });
        refreshPos();
        void qc.invalidateQueries({ queryKey: getGetTableOrderQueryKey(selectedTable.id) });
        setActiveSeat(1);
        setScreen('order');
        if (order.id) setTimeout(() => void qc.invalidateQueries({ queryKey: getGetTableOrderQueryKey(selectedTable.id) }), 100);
      },
      onError: () => setNotice('Could not open this table. Try again.'),
    });
  };
  const startQuickOrder = () => {
    createQuickMutation.mutate({ data: { mode: quickMode, guestCount: Math.max(1, guestCount) } }, {
      onSuccess: (order) => {
        setQuickOrder(order);
        setQuickItems([]);
        setSelectedTableId(null);
        setActiveSeat(1);
        setQuickDialog(false);
        setNotice(`${quickMode === 'takeaway' ? 'Takeaway' : 'Quick-service'} order started.`);
        refreshPos();
        setScreen('order');
      },
      onError: () => setNotice('Could not start the order. Try again.'),
    });
  };
  const addMenuItem = (item: MenuItem, modifierOptionIds: string[] = []) => {
    if (!currentOrder) return;
    addItemMutation.mutate({
      orderId: currentOrder.id,
      data: { menuItemId: item.id, seatNumber: activeSeat, quantity: 1, ...(modifierOptionIds.length ? { modifierOptionIds } : {}) },
    }, {
      onSuccess: (added) => {
        if (quickOrder) setQuickItems((current) => [...current, added]);
        if (selectedTableId) void qc.invalidateQueries({ queryKey: getGetTableOrderQueryKey(selectedTableId) });
        refreshPos();
        setNotice(`${item.name} added to seat ${activeSeat}.`);
      },
      onError: () => setNotice(`Couldn't add ${item.name}. Please retry.`),
    });
  };
  const requestMenuItem = (item: MenuItem) => {
    if (item.modifierGroups?.length) {
      setModifierItem(item);
      setModifierSelections({});
    } else {
      addMenuItem(item);
    }
  };
  const toggleModifierOption = (groupId: string, optionId: string, mode: 'single' | 'multiple') => {
    setModifierSelections((current) => {
      const selected = current[groupId] ?? [];
      const next = mode === 'single'
        ? (selected.includes(optionId) ? [] : [optionId])
        : (selected.includes(optionId) ? selected.filter((id) => id !== optionId) : [...selected, optionId]);
      return { ...current, [groupId]: next };
    });
  };
  const selectedModifierIds = modifierItem?.modifierGroups.flatMap((group) => modifierSelections[group.id] ?? []) ?? [];
  const modifierExtra = modifierItem?.modifierGroups.reduce((sum, group) =>
    sum + group.options.filter((option) => (modifierSelections[group.id] ?? []).includes(option.id)).reduce((groupSum, option) => groupSum + option.priceCents, 0), 0,
  ) ?? 0;
  const requiredModifiersComplete = Boolean(modifierItem?.modifierGroups.filter((group) => group.required).every((group) => (modifierSelections[group.id] ?? []).length > 0));
  const confirmModifiers = () => {
    if (!modifierItem || !requiredModifiersComplete) return;
    addMenuItem(modifierItem, selectedModifierIds);
    setModifierItem(null);
    setModifierSelections({});
  };
  const removeItem = (item: PosOrderItem) => {
    removeMutation.mutate({ orderId: item.orderId, itemId: item.id }, {
      onSuccess: () => {
        if (quickOrder) setQuickItems((current) => current.filter((line) => line.id !== item.id));
        if (selectedTableId) void qc.invalidateQueries({ queryKey: getGetTableOrderQueryKey(selectedTableId) });
        refreshPos();
      },
      onError: () => setNotice('This item could not be removed.'),
    });
  };
  const sendToKitchen = () => {
    if (!currentOrder) return;
    sendMutation.mutate({ orderId: currentOrder.id }, {
      onSuccess: () => {
        if (quickOrder) setQuickOrder((order) => order ? { ...order, status: 'sent', sentAt: new Date().toISOString() } : order);
        if (quickOrder) setQuickItems((items) => items.map((item) => ({ ...item, status: 'sent' })));
        if (selectedTableId) void qc.invalidateQueries({ queryKey: getGetTableOrderQueryKey(selectedTableId) });
        refreshPos();
        setNotice('Ticket sent to the kitchen.');
      },
      onError: () => setNotice('Kitchen ticket failed to send. Try again.'),
    });
  };
  const runPayment = (outcome: 'approved' | 'declined') => {
    if (!currentOrder) return;
    paymentMutation.mutate({
      orderId: currentOrder.id,
      data: { amountCents: grandTotal, tipCents: Math.round(grandTotal * tipPct / 100), outcome },
    }, {
      onSuccess: (result) => {
        setNotice(result.status === 'approved' ? 'Simulator approved. Order paid.' : 'Simulator declined. No card was charged.');
        if (selectedTableId) void qc.invalidateQueries({ queryKey: getGetTableOrderQueryKey(selectedTableId) });
        refreshPos();
        if (result.status === 'approved') {
          setReceipt({
            orderLabel: currentOrder.label,
            items: [...orderItems],
            amountCents: result.amountCents,
            tipCents: result.tipCents,
            transactionId: result.id,
            createdAt: result.createdAt,
          });
          setReceiptPrintMessage('');
          setTerminalOpen(false);
          setQuickOrder((order) => order ? { ...order, status: 'paid' } : order);
           setScreen('floor');
        }
      },
      onError: () => setNotice('Simulator request failed. Please try again.'),
    });
  };

  const iconFor = (kind: string) => kind === 'kitchen' ? <ChefHat /> : kind === 'payment' ? <CreditCard /> : <ReceiptText />;

  return (
    <div className={`app-shell ${screen === 'order' ? 'order-mode' : ''}`}>
      <aside className="sidebar">
        <div className="brand"><img src="/bell-mark.png" alt="Bell mark" data-testid="img-bell-mark" /><div className="brand-copy"><div className="brand-name">bell</div><div className="brand-tag">READY. SET. RING.</div></div></div>
        <div className="side-caption">SERVICE FLOOR</div>
        <nav className="side-nav" aria-label="Service floor">
          <button className={`nav-button ${screen === 'floor' ? 'active' : ''}`} data-testid="nav-floor" aria-current={screen === 'floor' ? 'page' : undefined} onClick={() => setScreen('floor')}><Utensils /><span className="nav-text">Floor & orders</span></button>
          <button className="nav-button" data-testid="nav-activity" onClick={() => { setScreen('floor'); window.setTimeout(() => document.getElementById('recent-activity')?.scrollIntoView({ behavior: 'smooth' }), 30); }}><Activity /><span className="nav-text">Recent activity</span></button>
        </nav>
        <div className="side-bottom">
          <div className="service-card"><div className="service-indicator"><i className="live-dot" /> Demo service</div><div className="service-small">Sample orders only. No kitchen printer or live payment processor is connected.</div></div>
          <div className="side-footer">BELL POS&nbsp; / &nbsp;FLOOR 01</div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left"><span className="crumb-dot" /> {screen === 'order' ? 'Order entry' : 'Restaurant floor'} <ChevronDown size={13} /></div>
          <div className="topbar-right"><span className="shift-chip"><Clock3 size={13} /> Lunch service</span><button className="theme-toggle" onClick={() => setIsDark((value) => !value)} aria-label={`Switch to ${isDark ? 'light' : 'dark'} theme`} data-testid="toggle-theme">{isDark ? <Sun size={15} /> : <Moon size={15} />}</button><div className="avatar" aria-label="Staff member">AM</div></div>
        </header>

        {screen === 'floor' && <>
        <section className="page-heading">
          <div><div className="eyebrow">Service floor&nbsp; / &nbsp;Demo</div><h1>Let’s keep the room moving.</h1><div className="page-subtitle">Tables, seats and tickets. Sample menu and demo prices.</div></div>
          <div className="heading-actions"><button className="button" data-testid="button-quick-order" onClick={() => { setGuestCount(1); setQuickDialog(true); }}><ShoppingBag size={14} /> Quick order</button><button className="button primary" data-testid="button-open-table" onClick={() => { if (selectedTable && selectedTable.status !== 'occupied') setOpenDialog(true); else { const first = tables.find((table) => table.status === 'available'); if (first) chooseTable(first); else setNotice('Choose an available table to begin.'); } }}><Plus size={15} /> Open a table</button></div>
        </section>

        <section className="summary-row" aria-label="Live service summary">
          <div className="metric"><div><div className="metric-label">Open tables</div><div className="metric-value" data-testid="value-open-tables">{data?.summary.openTables ?? '—'}</div></div><div className="metric-icon"><Utensils /></div></div>
          <div className="metric"><div><div className="metric-label">Covers seated</div><div className="metric-value" data-testid="value-covers">{data?.summary.covers ?? '—'}</div></div><div className="metric-icon"><Users /></div></div>
          <div className="metric"><div><div className="metric-label">Tickets sent</div><div className="metric-value" data-testid="value-tickets">{data?.summary.sentTickets ?? '—'}</div></div><div className="metric-icon"><ChefHat /></div></div>
          <div className="metric"><div><div className="metric-label">Net sales</div><div className="metric-value" data-testid="value-net-sales">{data ? money(data.summary.netSalesCents) : '—'}</div></div><div className="metric-icon"><ReceiptText /></div></div>
        </section>

        {loadError && <div className="error-banner" role="alert">Bell couldn’t load the floor right now. <button className="button small" data-testid="button-retry" onClick={() => { void bootstrap.refetch(); void activityQuery.refetch(); }}>Retry</button></div>}
        {notice && <div className="status-message" role="status" data-testid="status-notice">{notice}</div>}

        <section className="work-grid">
          <div className="panel floor-panel">
            <div className="panel-head"><div><div className="panel-title">Dining room</div><div className="panel-subtitle">{tables.length} tables · Select a table to seat guests or pick up an order</div></div><div className="legend"><span><i /> Available</span><span><i className="occupied-dot" /> Seated</span><span><i className="reserved-dot" /> Reserved</span></div></div>
            <div className="panel-body">
              <div className="section-tabs">{sections.map((name) => <button key={name} className={`section-tab ${section === name ? 'active' : ''}`} data-testid={`filter-section-${name.toLowerCase().replace(/\W+/g, '-')}`} onClick={() => setSection(name)}>{name}</button>)}</div>
              {waiting ? <div className="floor-plan" aria-label="Loading floor plan"><div className="skeleton" /></div> : visibleTables.length === 0 ? <div className="order-empty">No tables in this section yet.</div> : <div className="floor-plan" data-testid="floor-plan" aria-label={`${section} visual floor plan`}><span className="floor-zone zone-upper">Window side</span><span className="floor-zone zone-lower">Main room</span>{visibleTables.map((table) => <button key={table.id} className={`floor-table ${table.shape} ${table.status} ${table.id === selectedTableId ? 'selected' : ''}`} style={{ left: `${table.x}%`, top: `${table.y}%` }} data-testid={`table-${table.id}`} aria-label={`${table.label}, ${table.status}, ${table.seats} seats`} onClick={() => chooseTable(table)}><span className="floor-table-label">{table.label}</span>{table.status === 'occupied' && <span className="floor-table-total">{table.totalCents ? money(table.totalCents) : ''}</span>}<span className="floor-table-meta">{table.status === 'occupied' ? `${table.guests ?? 0} guests · ${since(table.openSince)}` : `${table.seats} seats`}</span></button>)}</div>}
            </div>
          </div>

          {/*
            <div className="panel-head"><div><div className="panel-title">Build an order</div><div className="panel-subtitle">Assign each item to its seat, then send the ticket.</div></div>{currentOrder && <button className="close-button" aria-label="Clear current order" data-testid="button-clear-order" onClick={clearOrderSelection}><X size={15} /></button>}</div>
            <div className="panel-body order-layout">
              {!currentOrder ? <div className="order-empty"><div><Utensils size={20} style={{ margin: '0 auto 8px', opacity: .55 }} /><strong>Choose a table to get started</strong><br />Or start a quick-service / takeaway order.</div></div> : (
                <>
                  <div className="order-topline"><div><div className="order-label">{currentOrder.label || selectedTable?.label || 'Quick order'}</div><div className="order-meta">{currentOrder.guestCount} {currentOrder.guestCount === 1 ? 'guest' : 'guests'} · {currentOrder.mode === 'table' ? 'Table service' : currentOrder.mode === 'takeaway' ? 'Takeaway' : 'Quick service'}</div></div><span className="eyebrow">{currentOrder.status}</span></div>
                  <div className="seat-strip" aria-label="Assign order items by seat">{Array.from({ length: Math.max(1, currentOrder.guestCount) }, (_, index) => index + 1).map((seat) => <button key={seat} className={`seat-button ${activeSeat === seat ? 'active' : ''}`} data-testid={`seat-${seat}`} onClick={() => setActiveSeat(seat)}>Seat {seat}</button>)}</div>
                   <div className="order-list" data-testid="order-items">{orderItems.length === 0 ? <div className="order-empty">Seat {activeSeat} is ready.<br />Choose a menu item below.</div> : orderItems.map((item) => <div className="order-line" key={item.id} data-testid={`order-item-${item.id}`}><span className="seat-tag">S{item.seatNumber}</span><div><div className="line-name">{item.name}</div><div className="line-qty">{item.quantity} × {money(item.unitPriceCents + item.modifierPriceCents)} · {item.status}</div>{item.modifierSelections?.length > 0 && <div className="line-modifiers">{item.modifierSelections.map((modifier) => modifier.optionName).join(' · ')}{item.modifierPriceCents > 0 ? ` · +${money(item.modifierPriceCents)}` : ''}</div>}</div><div className="line-price">{money((item.unitPriceCents + item.modifierPriceCents) * item.quantity)}{item.status === 'new' && <button className="icon-button" aria-label={`Remove ${item.name}`} data-testid={`remove-item-${item.id}`} onClick={() => removeItem(item)}><Trash2 size={16} /></button>}</div></div>)}</div>
                  <div className="category-scroll">{categories.map((name) => <button key={name} className={`category-chip ${category === name ? 'active' : ''}`} data-testid={`filter-category-${name.toLowerCase().replace(/\W+/g, '-')}`} onClick={() => setCategory(name)}>{name}</button>)}</div>
                   <div className="menu-tools"><label className="menu-search-wrap"><Search size={17} /><input className="menu-search" type="search" placeholder="Find a dish or drink" aria-label="Search menu" data-testid="input-menu-search" value={menuSearch} onChange={(event) => setMenuSearch(event.target.value)} /></label></div>
                   <div className="menu-list" data-testid="menu-list">{menuItems.map((item) => <button key={item.id} className="menu-item" disabled={!item.available || busy || currentOrder.status === 'paid'} data-testid={`menu-item-${item.id}`} onClick={() => requestMenuItem(item)}><div className="menu-item-head"><span className="menu-item-name">{item.name}</span><span className="menu-price">{money(item.priceCents)}</span></div><div className="menu-item-description">{item.description}</div><div className="station-pill">{item.available ? (item.modifierGroups?.length ? 'Customize · ' : '') + item.station : 'Unavailable'}</div></button>)}{menuItems.length === 0 && <div className="menu-empty">Nothing matches that search.<br />Try another dish or category.</div>}</div>
                   <div className="order-footer"><div className="total-row"><span>Subtotal</span><strong>{money(subtotal)}</strong></div><div className="total-row"><span>Due · demo tax not configured</span><strong>{money(grandTotal)}</strong></div><div className="footer-actions"><button className="button" data-testid="button-send-kitchen" onClick={sendToKitchen} disabled={!orderItems.some((item) => item.status === 'new') || busy || currentOrder.status === 'paid'}><ChefHat size={13} /> Send to kitchen</button><button className="button primary" data-testid="button-checkout" onClick={() => setTerminalOpen(true)} disabled={orderItems.length === 0 || orderItems.some((item) => item.status === 'new') || currentOrder.status === 'paid'}><CreditCard size={13} /> Checkout</button></div></div>
                </>
              )}
            </div>
          */}
        </section>

        <section className="panel activity-panel" id="recent-activity">
          <div className="panel-head"><div><div className="panel-title">On the floor</div><div className="panel-subtitle">A quick read on what’s moving right now.</div></div><Activity size={16} color="hsl(var(--muted-foreground))" /></div>
          <div className="activity-list">{activityQuery.isLoading && !activity.length ? <div className="activity-item"><div className="skeleton" style={{ width: '100%' }} /></div> : activity.length ? activity.slice(0, 3).map((item) => <div className="activity-item" key={item.id} data-testid={`activity-${item.id}`}><div className="activity-icon">{iconFor(item.kind)}</div><div><div className="activity-label">{item.label}</div><div className="activity-detail">{item.detail}</div><div className="activity-time">{new Date(item.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div></div></div>) : <div className="activity-item"><div className="order-empty">No service activity yet.</div></div>}</div>
        </section>
        </>}

        {screen === 'order' && currentOrder && <section className="order-screen" data-testid="order-entry-screen">
          <header className="order-screen-head">
            <button className="back-floor-button" data-testid="button-back-to-floor" onClick={() => setScreen('floor')}><ChevronDown size={18} /> Floor</button>
            <div className="order-context">
              <div className="order-context-kicker">BELL&nbsp; / &nbsp;{currentOrder.mode === 'table' ? 'TABLE SERVICE' : 'COUNTER SERVICE'}</div>
              <h1>{currentOrder.label || 'Quick order'}</h1>
              <div className="order-context-meta">
                <span>{currentOrder.guestCount} {currentOrder.guestCount === 1 ? 'guest' : 'guests'}</span>
                <span className="context-divider" />
                <span>{currentOrder.mode === 'table' ? selectedTable?.section ?? 'Dining room' : currentOrder.mode === 'takeaway' ? 'Takeaway' : 'Quick service'}</span>
                <span className={`order-state ${currentOrder.status}`}>{currentOrder.status === 'paid' ? 'Paid' : currentOrder.status === 'sent' ? 'Sent to kitchen' : 'In progress'}</span>
              </div>
            </div>
            <div className="order-header-tools"><span className="order-elapsed"><Clock3 size={15} /> {since(currentOrder.openedAt)}</span><button className="theme-toggle order-theme" onClick={() => setIsDark((value) => !value)} aria-label={`Switch to ${isDark ? 'light' : 'dark'} theme`} data-testid="toggle-theme-order">{isDark ? <Sun size={18} /> : <Moon size={18} />}</button></div>
          </header>

          {notice && <div className="order-notice" role="status" data-testid="status-notice">{notice}</div>}

          <div className="order-workspace">
            <aside className="ticket-sheet" data-testid="order-ticket">
              <div className="ticket-titlebar">
                <div><div className="ticket-overline">ACTIVE TICKET</div><h2>{currentOrder.label}</h2></div>
                <span className="ticket-count">{orderItems.length} {orderItems.length === 1 ? 'item' : 'items'}</span>
              </div>
              <div className="seat-assignment">
                <div className="ticket-section-label">Assign to seat</div>
                <div className="seat-strip" aria-label="Assign order items by seat">{Array.from({ length: Math.max(1, currentOrder.guestCount) }, (_, index) => index + 1).map((seat) => <button key={seat} className={`seat-button ${activeSeat === seat ? 'active' : ''}`} data-testid={`seat-${seat}`} aria-pressed={activeSeat === seat} onClick={() => setActiveSeat(seat)}>Seat {seat}</button>)}</div>
              </div>
              <div className="ticket-items" data-testid="order-items">
                {orderItems.length === 0 ? <div className="ticket-empty"><ShoppingBag size={23} /><strong>Your ticket is ready</strong><span>Tap a menu item to add it to Seat {activeSeat}.</span></div> :
                  Array.from({ length: Math.max(1, currentOrder.guestCount) }, (_, index) => index + 1).map((seat) => {
                    const seatItems = orderItems.filter((item) => item.seatNumber === seat);
                    if (!seatItems.length) return null;
                    return <section className="ticket-seat-group" key={seat} data-testid={`ticket-seat-${seat}`}>
                      <div className="ticket-seat-heading"><span className="seat-marker" />Seat {seat}<span>{seatItems.length}</span></div>
                      {seatItems.map((item) => <div className="ticket-line" key={item.id} data-testid={`order-item-${item.id}`}>
                        <div className="ticket-line-main"><div className="ticket-line-name">{item.quantity} × {item.name}</div><div className="ticket-line-price">{money((item.unitPriceCents + item.modifierPriceCents) * item.quantity)}</div></div>
                        {item.modifierSelections?.length > 0 && <div className="line-modifiers">{item.modifierSelections.map((modifier) => modifier.optionName).join(' · ')}{item.modifierPriceCents > 0 ? ` · +${money(item.modifierPriceCents)}` : ' · included'}</div>}
                        {item.notes && <div className="line-modifiers">{item.notes}</div>}
                        <div className="ticket-line-bottom"><span>{item.status === 'new' ? 'Not sent' : 'Sent to kitchen'}</span>{item.status === 'new' && <button className="remove-line" aria-label={`Remove ${item.name}`} data-testid={`remove-item-${item.id}`} onClick={() => removeItem(item)}><Trash2 size={15} /> Remove</button>}</div>
                      </div>)}
                    </section>;
                  })}
              </div>
              <div className="ticket-total-area">
                <div className="ticket-total-row"><span>Subtotal</span><strong>{money(subtotal)}</strong></div>
                <div className="ticket-total-row"><span>Tax</span><span className="muted-total">Not configured</span></div>
                <div className="ticket-total-row amount-due"><span>Due</span><strong data-testid="value-order-total">{money(grandTotal)}</strong></div>
              </div>
              <div className="ticket-actions">
                <button className="button kitchen-action" data-testid="button-send-kitchen" onClick={sendToKitchen} disabled={!orderItems.some((item) => item.status === 'new') || busy || currentOrder.status === 'paid'}><ChefHat size={18} /> {sendMutation.isPending ? 'Sending…' : 'Send to kitchen'}</button>
                <button className="button primary checkout-action" data-testid="button-checkout" onClick={() => setTerminalOpen(true)} disabled={orderItems.length === 0 || orderItems.some((item) => item.status === 'new') || currentOrder.status === 'paid'}><CreditCard size={18} /> Checkout <span>{money(grandTotal)}</span></button>
                <button className="ticket-clear" data-testid="button-clear-order" onClick={() => setScreen('floor')}><ChevronDown size={15} /> Back to floor · keep ticket</button>
              </div>
            </aside>

            <section className="menu-station" aria-label="Menu">
              <div className="menu-station-head">
                <div><div className="eyebrow">SERVICE MENU</div><h2>Choose items</h2><p>{menuItems.length} available in this view · Tap to add to Seat {activeSeat}</p></div>
                <label className="menu-search-wrap"><Search size={18} /><input className="menu-search" type="search" placeholder="Search dishes, drinks…" aria-label="Search menu" data-testid="input-menu-search" value={menuSearch} onChange={(event) => setMenuSearch(event.target.value)} /></label>
              </div>
              <div className="category-scroll menu-categories" aria-label="Menu categories">{categories.map((name) => <button key={name} className={`category-chip ${category === name ? 'active' : ''}`} data-testid={`filter-category-${name.toLowerCase().replace(/\W+/g, '-')}`} aria-pressed={category === name} onClick={() => setCategory(name)}>{name}</button>)}</div>
              {waiting ? <div className="menu-grid-loading" aria-label="Loading menu">{Array.from({ length: 12 }, (_, index) => <div className="menu-skeleton" key={index} />)}</div> :
                loadError ? <div className="menu-error" role="alert">Menu couldn't load. <button className="button small" data-testid="button-retry-menu" onClick={() => void bootstrap.refetch()}>Retry</button></div> :
                <div className="menu-grid" data-testid="menu-list">{menuItems.map((item, index) => <button key={item.id} className="menu-tile" disabled={!item.available || busy || currentOrder.status === 'paid'} data-testid={`menu-item-${item.id}`} onClick={() => requestMenuItem(item)}>
                  <span className="menu-tile-index">{String(index + 1).padStart(2, '0')}</span><span className="menu-tile-category">{item.category}</span><span className="menu-tile-name">{item.name}</span><span className="menu-tile-description">{item.description}</span><span className="menu-tile-bottom"><span>{item.modifierGroups?.length ? 'Customize' : item.station}</span><strong>{money(item.priceCents)}</strong></span>
                </button>)}{menuItems.length === 0 && <div className="menu-empty">No items match this view.<br />Try a different category or search.</div>}</div>}
            </section>
          </div>
        </section>}

        {screen === 'order' && !currentOrder && <section className="order-loading-state" data-testid="order-loading">{tableOrderQuery.isError ? <><strong>Could not load this ticket.</strong><button className="button" data-testid="button-retry-order" onClick={() => void tableOrderQuery.refetch()}>Retry</button></> : <><div className="skeleton" /><span>Opening your ticket…</span></>}<button className="button" data-testid="button-back-loading-order" onClick={() => setScreen('floor')}>Back to floor</button></section>}
      </main>

      {openDialog && selectedTable && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpenDialog(false); }}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="seat-modal-title"><div className="dialog-head"><div><h2 id="seat-modal-title">Seat {selectedTable.label}</h2><div className="dialog-copy">How many guests are joining this table?</div></div><button className="close-button" data-testid="button-close-seat-dialog" onClick={() => setOpenDialog(false)} aria-label="Close"><X size={15} /></button></div><div className="guest-stepper"><button className="step-button" data-testid="button-guests-decrement" onClick={() => setGuestCount((count) => Math.max(1, count - 1))} aria-label="Remove a guest"><Minus size={14} /></button><div><div className="guest-number" data-testid="value-guest-count">{guestCount}</div><div className="eyebrow" style={{ textAlign: 'center' }}>Guests</div></div><button className="step-button" data-testid="button-guests-increment" onClick={() => setGuestCount((count) => Math.min(selectedTable.seats, count + 1))} aria-label="Add a guest"><Plus size={14} /></button></div><div className="dialog-copy">This table seats up to {selectedTable.seats}. Seats will be ready for individual ordering.</div><div className="dialog-actions"><button className="button" data-testid="button-cancel-open-table" onClick={() => setOpenDialog(false)}>Not now</button><button className="button primary" data-testid="button-confirm-open-table" onClick={openTable} disabled={openTableMutation.isPending}>{openTableMutation.isPending ? 'Opening…' : 'Seat guests'} <Check size={14} /></button></div></section></div>}

      {quickDialog && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setQuickDialog(false); }}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="quick-modal-title"><div className="dialog-head"><div><h2 id="quick-modal-title">Start a quick order</h2><div className="dialog-copy">Counter service or packed to go — choose the flow.</div></div><button className="close-button" data-testid="button-close-quick-dialog" onClick={() => setQuickDialog(false)} aria-label="Close"><X size={15} /></button></div><label className="field-label" htmlFor="quick-mode">Order type</label><select id="quick-mode" className="field-select" data-testid="select-quick-mode" value={quickMode} onChange={(event) => setQuickMode(event.target.value as 'quick_service' | 'takeaway')}><option value="quick_service">Quick service · dine in</option><option value="takeaway">Takeaway · to go</option></select><label className="field-label" htmlFor="quick-guests">Guest count</label><input id="quick-guests" className="field-input" type="number" min={1} max={20} data-testid="input-quick-guests" value={guestCount} onChange={(event) => setGuestCount(Math.max(1, Math.min(20, Number(event.target.value) || 1)))} /><div className="dialog-actions"><button className="button" data-testid="button-cancel-quick-order" onClick={() => setQuickDialog(false)}>Cancel</button><button className="button primary" data-testid="button-create-quick-order" onClick={startQuickOrder} disabled={createQuickMutation.isPending}>{createQuickMutation.isPending ? 'Starting…' : 'Start order'} <Plus size={14} /></button></div></section></div>}

      {modifierItem && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModifierItem(null); }}><section className="dialog modifier-dialog" role="dialog" aria-modal="true" aria-labelledby="modifier-title"><div className="dialog-head"><div><div className="eyebrow" style={{ marginBottom: 6 }}>Customize item</div><h2 id="modifier-title">{modifierItem.name}</h2><div className="dialog-copy">{money(modifierItem.priceCents)} base · assigned to Seat {activeSeat}</div></div><button className="close-button" data-testid="button-close-modifiers" onClick={() => setModifierItem(null)} aria-label="Close modifiers"><X size={18} /></button></div><div className="modifier-body">{modifierItem.modifierGroups.map((group) => <section className="modifier-group" key={group.id} data-testid={`modifier-group-${group.id}`}><div className="modifier-group-head"><div><div className="modifier-group-title">{group.name}</div><div className="modifier-group-hint">{group.selectionMode === 'single' ? 'Choose one' : 'Choose any that apply'} · {group.required ? 'Required' : 'Optional'}</div></div>{group.required && <span className="required-tag">Required</span>}</div>{group.options.map((option) => { const chosen = (modifierSelections[group.id] ?? []).includes(option.id); return <button key={option.id} className={`modifier-option ${group.selectionMode === 'multiple' ? 'multiple' : ''} ${chosen ? 'selected' : ''}`} type="button" aria-pressed={chosen} data-testid={`modifier-option-${option.id}`} onClick={() => toggleModifierOption(group.id, option.id, group.selectionMode)}><span className="option-indicator">{chosen && <Check size={13} />}</span><span className="option-name">{option.name}</span><span className="option-price">{option.priceCents ? `+${money(option.priceCents)}` : 'Included'}</span></button>; })}</section>)}</div><div className="modifier-footer"><div className="modifier-total"><span>Item total</span><strong>{money(modifierItem.priceCents + modifierExtra)}</strong></div><div className="dialog-actions"><button className="button" data-testid="button-cancel-modifiers" onClick={() => setModifierItem(null)}>Cancel</button><button className="button primary" data-testid="button-add-customized-item" onClick={confirmModifiers} disabled={!requiredModifiersComplete || busy || currentOrder?.status === 'paid'}>Add to seat · {money(modifierItem.priceCents + modifierExtra)} <Plus size={16} /></button></div></div></section></div>}

      {terminalOpen && currentOrder && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setTerminalOpen(false); }}><section className="dialog wide" role="dialog" aria-modal="true" aria-labelledby="terminal-title"><div className="dialog-head"><div><div className="eyebrow" style={{ marginBottom: 6 }}>Bell virtual terminal</div><h2 id="terminal-title">Review & close out</h2><div className="dialog-copy">{currentOrder.label} · {orderItems.length} line items</div></div><button className="close-button" data-testid="button-close-terminal" onClick={() => setTerminalOpen(false)} aria-label="Close terminal"><X size={15} /></button></div><div className="terminal-amount"><span>Balance due</span><strong data-testid="value-terminal-total">{money(grandTotal)}</strong></div><div className="total-row"><span>Subtotal</span><strong>{money(subtotal)}</strong></div><div className="dialog-copy" style={{ marginTop: 7 }}>Demo tax is not configured for this store.</div><label className="field-label">Add a tip</label><div className="tip-choices">{[0, 15, 18, 20].map((tip) => <button className={`tip-choice ${tipPct === tip ? 'active' : ''}`} key={tip} data-testid={`tip-${tip}`} onClick={() => setTipPct(tip)}>{tip}%</button>)}</div><div className="simulator-note"><strong>Simulator only — no real card charge.</strong><br />This virtual terminal records a simulated result. Bell is not connected to a payment processor.</div><div className="dialog-actions"><button className="button" data-testid="button-simulate-decline" onClick={() => runPayment('declined')} disabled={paymentMutation.isPending}>{paymentMutation.isPending ? 'Running…' : 'Simulate decline'}</button><button className="button primary" data-testid="button-simulate-approve" onClick={() => runPayment('approved')} disabled={paymentMutation.isPending}>{paymentMutation.isPending ? 'Running…' : 'Simulate approval'} <Check size={14} /></button></div>{notice.includes('declined') && <div className="error-banner" role="status" data-testid="status-payment-declined">{notice}</div>}</section></div>}

      {receipt && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setReceipt(null); }}><section className="dialog receipt-dialog" role="dialog" aria-modal="true" aria-labelledby="receipt-title"><div className="dialog-head"><div><div className="eyebrow" style={{ marginBottom: 6 }}>Virtual printer · simulation</div><h2 id="receipt-title">Receipt preview</h2><div className="dialog-copy">{receipt.orderLabel} · {new Date(receipt.createdAt).toLocaleString()}</div></div><button className="close-button" data-testid="button-close-receipt" onClick={() => setReceipt(null)} aria-label="Close receipt"><X size={15} /></button></div><div className="receipt-paper" data-testid="receipt-preview"><div className="receipt-brand">bell</div><div className="receipt-tagline">Ready. Set. Ring.</div><div className="receipt-rule" /><div className="receipt-lines">{receipt.items.map((item) => <div className="receipt-item" key={item.id}><div className="receipt-line"><span>S{item.seatNumber} · {item.quantity} × {item.name}</span><strong>{money((item.unitPriceCents + item.modifierPriceCents) * item.quantity)}</strong></div>{item.modifierSelections.map((modifier) => <div className="receipt-modifier" key={modifier.optionId}>{modifier.optionName}{modifier.priceCents > 0 ? ` · +${money(modifier.priceCents * item.quantity)}` : ' · included'}</div>)}</div>)}</div><div className="receipt-rule" /><div className="receipt-line"><span>Subtotal</span><strong>{money(receipt.amountCents)}</strong></div>{receipt.tipCents > 0 && <div className="receipt-line"><span>Tip</span><strong>{money(receipt.tipCents)}</strong></div>}<div className="receipt-line receipt-total"><span>Paid · simulated</span><strong>{money(receipt.amountCents + receipt.tipCents)}</strong></div><div className="receipt-footer">No real payment was processed.<br />Transaction {receipt.transactionId.slice(-8).toUpperCase()}</div></div>{receiptPrintMessage && <div className="status-message" role="status" data-testid="status-virtual-print">{receiptPrintMessage}</div>}<div className="dialog-actions"><button className="button" data-testid="button-done-receipt" onClick={() => setReceipt(null)}>Done</button><button className="button primary" data-testid="button-simulate-print" onClick={() => setReceiptPrintMessage('Receipt sent to the virtual printer preview. No physical printer is connected.')}><Printer size={14} /> Simulate print</button></div></section></div>}
    </div>
  );
}

function Router() {
  return (
    // Keep a shared shell (sidebar, navbar) outside the boundary so it
    // survives a page crash.
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={Home} />
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
