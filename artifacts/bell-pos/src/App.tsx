import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import {
  ArrowLeft, BadgeCheck, Banknote, Check, ChefHat, ChevronDown, Clock3, CreditCard, ArrowRightLeft, Eye, Gift, Heart, Link2,
  LockKeyhole, LogOut, Minus, Moon, Plus, Printer, Radio, ReceiptText, Search, ShoppingBag, Sun, Trash2,
  Unlink, Utensils, Users, X,
} from 'lucide-react';
import {
  getGetPosBootstrapQueryKey, getGetTableOrderQueryKey,
  useAddPosOrderItem, useCreateQuickOrder, useGetPosBootstrap, useGetTableOrder,
  useOpenPosTable, useRemovePosOrderItem, useSendPosOrder,
  useSimulatePosPayment, useGetTerminalStatus,
} from '@workspace/api-client-react';
import type { MenuItem, PaymentTransaction, PosOrder, PosOrderItem, PosTable } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Route,
  Switch,
  useLocation,
  Router as WouterRouter,
} from 'wouter';
import { CardTerminal } from '@/card-terminal';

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
  tenderType: 'cash' | 'card';
  provider: 'simulator' | 'stripe';
  transactionId: string;
  createdAt: string;
};

const demoRoles = ['Server', 'Bartender', 'Cashier', 'Floor lead'] as const;
const DEMO_STAFF_ID = 'demo-jackie';
const DEMO_SHIFT_STORAGE_KEY = 'bell-demo-current-shift-id';
const TERMINAL_ID = '01';
const TERMINAL_NAME = 'Service floor';
const TABLE_GROUPS_SESSION_KEY = 'bell-demo-table-groups';

const TABLE_OWNERS_SESSION_KEY = 'bell-demo-table-owners';
// Demo-only second server who can take over tables.
const DEMO_RECEIVING_SERVERS: Record<string, string> = { '1009': 'Mark', 'CARD-1009': 'Mark' };
const getRememberedTableOwners = (): Record<string, string> => {
  try {
    return JSON.parse(sessionStorage.getItem(TABLE_OWNERS_SESSION_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
};

type FloorTableView = 'name' | 'amount' | 'server';
type TableSelectionMode = 'attach' | 'detach';
type FloorTableGroup = { id: string; tableIds: string[] };

const getRememberedTableGroups = (): FloorTableGroup[] => {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(TABLE_GROUPS_SESSION_KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.flatMap((value): FloorTableGroup[] => {
      if (!value || typeof value !== 'object') return [];
      const group = value as { id?: unknown; tableIds?: unknown };
      if (typeof group.id !== 'string' || !Array.isArray(group.tableIds)) return [];
      const tableIds = [...new Set(group.tableIds.filter((id): id is string => typeof id === 'string'))];
      return tableIds.length > 1 ? [{ id: group.id, tableIds }] : [];
    });
  } catch {
    return [];
  }
};

const getRememberedDemoShiftId = () => {
  try {
    return sessionStorage.getItem(DEMO_SHIFT_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
};
const getRememberedDemoRole = () => {
  try {
    const role = sessionStorage.getItem('bell-demo-active-role');
    return demoRoles.includes(role as typeof demoRoles[number]) ? role ?? '' : '';
  } catch {
    return '';
  }
};

function Home() {
  const qc = useQueryClient();
  const [activeRole, setActiveRole] = useState<string>(getRememberedDemoRole);
  const [demoStaff, setDemoStaff] = useState<{ id: string; name: string; roles: string[] } | null>(() =>
    getRememberedDemoRole() ? { id: DEMO_STAFF_ID, name: 'Jackie', roles: [...demoRoles] } : null,
  );
  const [kioskStep, setKioskStep] = useState<'welcome' | 'pin' | 'role' | 'floor'>(() =>
    getRememberedDemoRole() ? 'pin' : 'welcome',
  );
  const [pinPurpose, setPinPurpose] = useState<'clock-in' | 'unlock' | 'manager-approval' | 'clock-out'>(() =>
    getRememberedDemoRole() ? 'unlock' : 'clock-in',
  );
  const [isRoleChange, setIsRoleChange] = useState(false);
  const [pendingRole, setPendingRole] = useState('');
  const [currentShiftId, setCurrentShiftId] = useState(getRememberedDemoShiftId);
  const bootstrapParams = currentShiftId && demoStaff
    ? { shiftId: currentShiftId, staffId: demoStaff.id }
    : undefined;
  const bootstrap = useGetPosBootstrap(bootstrapParams, {
    query: { enabled: kioskStep === 'floor' && Boolean(bootstrapParams), queryKey: getGetPosBootstrapQueryKey(bootstrapParams) },
  });
  const openTableMutation = useOpenPosTable();
  const createQuickMutation = useCreateQuickOrder();
  const addItemMutation = useAddPosOrderItem();
  const removeMutation = useRemovePosOrderItem();
  const sendMutation = useSendPosOrder();
  const paymentMutation = useSimulatePosPayment();
  const terminalStatus = useGetTerminalStatus().data;
  const stripeTerminal = terminalStatus?.configured ?? false;
  const [cardPending, setCardPending] = useState(false);

  const [isDark, setIsDark] = useState(() => localStorage.getItem('bell-theme') !== 'light');
  const [tenderType, setTenderType] = useState<'cash' | 'card'>('card');
  const [floorClock, setFloorClock] = useState(() => new Date());
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [floorTableView, setFloorTableView] = useState<FloorTableView>('name');
  const [tableSelectionMode, setTableSelectionMode] = useState<TableSelectionMode | null>(null);
  const [selectedGroupTableIds, setSelectedGroupTableIds] = useState<string[]>([]);
  const [tableGroups, setTableGroups] = useState<FloorTableGroup[]>(getRememberedTableGroups);
  const [tableOwners, setTableOwners] = useState<Record<string, string>>(getRememberedTableOwners);
  const [transferOpen, setTransferOpen] = useState(false);
  const [clockOutBlocked, setClockOutBlocked] = useState(false);
  const [transferCode, setTransferCode] = useState('');
  const [transferError, setTransferError] = useState('');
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
  const [pin, setPin] = useState('');
  const cardWedgeBuffer = useRef('');
  const [loginError, setLoginError] = useState('');
  const [floorNotice, setFloorNotice] = useState('');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem('bell-theme', isDark ? 'dark' : 'light');
  }, [isDark]);

  useEffect(() => {
    const timer = window.setInterval(() => setFloorClock(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(TABLE_GROUPS_SESSION_KEY, JSON.stringify(tableGroups));
    } catch {
      // Table groups remain usable in memory if terminal-session storage is unavailable.
    }
  }, [tableGroups]);

  const data = bootstrap.data;
  const tables = data?.tables ?? [];
  const selectedTable = tables.find((table) => table.id === selectedTableId) ?? null;
  const tableOrderQuery = useGetTableOrder(selectedTableId ?? '', {
    query: { enabled: kioskStep === 'floor' && Boolean(selectedTableId) && selectedTable?.status !== 'available', queryKey: getGetTableOrderQueryKey(selectedTableId ?? '') },
  });
  const tableSnapshot = tableOrderQuery.data;
  const currentOrder = quickOrder ?? tableSnapshot?.order ?? null;
  const orderItems = quickOrder ? quickItems : (tableSnapshot?.items ?? []);
  const sections = useMemo(() => ['All sections', ...new Set(tables.map((table) => table.section))], [tables]);
  const categories = ['All items', ...(data?.categories ?? [])];
  const visibleTables = tables.filter((table) => section === 'All sections' || table.section === section);
  const tableGroupNumbers = new Map<string, number>();
  tableGroups.forEach((group, index) => group.tableIds.forEach((tableId) => tableGroupNumbers.set(tableId, index + 1)));
  const selectedGroupTableIdSet = new Set(selectedGroupTableIds);
  const tableViewModeLabels: Record<FloorTableView, string> = {
    name: 'Names',
    amount: 'Amounts',
    server: 'Servers',
  };
  const ownerOf = (table: PosTable) => table.status === 'occupied' ? tableOwners[table.id] ?? demoStaff?.name : undefined;
  const transferableTables = tables.filter((table) => table.status === 'occupied' && ownerOf(table) === demoStaff?.name);
  const rememberTableOwners = (next: Record<string, string>) => {
    setTableOwners(next);
    try {
      sessionStorage.setItem(TABLE_OWNERS_SESSION_KEY, JSON.stringify(next));
    } catch {
      // Ownership remains in memory if session storage is unavailable.
    }
  };
  const openTransfer = () => {
    cancelTableSelection();
    setNotice('');
    if (transferableTables.length === 0) {
      setFloorNotice('You have no open tables to transfer.');
      return;
    }
    setFloorNotice('');
    setTransferCode('');
    setTransferError('');
    setTransferOpen(true);
  };
  const confirmTransfer = () => {
    const newOwner = DEMO_RECEIVING_SERVERS[transferCode.trim().toUpperCase()];
    if (!newOwner) {
      setTransferCode('');
      setTransferError('Enter the PIN or swipe the card of a different server.');
      return;
    }
    rememberTableOwners({ ...tableOwners, ...Object.fromEntries(transferableTables.map((table) => [table.id, newOwner])) });
    setTransferOpen(false);
    setFloorNotice(`Transferred ${transferableTables.length} open ${transferableTables.length === 1 ? 'table' : 'tables'} to ${newOwner}.`);
  };
  const selectedRole = isRoleChange ? pendingRole : activeRole;
  const menuItems = (data?.menuItems ?? []).filter((item) =>
    (category === 'All items' || item.category === category) &&
    `${item.name} ${item.description} ${item.category}`.toLowerCase().includes(menuSearch.trim().toLowerCase()),
  );
  const subtotal = orderItems.reduce((sum, item) => sum + (item.unitPriceCents + item.modifierPriceCents) * item.quantity, 0);
  const grandTotal = subtotal;
  const waiting = bootstrap.isLoading;
  const loadError = bootstrap.isError;
  const busy = openTableMutation.isPending || createQuickMutation.isPending || addItemMutation.isPending || sendMutation.isPending || paymentMutation.isPending;
  const brandLogo = isDark ? '/bell-logo.png' : '/bell-logo-light.png';
  const floorDateTime = `${floorClock.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${floorClock.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;

  const refreshPos = () => {
    void qc.invalidateQueries({ queryKey: getGetPosBootstrapQueryKey(bootstrapParams) });
  };
  const ensureCurrentShift = () => {
    if (currentShiftId) return currentShiftId;
    const nextShiftId = `shift-${crypto.randomUUID()}`;
    setCurrentShiftId(nextShiftId);
    try {
      sessionStorage.setItem(DEMO_SHIFT_STORAGE_KEY, nextShiftId);
    } catch {
      // The demo shift remains in memory for this page if storage is unavailable.
    }
    return nextShiftId;
  };
  const loginDemo = (credential: string) => {
    const normalized = credential.trim().toUpperCase();
    const managerApproval = pinPurpose === 'manager-approval' || pinPurpose === 'clock-out';
    const validCredential = managerApproval
      ? normalized === '2468' || normalized === 'MGR-2468'
      : normalized === '1008' || normalized === 'CARD-1008';
    if (!validCredential) {
      setPin('');
      setLoginError(managerApproval
        ? 'Manager demo PIN or card was not recognized.'
        : 'That demo PIN or card token was not recognized.');
      return;
    }
    if (pinPurpose === 'clock-out') {
      signOutDemo();
      return;
    }
    if (managerApproval) {
      if (!pendingRole || pendingRole === activeRole) {
        setLoginError('Choose a different assigned role before requesting approval.');
        return;
      }
      setActiveRole(pendingRole);
      try {
        sessionStorage.setItem('bell-demo-active-role', pendingRole);
      } catch {
        // Approval remains in memory for this page if browser storage is unavailable.
      }
      setPendingRole('');
      setIsRoleChange(false);
      setPin('');
      setLoginError('');
      setPinPurpose('unlock');
      setScreen('floor');
      setKioskStep('floor');
      return;
    }
    if (pinPurpose === 'unlock' && demoStaff && activeRole) {
      ensureCurrentShift();
      setPin('');
      setLoginError('');
      setScreen('floor');
      setKioskStep('floor');
      return;
    }
    setDemoStaff({ id: DEMO_STAFF_ID, name: 'Jackie', roles: [...demoRoles] });
    setPin('');
    setLoginError('');
    setKioskStep('role');
  };
  const signOutDemo = () => {
    try {
      sessionStorage.removeItem('bell-demo-active-role');
      sessionStorage.removeItem(DEMO_SHIFT_STORAGE_KEY);
    } catch {
      // The demo flow can still run when browser storage is unavailable.
    }
    setDemoStaff(null);
    setCurrentShiftId('');
    setActiveRole('');
    setPendingRole('');
    setIsRoleChange(false);
    setPin('');
    setLoginError('');
    setFloorNotice('');
    setPinPurpose('clock-in');
    setNotice('');
    setSelectedTableId(null);
    setQuickOrder(null);
    setQuickItems([]);
    setOpenDialog(false);
    setQuickDialog(false);
    setModifierItem(null);
    setTerminalOpen(false);
    setReceipt(null);
    cardWedgeBuffer.current = '';
    setKioskStep('welcome');
    setScreen('floor');
  };
  const lockTerminal = () => {
    if (!demoStaff || !activeRole) {
      signOutDemo();
      return;
    }
    setPinPurpose('unlock');
    setTransferOpen(false);
    setClockOutBlocked(false);
    setPin('');
    setLoginError('');
    setNotice('');
    setFloorNotice('');
    setOpenDialog(false);
    setQuickDialog(false);
    setModifierItem(null);
    setTerminalOpen(false);
    cardWedgeBuffer.current = '';
    setScreen('floor');
    setKioskStep('pin');
  };
  const clockInDemo = () => {
    if (!demoStaff || !activeRole) return;
    ensureCurrentShift();
    try {
      sessionStorage.setItem('bell-demo-active-role', activeRole);
    } catch {
      // Session state remains in memory for this page if storage is unavailable.
    }
    setPinPurpose('unlock');
    setIsRoleChange(false);
    setPendingRole('');
    setKioskStep('floor');
    setFloorNotice('');
  };
  const beginManagerApproval = () => {
    if (!isRoleChange || !pendingRole || pendingRole === activeRole) return;
    setPin('');
    setLoginError('');
    cardWedgeBuffer.current = '';
    setPinPurpose('manager-approval');
    setKioskStep('pin');
  };
  const beginClockOut = async () => {
    cancelTableSelection();
    // Check against fresh table data; never allow clock out if it cannot be verified.
    const latest = await bootstrap.refetch();
    if (latest.isError || !latest.data) {
      setNotice('');
      setFloorNotice('Could not check your open tables. Try clocking out again.');
      return;
    }
    if (latest.data.tables.some((table) => table.status === 'occupied' && ownerOf(table) === demoStaff?.name)) {
      setNotice('');
      setFloorNotice('');
      setClockOutBlocked(true);
      return;
    }
    setPin('');
    setLoginError('');
    setNotice('');
    setFloorNotice('');
    cardWedgeBuffer.current = '';
    setPinPurpose('clock-out');
    setKioskStep('pin');
  };
  const cancelClockOut = () => {
    setPin('');
    setLoginError('');
    cardWedgeBuffer.current = '';
    setPinPurpose('unlock');
    setKioskStep('floor');
  };
  const beginRoleChange = () => {
    setPendingRole(activeRole);
    setIsRoleChange(true);
    setLoginError('');
    setKioskStep('role');
  };
  const cancelRoleChange = () => {
    setPendingRole('');
    setIsRoleChange(false);
    setLoginError('');
    setKioskStep('floor');
  };
  useEffect(() => {
    if (kioskStep !== 'pin') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const scannedCard = cardWedgeBuffer.current;
        cardWedgeBuffer.current = '';
        loginDemo(scannedCard || pin);
        return;
      }
      if (event.key === 'Backspace') {
        event.preventDefault();
        if (cardWedgeBuffer.current) cardWedgeBuffer.current = cardWedgeBuffer.current.slice(0, -1);
        else setPin((current) => current.slice(0, -1));
        return;
      }
      if (/^\d$/.test(event.key)) {
        event.preventDefault();
        if (cardWedgeBuffer.current) cardWedgeBuffer.current += event.key;
        else setPin((current) => (current.length < 4 ? current + event.key : current));
      } else if (/^[a-z-]$/i.test(event.key)) {
        const next = `${cardWedgeBuffer.current}${event.key}`.toUpperCase();
        const acceptedCard = pinPurpose === 'manager-approval' || pinPurpose === 'clock-out' ? 'MGR-2468' : 'CARD-1008';
        if (acceptedCard.startsWith(next)) cardWedgeBuffer.current = next;
      } else if (event.key === 'Escape') {
        if (pinPurpose === 'clock-in') setKioskStep('welcome');
        else if (pinPurpose === 'manager-approval') setKioskStep('role');
        else if (pinPurpose === 'clock-out') { cancelClockOut(); return; }
        setPin('');
        setLoginError('');
        cardWedgeBuffer.current = '';
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [kioskStep, pin, pinPurpose, activeRole, demoStaff, pendingRole]);
  const chooseTable = (table: PosTable) => {
    setQuickOrder(null);
    setQuickItems([]);
    setSelectedTableId(table.id);
    setActiveSeat(1);
    setNotice('');
    setFloorNotice('');
    if (table.status === 'occupied') {
      setScreen('order');
    } else if (table.status === 'available') {
      setGuestCount(Math.max(1, Math.min(table.seats, 2)));
      setOpenDialog(true);
    } else {
      setFloorNotice(`${table.label} is reserved and cannot be opened right now.`);
    }
  };
  const cancelTableSelection = () => {
    setTableSelectionMode(null);
    setSelectedGroupTableIds([]);
  };
  const toggleTableSelectionMode = (mode: TableSelectionMode) => {
    if (tableSelectionMode === mode) {
      cancelTableSelection();
      setFloorNotice('');
      return;
    }
    if (mode === 'detach' && tableGroups.length === 0) {
      setFloorNotice('No tables are attached yet. Use Attach tables first.');
      return;
    }
    setTableSelectionMode(mode);
    setSelectedGroupTableIds([]);
    setFloorNotice('');
  };
  const handleFloorTableClick = (table: PosTable) => {
    if (!tableSelectionMode) {
      chooseTable(table);
      return;
    }
    if (tableSelectionMode === 'detach' && !tableGroupNumbers.has(table.id)) {
      setFloorNotice(`${table.label} is not attached to a table group.`);
      return;
    }
    setFloorNotice('');
    setSelectedGroupTableIds((current) =>
      current.includes(table.id)
        ? current.filter((tableId) => tableId !== table.id)
        : [...current, table.id],
    );
  };
  const attachSelectedTables = () => {
    if (selectedGroupTableIds.length < 2) return;
    const selectedIds = new Set(selectedGroupTableIds);
    setTableGroups((currentGroups) => {
      const groupsToMerge = currentGroups.filter((group) => group.tableIds.some((id) => selectedIds.has(id)));
      const mergedGroupIds = new Set(groupsToMerge.map((group) => group.id));
      const mergedTableIds = new Set([
        ...selectedGroupTableIds,
        ...groupsToMerge.flatMap((group) => group.tableIds),
      ]);
      return [
        ...currentGroups.filter((group) => !mergedGroupIds.has(group.id)),
        {
          id: groupsToMerge[0]?.id ?? `table-group-${crypto.randomUUID()}`,
          tableIds: [...mergedTableIds],
        },
      ];
    });
    setFloorNotice(`Attached ${selectedGroupTableIds.length} tables for this terminal session.`);
    cancelTableSelection();
  };
  const detachSelectedTables = () => {
    if (selectedGroupTableIds.length === 0) return;
    const detachedIds = new Set(selectedGroupTableIds);
    setTableGroups((currentGroups) =>
      currentGroups
        .map((group) => ({ ...group, tableIds: group.tableIds.filter((id) => !detachedIds.has(id)) }))
        .filter((group) => group.tableIds.length > 1),
    );
    setFloorNotice(`Detached ${selectedGroupTableIds.length} tables from their groups.`);
    cancelTableSelection();
  };
  const cycleFloorTableView = () => {
    const modes: FloorTableView[] = ['name', 'amount', 'server'];
    setFloorTableView((current) => modes[(modes.indexOf(current) + 1) % modes.length]);
  };
  const openTable = () => {
    if (!selectedTable) return;
    openTableMutation.mutate({ tableId: selectedTable.id, data: { guestCount } }, {
      onSuccess: (order) => {
        if (demoStaff) rememberTableOwners({ ...tableOwners, [selectedTable.id]: demoStaff.name });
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
  const showReceipt = (result: PaymentTransaction) => {
    if (!currentOrder) return;
    setReceipt({
      orderLabel: currentOrder.label,
      items: [...orderItems],
      amountCents: result.amountCents,
      tipCents: result.tipCents,
      tenderType: result.tenderType,
      provider: result.provider,
      transactionId: result.id,
      createdAt: result.createdAt,
    });
    setReceiptPrintMessage('');
    setTerminalOpen(false);
    setQuickOrder((order) => order ? { ...order, status: 'paid' } : order);
    setScreen('floor');
  };
  const cardApproved = (result: PaymentTransaction) => {
    setNotice('Stripe test payment approved. Order paid; no real money moved.');
    if (selectedTableId) void qc.invalidateQueries({ queryKey: getGetTableOrderQueryKey(selectedTableId) });
    refreshPos();
    showReceipt(result);
  };
  const runPayment = (outcome: 'approved' | 'declined') => {
    if (!currentOrder || !demoStaff) return;
    const shiftId = ensureCurrentShift();
    paymentMutation.mutate({
      orderId: currentOrder.id,
      data: {
        amountCents: grandTotal,
        tipCents: Math.round(grandTotal * tipPct / 100),
        tenderType,
        shiftId,
        staffId: demoStaff.id,
        outcome,
      },
    }, {
      onSuccess: (result) => {
        setNotice(result.status === 'approved'
          ? `Simulated ${result.tenderType} approval. Order paid; no real payment was processed.`
          : `Simulated ${result.tenderType} payment declined.`);
        if (selectedTableId) void qc.invalidateQueries({ queryKey: getGetTableOrderQueryKey(selectedTableId) });
        refreshPos();
        if (result.status === 'approved') showReceipt(result);
      },
      onError: () => setNotice('Simulator request failed. Please try again.'),
    });
  };

  return (
    <div className={`app-shell kiosk-shell ${screen === 'order' ? 'order-mode' : ''}`}>
      {kioskStep === 'welcome' && <section className="kiosk-screen welcome-screen" data-testid="screen-welcome">
        <div className="welcome-orbit orbit-one" /><div className="welcome-orbit orbit-two" />
        <div className="welcome-brand"><img src={brandLogo} alt="Bell" /></div>
        <div className="welcome-copy"><div className="eyebrow">SERVICE TERMINAL&nbsp; / &nbsp;01</div><h1>Ready.<br /><em>Set. Ring.</em></h1><p>Your shift starts here.</p></div>
        <button className="welcome-start" data-testid="button-begin-shift" onClick={() => { setLoginError(''); setPin(''); cardWedgeBuffer.current = ''; setPinPurpose('clock-in'); setKioskStep('pin'); }}>Begin shift <ArrowLeft size={19} /></button>
        <div className="welcome-foot"><span><i /> Terminal ready</span><span>Bell POS · Staff station</span></div>
      </section>}

      {kioskStep === 'pin' && <section className="kiosk-screen pin-screen" data-testid="screen-pin">
        {pinPurpose !== 'unlock' && <button className="kiosk-back" data-testid="button-pin-back" onClick={() => { if (pinPurpose === 'clock-out') { cancelClockOut(); return; } setPin(''); setLoginError(''); cardWedgeBuffer.current = ''; setKioskStep(pinPurpose === 'manager-approval' ? 'role' : 'welcome'); }}><ArrowLeft size={18} /> {pinPurpose === 'clock-out' ? 'Back to floor' : pinPurpose === 'manager-approval' ? 'Back to roles' : 'Back'}</button>}
        <div className="pin-card">
          <div className="pin-brand"><img src={brandLogo} alt="Bell" /></div>
          <div className="eyebrow">{pinPurpose === 'manager-approval' || pinPurpose === 'clock-out' ? 'MANAGER APPROVAL' : pinPurpose === 'unlock' ? 'TERMINAL LOCKED' : 'STAFF SIGN IN'}</div><h1>{pinPurpose === 'clock-out' ? 'Authorize clock out.' : pinPurpose === 'manager-approval' ? 'Authorize role change.' : pinPurpose === 'unlock' ? 'Welcome back.' : 'Clock in.'}</h1>
          <p className="pin-instruction">{pinPurpose === 'clock-out' ? `Manager approval is required to clock out ${demoStaff?.name} and end the shift.` : pinPurpose === 'manager-approval' ? `Manager approval is required to change ${activeRole} to ${pendingRole}.` : pinPurpose === 'unlock' ? `Enter your PIN to return to the floor as ${demoStaff?.name} · ${activeRole}.` : 'Enter your staff PIN or swipe your card to continue.'}</p>
          <div className="pin-dots" aria-label={`${pin.length} PIN digits entered`} data-testid="pin-progress">{Array.from({ length: 4 }, (_, index) => <i key={index} className={index < pin.length ? 'filled' : ''} />)}</div>
          <div className="pin-keypad">{['1','2','3','4','5','6','7','8','9','clear','0','enter'].map((key) => <button key={key} className={`pin-key ${key === 'enter' ? 'pin-enter' : ''} ${key === 'clear' ? 'pin-clear' : ''}`} data-testid={`pin-key-${key}`} onClick={() => key === 'clear' ? (setPin(''), cardWedgeBuffer.current = '') : key === 'enter' ? loginDemo(pin) : setPin((current) => current.length < 4 ? current + key : current)}>{key === 'clear' ? 'Clear' : key === 'enter' ? 'Enter' : key}</button>)}</div>
          <div className="swipe-hint"><Radio size={17} /><span>Keyboard wedge or card swipe ready</span></div>
          {loginError && <div className="pin-error" role="alert" data-testid="status-login-error">{loginError}</div>}
          <div className="demo-disclosure"><strong>{pinPurpose === 'manager-approval' || pinPurpose === 'clock-out' ? 'Local demo approval only' : pinPurpose === 'unlock' ? 'Checked-in demo session' : 'Local demo sign-in only'}</strong><span>{pinPurpose === 'manager-approval' || pinPurpose === 'clock-out' ? 'Manager PIN 2468 or card token MGR-2468' : pinPurpose === 'unlock' ? `Jackie · ${activeRole} · PIN 1008 or card token CARD-1008` : 'PIN 1008 or card token CARD-1008 · Jackie'}</span><small>{pinPurpose === 'manager-approval' || pinPurpose === 'clock-out' ? 'This only simulates consent. Production manager approval must be verified by the server.' : 'This is not secure production authentication. A checked-in demo role lasts for this browser tab session.'}</small></div>
        </div>
      </section>}

      {kioskStep === 'role' && demoStaff && <section className="kiosk-screen role-screen" data-testid="screen-role">
        <div className="role-topline"><div className="brand"><img className="bell-wordmark" src={brandLogo} alt="Bell" /></div><div className="terminal-label">TERMINAL 01 <i /></div></div>
        <div className="role-layout">
          <div className="role-main"><div className="role-identity"><div className="staff-initials">J</div><div><div className="eyebrow">SIGNED IN · DEMO PROFILE</div><h1>Welcome back, <em>{demoStaff.name}.</em></h1><p>{isRoleChange ? `Currently working as ${activeRole}. Choose another assigned role.` : 'Choose the role you’re working today.'}</p></div></div>
            <div className="role-picker-label">{isRoleChange ? 'CHANGE TO AN ASSIGNED ROLE' : 'TODAY’S ASSIGNED ROLES'}</div><div className="role-options">{demoStaff.roles.map((role, index) => <button key={role} className={`role-option ${selectedRole === role ? 'selected' : ''}`} data-testid={`role-${role.toLowerCase().replace(/\s+/g, '-')}`} aria-pressed={selectedRole === role} onClick={() => isRoleChange ? setPendingRole(role) : setActiveRole(role)}><span className="role-number">0{index + 1}</span><strong>{role}</strong><span className="role-check">{selectedRole === role && <Check size={17} />}</span></button>)}</div>
            <button className="role-continue" data-testid={isRoleChange ? 'button-request-role-approval' : 'button-clock-in'} disabled={!selectedRole || (isRoleChange && selectedRole === activeRole)} onClick={isRoleChange ? beginManagerApproval : clockInDemo}>{isRoleChange ? 'Request manager approval' : `Clock in as ${activeRole || '—'}`} <ArrowLeft size={18} /></button>
            <div className="demo-inline">{isRoleChange ? 'A manager PIN or card is required to change roles.' : 'Local demo role assignment only · not connected to staff authentication'}</div>
          </div>
          <aside className="role-side"><div className="role-side-mark"><BadgeCheck size={20} /><span>{isRoleChange ? 'MANAGER CHECK' : 'SHIFT READY'}</span></div><h2>{isRoleChange ? <>Change<br /><em>with approval.</em></> : <>One room.<br /><em>One good shift.</em></>}</h2><p>{isRoleChange ? 'A manager must approve the selected role before it becomes active.' : 'Pick the role assigned to you today. You can request a role change from the floor.'}</p>{isRoleChange ? <button className="role-exit" data-testid="button-cancel-role-change" onClick={cancelRoleChange}>Back to floor <ArrowLeft size={16} /></button> : <button className="role-exit" data-testid="button-role-exit" onClick={signOutDemo}>Exit terminal <X size={16} /></button>}<div className="role-side-bottom">BELL POS <span>·</span> LOCAL DEMO</div></aside>
        </div>
      </section>}

      {kioskStep === 'floor' && <>
      <aside className="sidebar">
        <div className="brand"><img className="bell-wordmark" src={brandLogo} alt="Bell" data-testid="img-bell-mark" /></div>
        <div className="side-caption">SERVICE FLOOR</div>
          <nav className="side-nav" aria-label="Service floor">
          <button className={`nav-button ${screen === 'floor' ? 'active' : ''}`} data-testid="nav-floor" aria-current={screen === 'floor' ? 'page' : undefined} onClick={() => setScreen('floor')}><Utensils /><span className="nav-text">Floor & orders</span></button>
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
        <header className="service-floor-header">
          <div className="floor-header-brand"><img className="bell-wordmark" src={brandLogo} alt="Bell" /><div className="floor-terminal-ident"><span>TERMINAL {TERMINAL_ID}</span><i /><span>{TERMINAL_NAME.toUpperCase()}</span><i /><span>{demoStaff?.name} · {activeRole}</span></div></div>
          <div className="floor-header-summary" data-testid="shift-summary" aria-label={`Simulated current shift totals for ${demoStaff?.name ?? 'employee'}`}>
            <span className="floor-header-date"><Clock3 size={13} />{floorDateTime}</span>
            <div className="floor-shift-totals">
              <span className="floor-shift-sim">SHIFT · SIM</span>
              <span className="floor-shift-total" data-testid="shift-cash-total"><b>Cash</b>{money(data?.shiftSummary.cashCents ?? 0)}</span>
              <span className="floor-shift-total" data-testid="shift-card-total"><b>Card</b>{money(data?.shiftSummary.cardCents ?? 0)}</span>
              <span className="floor-shift-total tip" data-testid="shift-tip-total"><b>Tip</b>{money(data?.shiftSummary.tipCents ?? 0)}</span>
            </div>
          </div>
          <div className="floor-header-actions"><button className="theme-toggle" onClick={() => setIsDark((value) => !value)} aria-label={`Switch to ${isDark ? 'light' : 'dark'} theme`} data-testid="toggle-theme-floor">{isDark ? <Sun size={17} /> : <Moon size={17} />}</button></div>
        </header>

        {loadError && <div className="error-banner" role="alert">Bell couldn’t load the floor right now. <button className="button small" data-testid="button-retry" onClick={() => void bootstrap.refetch()}>Retry</button></div>}
        {(notice || floorNotice) && <div className="status-message" role="status" data-testid="status-notice">{notice || floorNotice}</div>}

        <section className="kiosk-floor-layout">
          <div className="panel floor-panel">
            <div className="floor-map-titlebar"><strong>FLOOR PLAN · {section}</strong></div>
            <div className="panel-body">
              <div className="floor-section-toolbar">
                <div className="section-tabs" role="group" aria-label="Floor plan sections">{sections.map((name) => <button key={name} className={`section-tab ${section === name ? 'active' : ''}`} data-testid={`filter-section-${name.toLowerCase().replace(/\W+/g, '-')}`} onClick={() => setSection(name)}>{name}</button>)}</div>
                <div className="legend floor-section-legend" aria-label="Table status legend"><span><i /> Available</span><span><i className="occupied-dot" /> Seated</span><span><i className="reserved-dot" /> Reserved</span></div>
              </div>
              {tableSelectionMode && <div className="floor-table-selection-bar" data-testid="table-selection-banner">
                <div className="floor-table-selection-copy">
                  <strong>{tableSelectionMode === 'attach' ? 'Attach tables' : 'Detach tables'}</strong>
                  <span>{tableSelectionMode === 'attach' ? 'Select at least two tables to link them.' : 'Select linked tables to separate them.'} </span>
                  <span className="floor-table-selection-names" role="status">{selectedGroupTableIds.length === 0 ? 'None selected' : `${selectedGroupTableIds.length} selected: ${tables.filter((table) => selectedGroupTableIdSet.has(table.id)).map((table) => table.label).join(', ')}`}</span>
                </div>
                <div className="floor-table-selection-actions">
                  <button className="floor-selection-confirm" data-testid={`button-confirm-${tableSelectionMode}-tables`} onClick={tableSelectionMode === 'attach' ? attachSelectedTables : detachSelectedTables} disabled={tableSelectionMode === 'attach' ? selectedGroupTableIds.length < 2 : selectedGroupTableIds.length === 0}>{tableSelectionMode === 'attach' ? 'Attach selected' : 'Detach selected'}</button>
                  <button className="floor-selection-cancel" data-testid="button-cancel-table-selection" onClick={() => { cancelTableSelection(); setFloorNotice(''); }}>Cancel</button>
                </div>
              </div>}
              {waiting ? <div className="floor-plan" aria-label="Loading floor plan"><div className="skeleton" /></div> : visibleTables.length === 0 ? <div className="order-empty">No tables in this section yet.</div> : <div className="floor-plan" data-testid="floor-plan" aria-label={`${section} visual floor plan`}>
                <span className="floor-zone zone-upper">Window side</span>
                <span className="floor-zone zone-lower">Main room</span>
                {visibleTables.map((table) => {
                  const groupNumber = tableGroupNumbers.get(table.id);
                  const isGroupSelected = selectedGroupTableIdSet.has(table.id);
                  const displayLabel = floorTableView === 'name'
                    ? table.label
                    : floorTableView === 'amount'
                      ? money(table.totalCents)
                      : ownerOf(table) ?? 'N/A';
                  const displayMeta = floorTableView === 'name'
                    ? table.status === 'occupied'
                      ? `${table.guests ?? 0} guests · ${since(table.openSince)}`
                      : `${table.seats} seats`
                    : floorTableView === 'amount'
                      ? table.status === 'occupied'
                        ? `${table.label} · ${table.guests ?? 0} guests`
                        : `${table.label} · ${table.seats} seats`
                      : table.label;
                  return <button
                    key={table.id}
                    className={`floor-table ${table.shape} ${table.status} view-${floorTableView} ${tableSelectionMode === 'detach' && !groupNumber ? 'unselectable' : ''} ${table.id === selectedTableId ? 'selected' : ''} ${isGroupSelected ? 'multi-selected' : ''} ${groupNumber ? 'grouped' : ''}`}
                    style={{ left: `${table.x}%`, top: `${table.y}%` }}
                    data-testid={`table-${table.id}`}
                    aria-label={`${table.label}, ${table.status}, ${displayLabel}${groupNumber ? `, attached group ${groupNumber}` : ''}`}
                    aria-pressed={tableSelectionMode ? isGroupSelected : undefined}
                    title={tableSelectionMode ? `Select ${table.label} for ${tableSelectionMode === 'attach' ? 'attachment' : 'detachment'}` : groupNumber ? `Attached group ${groupNumber}` : undefined}
                    onClick={() => handleFloorTableClick(table)}
                  >
                    <span className="floor-table-label">{displayLabel}</span>
                    {isGroupSelected && <span className="floor-table-check" aria-hidden="true"><Check size={15} strokeWidth={3.5} /></span>}
                    {groupNumber && <span className="floor-table-group-badge">G{groupNumber}</span>}
                    <span className="floor-table-meta">{displayMeta}</span>
                  </button>;
                })}
              </div>}
            </div>
          </div>

          <aside className="floor-action-rail" aria-label="Floor quick actions">
            <button className="floor-quick-action primary" data-testid="button-quick-order" onClick={() => { setGuestCount(1); setQuickDialog(true); }}><ShoppingBag size={19} /><span>Quick<br />order</span></button>
            <button className="floor-quick-action table-view-action" data-testid="button-cycle-table-view" aria-label={`Table view: ${tableViewModeLabels[floorTableView]}. Cycle display mode.`} title="Cycle table names, amounts, and server owners" onClick={cycleFloorTableView}><Eye size={19} /><span>Table view<br /><small>{tableViewModeLabels[floorTableView]}</small></span></button>
            <button className={`floor-quick-action selection-action ${tableSelectionMode === 'attach' ? 'active' : ''}`} data-testid="button-attach-tables" aria-pressed={tableSelectionMode === 'attach'} onClick={() => toggleTableSelectionMode('attach')}><Link2 size={19} /><span>{tableSelectionMode === 'attach' ? <>Cancel<br />attach</> : <>Attach<br />tables</>}</span></button>
            <button className={`floor-quick-action selection-action ${tableSelectionMode === 'detach' ? 'active' : ''}`} data-testid="button-detach-tables" aria-pressed={tableSelectionMode === 'detach'} onClick={() => toggleTableSelectionMode('detach')}><Unlink size={19} /><span>{tableSelectionMode === 'detach' ? <>Cancel<br />detach</> : <>Detach<br />tables</>}</span></button>
            <button className="floor-quick-action" data-testid="button-gift-card-lookup" onClick={() => { setNotice(''); setFloorNotice('Gift card lookup is not connected yet.'); }}><Gift size={19} /><span>Gift card<br />lookup</span></button>
            <button className="floor-quick-action" data-testid="button-loyalty-lookup" onClick={() => { setNotice(''); setFloorNotice('Loyalty lookup is not connected yet.'); }}><Heart size={19} /><span>Loyalty<br />lookup</span></button>
            <button className="floor-quick-action" data-testid="button-table-transfer" onClick={openTransfer}><ArrowRightLeft size={19} /><span>Table<br />transfer</span></button>
            <button className="floor-quick-action" data-testid="button-change-role" onClick={beginRoleChange}><Users size={19} /><span>Change<br />role</span></button>
            <button className="floor-quick-action" data-testid="button-clock-out" onClick={beginClockOut}><LogOut size={19} /><span>Clock<br />out</span></button>
            <button className="floor-quick-action danger" data-testid="button-lock-exit-rail" onClick={lockTerminal}><LockKeyhole size={19} /><span>Lock /<br />exit</span></button>
          </aside>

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

        </>}

        {screen === 'order' && currentOrder && <section className="order-screen" data-testid="order-entry-screen">
          <header className="order-screen-head">
            <button className="back-floor-button" data-testid="button-back-to-floor" onClick={() => setScreen('floor')}><ChevronDown size={18} /> Floor</button>
            <div className="order-context">
              <div className="order-context-kicker"><img src={brandLogo} alt="Bell" /><span>{currentOrder.mode === 'table' ? 'TABLE SERVICE' : 'COUNTER SERVICE'}</span></div>
              <h1>{currentOrder.label || 'Quick order'}</h1>
              <div className="order-context-meta">
                <span>{currentOrder.guestCount} {currentOrder.guestCount === 1 ? 'guest' : 'guests'}</span>
                <span className="context-divider" />
                <span>{currentOrder.mode === 'table' ? selectedTable?.section ?? 'Dining room' : currentOrder.mode === 'takeaway' ? 'Takeaway' : 'Quick service'}</span>
                <span className={`order-state ${currentOrder.status}`}>{currentOrder.status === 'paid' ? 'Paid' : currentOrder.status === 'sent' ? 'Sent to kitchen' : 'In progress'}</span>
              </div>
            </div>
            <div className="order-header-tools"><span className="order-elapsed"><Clock3 size={15} /> {since(currentOrder.openedAt)}</span><button className="order-lock-button" data-testid="button-lock-terminal-order" onClick={lockTerminal}><LockKeyhole size={16} /> Lock</button><button className="theme-toggle order-theme" onClick={() => setIsDark((value) => !value)} aria-label={`Switch to ${isDark ? 'light' : 'dark'} theme`} data-testid="toggle-theme-order">{isDark ? <Sun size={18} /> : <Moon size={18} />}</button></div>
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
      </>}

      {clockOutBlocked && <div className="shade" role="presentation"><section className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="clock-out-blocked-title" data-testid="dialog-clock-out-blocked">
        <div className="dialog-head"><div><h2 id="clock-out-blocked-title">Can’t clock out yet</h2><div className="dialog-copy">Close or transfer your open tables first: <strong>{transferableTables.map((table) => table.label).join(', ')}</strong>.</div></div></div>
        <div className="dialog-actions"><button className="button" data-testid="button-clock-out-back" onClick={() => setClockOutBlocked(false)}>Back to floor</button><button className="button primary" data-testid="button-clock-out-transfer" autoFocus onClick={() => { setClockOutBlocked(false); openTransfer(); }}>Transfer tables</button></div>
      </section></div>}

      {transferOpen && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setTransferOpen(false); }}><form className="dialog transfer-dialog" role="dialog" aria-modal="true" aria-labelledby="transfer-title" onSubmit={(event) => { event.preventDefault(); confirmTransfer(); }} onKeyDown={(event) => { if (event.key === 'Escape') setTransferOpen(false); }}>
        <div className="dialog-head"><div><h2 id="transfer-title">Table transfer</h2><div className="dialog-copy">New server: enter your PIN or swipe your card to take over {transferableTables.map((table) => table.label).join(', ')}.</div></div><button type="button" className="close-button" data-testid="button-close-transfer" onClick={() => setTransferOpen(false)} aria-label="Close"><X size={15} /></button></div>
        <input className="transfer-input" type="password" autoFocus autoComplete="off" aria-label="New server PIN or card" data-testid="input-transfer-code" value={transferCode} onChange={(event) => { setTransferCode(event.target.value); setTransferError(''); }} />
        <div className="pin-keypad">{['1','2','3','4','5','6','7','8','9','clear','0','enter'].map((key) => <button key={key} type={key === 'enter' ? 'submit' : 'button'} className={`pin-key ${key === 'enter' ? 'pin-enter' : ''} ${key === 'clear' ? 'pin-clear' : ''}`} data-testid={`transfer-key-${key}`} onClick={key === 'enter' ? undefined : () => { setTransferError(''); setTransferCode((current) => key === 'clear' ? '' : current.length < 4 ? current + key : current); }}>{key === 'clear' ? 'Clear' : key === 'enter' ? 'Enter' : key}</button>)}</div>
        {transferError && <div className="pin-error" role="alert">{transferError}</div>}
        <div className="dialog-copy">Demo only: Mark, PIN 1009 or card CARD-1009.</div>
      </form></div>}

      {openDialog && selectedTable && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpenDialog(false); }}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="seat-modal-title"><div className="dialog-head"><div><h2 id="seat-modal-title">Seat {selectedTable.label}</h2><div className="dialog-copy">How many guests are joining this table?</div></div><button className="close-button" data-testid="button-close-seat-dialog" onClick={() => setOpenDialog(false)} aria-label="Close"><X size={15} /></button></div><div className="guest-stepper"><button className="step-button" data-testid="button-guests-decrement" onClick={() => setGuestCount((count) => Math.max(1, count - 1))} aria-label="Remove a guest"><Minus size={14} /></button><div><div className="guest-number" data-testid="value-guest-count">{guestCount}</div><div className="eyebrow" style={{ textAlign: 'center' }}>Guests</div></div><button className="step-button" data-testid="button-guests-increment" onClick={() => setGuestCount((count) => Math.min(selectedTable.seats, count + 1))} aria-label="Add a guest"><Plus size={14} /></button></div><div className="dialog-copy">This table seats up to {selectedTable.seats}. Seats will be ready for individual ordering.</div><div className="dialog-actions"><button className="button" data-testid="button-cancel-open-table" onClick={() => setOpenDialog(false)}>Not now</button><button className="button primary" data-testid="button-confirm-open-table" onClick={openTable} disabled={openTableMutation.isPending}>{openTableMutation.isPending ? 'Opening…' : 'Seat guests'} <Check size={14} /></button></div></section></div>}

      {quickDialog && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setQuickDialog(false); }}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="quick-modal-title"><div className="dialog-head"><div><h2 id="quick-modal-title">Start a quick order</h2><div className="dialog-copy">Counter service or packed to go — choose the flow.</div></div><button className="close-button" data-testid="button-close-quick-dialog" onClick={() => setQuickDialog(false)} aria-label="Close"><X size={15} /></button></div><label className="field-label" htmlFor="quick-mode">Order type</label><select id="quick-mode" className="field-select" data-testid="select-quick-mode" value={quickMode} onChange={(event) => setQuickMode(event.target.value as 'quick_service' | 'takeaway')}><option value="quick_service">Quick service · dine in</option><option value="takeaway">Takeaway · to go</option></select><label className="field-label" htmlFor="quick-guests">Guest count</label><input id="quick-guests" className="field-input" type="number" min={1} max={20} data-testid="input-quick-guests" value={guestCount} onChange={(event) => setGuestCount(Math.max(1, Math.min(20, Number(event.target.value) || 1)))} /><div className="dialog-actions"><button className="button" data-testid="button-cancel-quick-order" onClick={() => setQuickDialog(false)}>Cancel</button><button className="button primary" data-testid="button-create-quick-order" onClick={startQuickOrder} disabled={createQuickMutation.isPending}>{createQuickMutation.isPending ? 'Starting…' : 'Start order'} <Plus size={14} /></button></div></section></div>}

      {modifierItem && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModifierItem(null); }}><section className="dialog modifier-dialog" role="dialog" aria-modal="true" aria-labelledby="modifier-title"><div className="dialog-head"><div><div className="eyebrow" style={{ marginBottom: 6 }}>Customize item</div><h2 id="modifier-title">{modifierItem.name}</h2><div className="dialog-copy">{money(modifierItem.priceCents)} base · assigned to Seat {activeSeat}</div></div><button className="close-button" data-testid="button-close-modifiers" onClick={() => setModifierItem(null)} aria-label="Close modifiers"><X size={18} /></button></div><div className="modifier-body">{modifierItem.modifierGroups.map((group) => <section className="modifier-group" key={group.id} data-testid={`modifier-group-${group.id}`}><div className="modifier-group-head"><div><div className="modifier-group-title">{group.name}</div><div className="modifier-group-hint">{group.selectionMode === 'single' ? 'Choose one' : 'Choose any that apply'} · {group.required ? 'Required' : 'Optional'}</div></div>{group.required && <span className="required-tag">Required</span>}</div>{group.options.map((option) => { const chosen = (modifierSelections[group.id] ?? []).includes(option.id); return <button key={option.id} className={`modifier-option ${group.selectionMode === 'multiple' ? 'multiple' : ''} ${chosen ? 'selected' : ''}`} type="button" aria-pressed={chosen} data-testid={`modifier-option-${option.id}`} onClick={() => toggleModifierOption(group.id, option.id, group.selectionMode)}><span className="option-indicator">{chosen && <Check size={13} />}</span><span className="option-name">{option.name}</span><span className="option-price">{option.priceCents ? `+${money(option.priceCents)}` : 'Included'}</span></button>; })}</section>)}</div><div className="modifier-footer"><div className="modifier-total"><span>Item total</span><strong>{money(modifierItem.priceCents + modifierExtra)}</strong></div><div className="dialog-actions"><button className="button" data-testid="button-cancel-modifiers" onClick={() => setModifierItem(null)}>Cancel</button><button className="button primary" data-testid="button-add-customized-item" onClick={confirmModifiers} disabled={!requiredModifiersComplete || busy || currentOrder?.status === 'paid'}>Add to seat · {money(modifierItem.priceCents + modifierExtra)} <Plus size={16} /></button></div></div></section></div>}

      {terminalOpen && currentOrder && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !cardPending) setTerminalOpen(false); }}>
        <section className="dialog wide" role="dialog" aria-modal="true" aria-labelledby="terminal-title">
          <div className="dialog-head">
            <div><div className="eyebrow" style={{ marginBottom: 6 }}>Bell virtual terminal</div><h2 id="terminal-title">Review & close out</h2><div className="dialog-copy">{currentOrder.label} · {orderItems.length} line items</div></div>
            <button className="close-button" data-testid="button-close-terminal" disabled={cardPending} onClick={() => setTerminalOpen(false)} aria-label="Close terminal"><X size={15} /></button>
          </div>
          <div className="terminal-amount"><span>Balance due</span><strong data-testid="value-terminal-total">{money(grandTotal)}</strong></div>
          <div className="total-row"><span>Subtotal</span><strong>{money(subtotal)}</strong></div>
          <div className="dialog-copy" style={{ marginTop: 7 }}>Demo tax is not configured for this store.</div>
          <label className="field-label">Add a tip</label>
          <div className="tip-choices">{[0, 15, 18, 20].map((tip) => <button className={`tip-choice ${tipPct === tip ? 'active' : ''}`} key={tip} data-testid={`tip-${tip}`} disabled={cardPending} onClick={() => setTipPct(tip)}>{tip}%</button>)}</div>
          <label className="field-label">Tender type</label>
          <div className="tender-choice-group" role="group" aria-label="Choose simulated cash or card">
            <button type="button" className={`tender-choice ${tenderType === 'cash' ? 'active' : ''}`} aria-pressed={tenderType === 'cash'} data-testid="tender-cash" onClick={() => setTenderType('cash')} disabled={paymentMutation.isPending || cardPending}><Banknote size={16} /> Cash</button>
            <button type="button" className={`tender-choice ${tenderType === 'card' ? 'active' : ''}`} aria-pressed={tenderType === 'card'} data-testid="tender-card" onClick={() => setTenderType('card')} disabled={paymentMutation.isPending}><CreditCard size={16} /> Card</button>
          </div>
          {stripeTerminal && tenderType === 'card' && demoStaff
            ? <CardTerminal key={currentOrder.id} orderId={currentOrder.id} totalCents={grandTotal} tipCents={Math.round(grandTotal * tipPct / 100)} getShiftId={ensureCurrentShift} staffId={demoStaff.id} onPendingChange={setCardPending} onApproved={cardApproved} />
            : <><div className="simulator-note"><strong>Simulator only — no cash is collected and no card is charged.</strong><br />This tender type is for shift totals only. Bell is not connected to a payment processor.{tenderType === 'card' && terminalStatus && !stripeTerminal && <><br />Test PIN pad unavailable: {terminalStatus.message}</>}</div>
          <div className="dialog-actions">
            <button className="button" data-testid="button-simulate-decline" onClick={() => runPayment('declined')} disabled={paymentMutation.isPending}>{paymentMutation.isPending ? 'Running…' : 'Simulate decline'}</button>
            <button className="button primary" data-testid="button-simulate-approve" onClick={() => runPayment('approved')} disabled={paymentMutation.isPending}>{paymentMutation.isPending ? 'Running…' : 'Simulate approval'} <Check size={14} /></button>
          </div></>}
          {notice.includes('declined') && <div className="error-banner" role="status" data-testid="status-payment-declined">{notice}</div>}
        </section>
      </div>}

      {receipt && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setReceipt(null); }}>
        <section className="dialog receipt-dialog" role="dialog" aria-modal="true" aria-labelledby="receipt-title">
          <div className="dialog-head">
            <div><div className="eyebrow" style={{ marginBottom: 6 }}>Virtual printer · simulation</div><h2 id="receipt-title">Receipt preview</h2><div className="dialog-copy">{receipt.orderLabel} · {new Date(receipt.createdAt).toLocaleString()}</div></div>
            <button className="close-button" data-testid="button-close-receipt" onClick={() => setReceipt(null)} aria-label="Close receipt"><X size={15} /></button>
          </div>
          <div className="receipt-paper" data-testid="receipt-preview">
            <div className="receipt-brand">bell</div><div className="receipt-tagline">Ready. Set. Ring.</div><div className="receipt-rule" />
            <div className="receipt-lines">{receipt.items.map((item) => <div className="receipt-item" key={item.id}><div className="receipt-line"><span>S{item.seatNumber} · {item.quantity} × {item.name}</span><strong>{money((item.unitPriceCents + item.modifierPriceCents) * item.quantity)}</strong></div>{item.modifierSelections.map((modifier) => <div className="receipt-modifier" key={modifier.optionId}>{modifier.optionName}{modifier.priceCents > 0 ? ` · +${money(modifier.priceCents * item.quantity)}` : ' · included'}</div>)}</div>)}</div>
            <div className="receipt-rule" /><div className="receipt-line"><span>Subtotal</span><strong>{money(receipt.amountCents)}</strong></div>
            {receipt.tipCents > 0 && <div className="receipt-line"><span>Tip</span><strong>{money(receipt.tipCents)}</strong></div>}
            <div className="receipt-line receipt-total"><span>Paid · {receipt.provider === 'stripe' ? 'Stripe test card' : `simulated ${receipt.tenderType}`}</span><strong>{money(receipt.amountCents + receipt.tipCents)}</strong></div>
            <div className="receipt-footer">No real payment was processed.<br />Transaction {receipt.transactionId.slice(-8).toUpperCase()}</div>
          </div>
          {receiptPrintMessage && <div className="status-message" role="status" data-testid="status-virtual-print">{receiptPrintMessage}</div>}
          <div className="dialog-actions"><button className="button" data-testid="button-done-receipt" onClick={() => setReceipt(null)}>Done</button><button className="button primary" data-testid="button-simulate-print" onClick={() => setReceiptPrintMessage('Receipt sent to the virtual printer preview. No physical printer is connected.')}><Printer size={14} /> Simulate print</button></div>
        </section>
      </div>}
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
