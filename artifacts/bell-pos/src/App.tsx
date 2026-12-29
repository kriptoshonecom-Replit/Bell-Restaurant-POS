import { CSSProperties, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import {
  ArrowLeft, BadgeCheck, Banknote, Check, ChefHat, ChevronDown, Clock3, CreditCard, ArrowRightLeft, Eye, Gift, Heart, Link2, Percent,
  LockKeyhole, LogOut, Minus, Moon, Plus, Printer, Radio, ReceiptText, Search, ShoppingBag, Sun, Trash2,
  Unlink, Utensils, Users, X, PencilRuler } from 'lucide-react';
import {
  getGetPosBootstrapQueryKey, getGetTableOrderQueryKey,
  useAddPosOrderItem, useCreateQuickOrder, useGetPosBootstrap, useGetTableOrder,
  getGetOrderQueryKey, useGetOrder, useChangeRole, useClockIn, useClockOut, useReleaseOrder, useSignIn, useTakeOverTable, useTransferTables, useUpdateTableGroups,
  useOpenPosTable, useRemovePosOrderItem, useSendPosOrder, useSetOrderItemHold, usePickUpOrder,
  useDuplicateOrderItem, useSimulatePosPayment, useGetTerminalStatus, getGetTerminalStatusQueryKey, getNodeAnnouncements,
} from '@workspace/api-client-react';
import type { MenuItem, PaymentTransaction, PosOrder, PosOrderItem, PosTable, RolePermission, RoleSummary, RoleRecord } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Route,
  Switch,
  useLocation,
  Router as WouterRouter,
} from 'wouter';
import { CardTerminal } from '@/card-terminal';
import { ApprovalDialog, type Approval } from '@/approval-dialog';
import { ManagerScreen } from '@/manager';
import { QuickOrderDialog, type QuickMode } from '@/quick-order';
import { GuestManager } from '@/guests';
import { OrderPage } from '@/order-page';
import { AccountPage } from '@/account-page';
import { Screensaver, WelcomeClock } from '@/screensaver';
import type { ReportData } from '@workspace/db/report';
import { downloadReport } from '@/report-pdf';
import { ReportSummaryView } from '@/report-summary';
import Kitchen from '@/kitchen';
import { BrandTheme, useBrand } from '@/brand';
import Office from '@/office';
import { FloorDesigner } from '@/floor-designer';
import { MenuManagement } from '@/menu-manager';
import { menuImageSrc } from '@/menu-images';
import '@/floor.css';
import { ElementArt, elementStyle, FloorStage, tableAlertStyle, tableStyle } from '@/floor';
import { NodeHeartbeat, PairUnit, useNode } from '@/node';
import { seatsOwing, splitCents } from '@workspace/db/split';
import { TicketLines } from '@/ticket-lines';
import { LineDialog } from '@/line-dialog';
import { HeldAlert } from '@/held-alert';
import { Cloche, ReadyAlert } from '@/ready-alert';
import { errorText, money, setToken, useKept } from '@/session';
import { applySurfaceTheme, readSurfaceTheme, saveSurfaceTheme } from '@/surface-theme';
import { EmployeeAnnouncementColumn } from '@/employee-announcements';

const queryClient = new QueryClient();

const since = (date?: string | null) => {
  if (!date) return 'Just opened';
  const mins = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 60000));
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
};

type ReceiptSnapshot = {
  orderLabel: string;
  items: PosOrderItem[];
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  tipCents: number;
  paidWith: string;
  transactionId: string;
  createdAt: string;
  quick: boolean;
};

type Role = string;
// Pale floor colors, handed out in clock-in order.
const serverColors = ['#d9c9f5', '#c5eac4', '#fad3a8', '#bfdcf7', '#f7c6dc', '#f3e8a6', '#bde8e2', '#f5c1bb'];
const serverColor = (index: number) => serverColors[index % serverColors.length];
type TerminalIdentity = { id: string; name: string };
const readTerminalIdentity = (): TerminalIdentity => {
  let id = localStorage.getItem('bell-terminal-id');
  if (!id) {
    id = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/[^a-z0-9]/gi, '').slice(-6).toUpperCase();
    localStorage.setItem('bell-terminal-id', id);
  }
  return { id, name: localStorage.getItem('bell-terminal-name') || 'Service floor' };
};
// Quick orders are split by party; table orders by seat, with seat 0 shared by the table.
const seatName = (seat: number, quick = false) => (quick ? (seat === 0 ? 'Shared' : `Party ${seat}`) : (seat === 0 ? 'Table' : `Seat ${seat}`));
const QUICK_TAB = 'quick-orders-tab';

type FloorTableView = 'name' | 'amount' | 'server' | 'time';
type TableSelectionMode = 'attach' | 'detach';
type Staff = { id: string; name: string; isManager: boolean; isKitchen: boolean; roles?: RoleSummary[] };

function Home() {
  const qc = useQueryClient();
  const [activeRole, setActiveRole] = useKept('activeRole', '');
  const [staff, setStaff] = useKept<Staff | null>('staff', null);
  const [kioskStep, setKioskStep] = useKept<'welcome' | 'pin' | 'role' | 'floor'>('kioskStep', 'welcome');
  const [pinPurpose, setPinPurpose] = useKept<'clock-in' | 'unlock' | 'manager-approval' | 'clock-out'>('pinPurpose', 'clock-in');
  const [isRoleChange, setIsRoleChange] = useKept('isRoleChange', false);
  const [pendingRole, setPendingRole] = useKept('pendingRole', '');
  const signInMutation = useSignIn();
  const clockInMutation = useClockIn();
  const changeRoleMutation = useChangeRole();
  const clockOutMutation = useClockOut();
  const transferMutation = useTransferTables();
  const groupMutation = useUpdateTableGroups();
  const releaseMutation = useReleaseOrder();
  const [terminalOpen, setTerminalOpen] = useState(false);
  const bootstrap = useGetPosBootstrap({
    query: { enabled: kioskStep === 'floor', queryKey: getGetPosBootstrapQueryKey(), refetchInterval: 5_000 },
  });
  const openTableMutation = useOpenPosTable();
  const createQuickMutation = useCreateQuickOrder();
  const addItemMutation = useAddPosOrderItem();
  const removeMutation = useRemovePosOrderItem();
  const sendMutation = useSendPosOrder();
  const holdMutation = useSetOrderItemHold();
  const pickUpMutation = usePickUpOrder();
  const paymentMutation = useSimulatePosPayment();
  const [cardPending, setCardPending] = useState(false);

  const [isDark, setIsDark] = useState(() => readSurfaceTheme('pos'));
  const [localTerminal, setTerminal] = useState<TerminalIdentity>(readTerminalIdentity);
  // A paired unit takes its identity from the back office.
  const node = useNode();
  const announcementsQuery = useQuery({
    queryKey: ['paired-node-announcements', node?.nodeId ?? 'unpaired'],
    queryFn: () => getNodeAnnouncements({ token: node!.token }),
    enabled: node?.type === 'terminal' && (kioskStep === 'welcome' || kioskStep === 'pin'),
    refetchInterval: 30_000,
    retry: false,
  });
  const employeeAnnouncements = node?.type === 'terminal' ? announcementsQuery.data ?? [] : [];
  const terminal = node ? { id: node.nodeId, name: node.name } : localTerminal;
  // Screens show the business a paired unit belongs to; its unit name stays in Manage store.
  const screenName = node?.storeName ?? terminal.name;
  const [tenderType, setTenderType] = useState<'cash' | 'card'>('card');
  const [floorClock, setFloorClock] = useState(() => new Date());
  const [selectedTableId, setSelectedTableId] = useKept<string | null>('selectedTableId', null);
  const [floorTableView, setFloorTableView] = useKept<FloorTableView>('floorTableView', 'name');
  const [tableSelectionMode, setTableSelectionMode] = useState<TableSelectionMode | null>(null);
  const [selectedGroupTableIds, setSelectedGroupTableIds] = useState<string[]>([]);
  const [transferOpen, setTransferOpen] = useState(false);
  const [statement, setStatement] = useState<{ name: string; data: ReportData } | null>(null);
  const [takeTableId, setTakeTableId] = useState<string | null>(null);
  const [takeCode, setTakeCode] = useState('');
  const [takeError, setTakeError] = useState('');
  const takeOverMutation = useTakeOverTable();
  const [clockOutBlocked, setClockOutBlocked] = useState(false);
  const [transferCode, setTransferCode] = useState('');
  const [transferError, setTransferError] = useState('');
  const [quickOrderId, setQuickOrderId] = useKept<string | null>('quickOrderId', null);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [managerOpen, setManagerOpen] = useKept('managerOpen', false);
  const [split, setSplit] = useState<'full' | 'equal' | 'seat' | 'items'>('full');
  const [paySeat, setPaySeat] = useState(1);
  const [payItemIds, setPayItemIds] = useState<string[]>([]);
  const [tipsPaid, setTipsPaid] = useState(0);
  const [activeSeat, setActiveSeat] = useKept('activeSeat', 1);
  const [guestCount, setGuestCount] = useState(2);
  const [openDialog, setOpenDialog] = useState(false);
  const [quickDialog, setQuickDialog] = useState(false);
  // Asked only at checkout, when someone is signed in.
  const terminalStatus = useGetTerminalStatus({ query: { enabled: terminalOpen, queryKey: getGetTerminalStatusQueryKey() } }).data;
  const stripeTerminal = terminalStatus?.configured ?? false;
  const [receipt, setReceipt] = useState<ReceiptSnapshot | null>(null);
  const [receiptPrintMessage, setReceiptPrintMessage] = useState('');
  const [tipPct, setTipPct] = useState(18);
  // '' means everything in the chosen menu.
  const [category, setCategory] = useKept('menuCategory', '');
  const [menuChoice, setMenuChoice] = useKept('menuChoice', '');
  const [section, setSection] = useKept('section', '');
  const [notice, setNoticeValue] = useState('');
  const [noticeVersion, setNoticeVersion] = useState(0);
  const setNotice = (message: string) => {
    setNoticeValue(message);
    if (message) setNoticeVersion((version) => version + 1);
  };
  const [menuSearch, setMenuSearch] = useState('');
  const [screen, setScreen] = useKept<'floor' | 'order' | 'design' | 'menu' | 'guests'>('screen', 'floor');
  // A tab left on the former online ordering screen goes back to the floor.
  useEffect(() => { if ((screen as string) === 'web') setScreen('floor'); }, [screen, setScreen]);
  const [openLineId, setOpenLineId] = useState<string | null>(null);
  const duplicateMutation = useDuplicateOrderItem();
  const [pin, setPin] = useState('');
  const cardWedgeBuffer = useRef('');
  const [loginError, setLoginError] = useState('');
  const [floorNotice, setFloorNoticeState] = useState('');
  const [floorNoticeVersion, setFloorNoticeVersion] = useState(0);
  const setFloorNotice = (message: string) => {
    setFloorNoticeState(message);
    if (message) setFloorNoticeVersion((version) => version + 1);
  };

  // System messages leave by themselves.
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 5_000);
    return () => window.clearTimeout(timer);
  }, [notice, noticeVersion]);
  useEffect(() => {
    if (!floorNotice) return;
    const timer = window.setTimeout(() => setFloorNotice(''), 5_000);
    return () => window.clearTimeout(timer);
  }, [floorNotice]);

  useEffect(() => {
    applySurfaceTheme(isDark);
    saveSurfaceTheme('pos', isDark);
  }, [isDark]);

  useEffect(() => {
    const timer = window.setInterval(() => setFloorClock(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const data = bootstrap.data;
  useEffect(() => {
    if (!staff || !data?.availableRoles) return;
    setStaff((current) => current ? { ...current, roles: data.availableRoles } : current);
  }, [data?.availableRoles, staff?.id, setStaff]);
  const roleOptions: RoleSummary[] = [
    ...(staff?.isManager ? [{ name: 'Manager', declaration: 'Protected manager account access.', permissions: [] as RolePermission[] }] : []),
    ...(staff?.roles ?? []).filter((role) => role.permissions.includes('pos')),
  ];
  const currentRolePermissions = staff?.isManager && activeRole === 'Manager'
    ? ['pos', 'checkout', 'kds', 'manager_tools', 'cash_drawer'] as RolePermission[]
    : data?.permissions ?? staff?.roles?.find((role) => role.name === activeRole)?.permissions ?? [];
  const canUsePermission = (permission: RolePermission) => currentRolePermissions.includes(permission);
  const defaultQuickOrderMode = node?.type === 'terminal' && node.defaultOrderType === 'Takeaway' ? 'takeaway' : 'quick_service';
  const tables = data?.tables ?? [];
  const selectedTable = tables.find((table) => table.id === selectedTableId) ?? null;
  const tableOrderQuery = useGetTableOrder(selectedTableId ?? '', {
    query: { enabled: kioskStep === 'floor' && Boolean(selectedTableId) && selectedTable?.status === 'occupied', queryKey: getGetTableOrderQueryKey(selectedTableId ?? ''), refetchInterval: terminalOpen ? false : 5_000 },
  });
  const quickOrderQuery = useGetOrder(quickOrderId ?? '', {
    query: { enabled: kioskStep === 'floor' && Boolean(quickOrderId), queryKey: getGetOrderQueryKey(quickOrderId ?? ''), refetchInterval: terminalOpen ? false : 5_000 },
  });
  const snapshot = quickOrderId ? quickOrderQuery.data : tableOrderQuery.data;
  const currentOrder = snapshot?.order ?? null;
  const orderItems = snapshot?.items ?? [];
  const floors = data?.floors ?? [];
  const sections = floors.map((floor) => floor.name);
  const menus = data?.menus ?? [];
  const activeMenu = menus.find((menu) => menu.id === menuChoice) ?? menus[0];
  const menuCategories = (data?.categories ?? [])
    .filter((entry) => entry.menuId === activeMenu?.id)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const chosenCategory = menuCategories.find((entry) => entry.id === category);
  // The first floor when nothing, or a floor that no longer exists, was chosen.
  const activeFloor = floors.find((floor) => floor.name === section) ?? floors[0];
  const visibleTables = tables.filter((table) => table.section === activeFloor?.name);
  const groupIds = [...new Set(tables.flatMap((table) => table.groupId ?? []))].sort();
  const tableGroupNumbers = new Map<string, number>(tables.flatMap((table) => table.groupId ? [[table.id, groupIds.indexOf(table.groupId) + 1] as [string, number]] : []));
  const selectedGroupTableIdSet = new Set(selectedGroupTableIds);
  const tableViewModeLabels: Record<FloorTableView, string> = {
    name: 'Names',
    amount: 'Amounts',
    server: 'Servers',
    time: 'Time',
  };
  const ownerOf = (table: PosTable) => table.status === 'occupied' ? table.ownerName ?? undefined : undefined;
  const transferableTables = tables.filter((table) => table.mine);
  const takeTable = tables.find((table) => table.id === takeTableId) ?? null;
  const confirmTakeOver = () => {
    if (!takeTable) return;
    takeOverMutation.mutate({ tableId: takeTable.id, data: { code: takeCode.trim() } }, {
      onSuccess: async (result) => {
        // Wait for the floor to show the new owner, or the table still looks locked.
        await bootstrap.refetch();
        setTakeTableId(null);
        setSelectedTableId(takeTable.id);
        setQuickOrderId(null);
        setActiveSeat(1);
        setFloorNotice('');
        setNotice(result.message);
        void qc.invalidateQueries({ queryKey: getGetTableOrderQueryKey(takeTable.id) });
        setScreen('order');
      },
      onError: (error) => {
        setTakeCode('');
        setTakeError(errorText(error));
      },
    });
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
    transferMutation.mutate({ data: { receiverCode: transferCode.trim() } }, {
      onSuccess: (result) => {
        setTransferOpen(false);
        setFloorNotice(result.message);
        refreshPos();
      },
      onError: (error) => {
        setTransferCode('');
        setTransferError(errorText(error));
      },
    });
  };
  const selectedRole = isRoleChange ? pendingRole : activeRole;
  const query = menuSearch.trim().toLowerCase();
  // A search looks through every menu.
  const menuItems = (data?.menuItems ?? []).filter((item) => {
    if (query) return `${item.name} ${item.description} ${item.category} ${item.sku}`.toLowerCase().includes(query);
    const own = menuCategories.find((entry) => entry.id === item.categoryId);
    return Boolean(own) && (!chosenCategory || own!.id === chosenCategory.id);
  });
  const subtotal = currentOrder?.subtotalCents ?? 0;
  const grandTotal = currentOrder?.totalCents ?? 0;
  const balance = currentOrder?.balanceCents ?? 0;
  const partPaid = (currentOrder?.paidCents ?? 0) > 0;
  const liveItems = orderItems.filter((item) => item.status !== 'voided');
  const hasNewItems = orderItems.some((item) => item.status === 'new' && !item.held);
  const heldCount = orderItems.filter((item) => item.held).reduce((sum, item) => sum + item.quantity, 0);
  const isQuick = currentOrder ? currentOrder.mode !== 'table' : Boolean(quickOrderId);
  const quickTab = section === QUICK_TAB;
  const quickOrders = data?.quickOrders ?? [];
  const quickHeld = quickOrders.reduce((sum, order) => sum + order.heldCount, 0);
  const readyOrders = data?.readyOrders ?? [];
  const readyFor = (match: (order: (typeof readyOrders)[number]) => boolean) => readyOrders.filter(match).reduce((sum, order) => sum + order.count, 0);
  const quickReady = readyFor((order) => !order.tableId);
  const pickUp = (orderId: string) => pickUpMutation.mutate({ orderId }, {
    onSuccess: () => void bootstrap.refetch(),
    onError: (error) => setFloorNotice(errorText(error)),
  });
  const guests = Math.max(1, currentOrder?.guestCount ?? 1);
  const seats = Array.from({ length: guests }, (_, index) => index + 1);
  const bill = { taxRateBps: currentOrder?.taxRateBps, totalCents: grandTotal, balanceCents: balance, guestCount: guests, equalPaid: currentOrder?.equalPaid ?? 0, paidSeats: currentOrder?.paidSeats ?? [], paidItemIds: currentOrder?.paidItemIds ?? [] };
  const unpaidSeats = seatsOwing(bill, orderItems);
  // Items somebody has already paid for, picked one by one or through their seat.
  const paidIds = new Set([...bill.paidItemIds, ...liveItems.filter((item) => bill.paidSeats.includes(item.seatNumber)).map((item) => item.id)]);
  const activePaySeat = unpaidSeats.includes(paySeat) ? paySeat : unpaidSeats[0];
  const selectedPayIds = payItemIds.filter((id) => liveItems.some((item) => item.id === id) && !bill.paidItemIds.includes(id));
  const splitChoice = split === 'equal' ? { kind: 'equal' as const }
    : split === 'seat' ? { kind: 'seat' as const, seat: activePaySeat }
    : split === 'items' ? { kind: 'items' as const, itemIds: selectedPayIds }
    : undefined;
  const payNow = splitChoice ? splitCents(bill, orderItems, splitChoice) : balance;
  // Preselect the middle suggestion; if the chosen one is no longer offered, fall back to it.
  const tipList = data?.tipChoices ?? [];
  const tipDefault = tipList[Math.floor((tipList.length - 1) / 2)] ?? 0;
  useEffect(() => { if (data && tipPct !== 0 && !tipList.includes(tipPct)) setTipPct(tipDefault); }, [tipList.join(), tipPct]);
  const tipNow = Math.round(payNow * tipPct / 100);
  const waiting = bootstrap.isLoading;
  const loadError = bootstrap.isError;
  const busy = openTableMutation.isPending || createQuickMutation.isPending || addItemMutation.isPending || sendMutation.isPending || paymentMutation.isPending;
  const storeLogo = useBrand()?.logo;
  const brandLogo = storeLogo ?? (isDark ? '/bell-logo.png' : '/bell-logo-light.png');
  const floorDateTime = `${floorClock.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${floorClock.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;

  const refreshPos = () => {
    void qc.invalidateQueries({ queryKey: getGetPosBootstrapQueryKey() });
  };
  const refreshOrder = () => {
    if (selectedTableId) void qc.invalidateQueries({ queryKey: getGetTableOrderQueryKey(selectedTableId) });
    if (quickOrderId) void qc.invalidateQueries({ queryKey: getGetOrderQueryKey(quickOrderId) });
    refreshPos();
  };
  const clearCodes = () => {
    setPin('');
    setLoginError('');
    cardWedgeBuffer.current = '';
  };
  const submitCode = (credential: string) => {
    const code = credential.trim();
    if (code.length < 4 || signInMutation.isPending || changeRoleMutation.isPending || clockOutMutation.isPending) return;
    const rejected = (error: unknown) => {
      setPin('');
      setLoginError(errorText(error));
    };
    if (pinPurpose === 'clock-out') {
      clockOutMutation.mutate({ data: { managerCode: code } }, {
        onSuccess: (report) => {
          signOut();
          setStatement(report as unknown as { name: string; data: ReportData });
        },
        onError: rejected,
      });
      return;
    }
    if (pinPurpose === 'manager-approval') {
      changeRoleMutation.mutate({ data: { role: pendingRole as Role, managerCode: code } }, {
        onSuccess: (shift) => {
          clearCodes();
          setActiveRole(shift.role);
          setPendingRole('');
          setIsRoleChange(false);
          setPinPurpose('unlock');
          setKioskStep('floor');
        },
        onError: rejected,
      });
      return;
    }
    signInMutation.mutate({ data: { code } }, {
      onSuccess: (session) => {
        clearCodes();
        if (session.staff.isKitchen) {
          setLoginError('Kitchen Expediters sign in on the kitchen display, not the terminal.');
          return;
        }
        if (!session.staff.isManager && !session.staff.roles.some((role) => role.permissions.includes('pos'))) {
          setLoginError('This account has no POS role. Ask a manager to assign one.');
          return;
        }
        setToken(session.token);
        qc.clear();
        setStaff(session.staff);
        setActiveRole(session.shift?.role ?? '');
        setScreen('floor');
        setKioskStep(session.shift ? 'floor' : 'role');
      },
      onError: rejected,
    });
  };
  const closePanels = () => {
    setNotice('');
    setFloorNotice('');
    setTransferOpen(false);
    setTakeTableId(null);
    setClockOutBlocked(false);
    setOpenDialog(false);
    setQuickDialog(false);
    setOpenLineId(null);
    setTerminalOpen(false);
    setApproval(null);
    setManagerOpen(false);
    setReceipt(null);
    setSelectedTableId(null);
    setQuickOrderId(null);
    setScreen('floor');
  };
  const signOut = () => {
    setToken(null);
    qc.clear();
    setStaff(null);
    setActiveRole('');
    setPendingRole('');
    setIsRoleChange(false);
    clearCodes();
    closePanels();
    setPinPurpose('clock-in');
    setKioskStep('welcome');
  };
  const lockTerminal = () => {
    if (!staff || !activeRole) {
      signOut();
      return;
    }
    setToken(null);
    qc.clear();
    closePanels();
    clearCodes();
    setPinPurpose('unlock');
    setKioskStep('pin');
  };
  // An expired session, or a shift closed by end of day, returns to the welcome screen.
  useEffect(() => {
    if (kioskStep === 'floor' && (bootstrap.error as { status?: number } | null)?.status === 401) signOut();
  }, [bootstrap.error, kioskStep]);
  // If an open table is taken over from another terminal, leave it at once.
  useEffect(() => {
    if (!selectedTable?.locked) return;
    closePanels();
    setFloorNotice(`${selectedTable.label} now belongs to ${selectedTable.ownerName}.`);
  }, [selectedTable?.locked]);
  // A reload can bring back a ticket that has since been paid or closed elsewhere.
  useEffect(() => {
    if (screen !== 'order' || terminalOpen) return;
    const finished = currentOrder
      ? currentOrder.status === 'paid' || currentOrder.status === 'closed'
      : !quickOrderId && Boolean(data) && !bootstrap.isFetching && !openTableMutation.isPending && selectedTable?.status !== 'occupied';
    if (finished) closePanels();
  }, [screen, terminalOpen, currentOrder?.status, data, bootstrap.isFetching, selectedTable?.status]);
  const clockIn = () => {
    if (!staff || !activeRole) return;
    clockInMutation.mutate({ data: { role: activeRole as Role } }, {
      onSuccess: (shift) => {
        setActiveRole(shift.role);
        setPinPurpose('unlock');
        setKioskStep('floor');
        setFloorNotice('');
      },
      onError: (error) => {
        if ((error as { status?: number }).status === 401) signOut();
        else setLoginError(errorText(error));
      },
    });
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
    if (latest.data.tables.some((table) => table.mine)) {
      setNotice('');
      setFloorNotice('');
      setClockOutBlocked(true);
      return;
    }
    clearCodes();
    setNotice('');
    setFloorNotice('');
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
        submitCode(scannedCard || pin);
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
        else setPin((current) => (current.length < 8 ? current + event.key : current));
      } else if (/^[a-z-]$/i.test(event.key)) {
        cardWedgeBuffer.current += event.key;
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
  }, [kioskStep, pin, pinPurpose, activeRole, staff, pendingRole]);
  const chooseTable = (table: PosTable) => {
    if (table.locked) {
      setTakeCode('');
      setTakeError('');
      setNotice('');
      setFloorNotice('');
      setTakeTableId(table.id);
      return;
    }
    setQuickOrderId(null);
    void qc.invalidateQueries({ queryKey: getGetTableOrderQueryKey(table.id) });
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
    if (mode === 'detach' && groupIds.length === 0) {
      setFloorNotice('No tables are attached yet. Use Attach tables first.');
      return;
    }
    if (quickTab) setSection('');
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
  const changeGroups = (action: 'attach' | 'detach') => {
    groupMutation.mutate({ data: { action, tableIds: selectedGroupTableIds } }, {
      onSuccess: (result) => {
        setFloorNotice(result.message);
        cancelTableSelection();
        refreshPos();
      },
      onError: (error) => setFloorNotice(errorText(error)),
    });
  };
  const attachSelectedTables = () => {
    if (selectedGroupTableIds.length >= 2) changeGroups('attach');
  };
  const detachSelectedTables = () => {
    if (selectedGroupTableIds.length) changeGroups('detach');
  };
  const cycleFloorTableView = () => {
    const modes: FloorTableView[] = ['name', 'amount', 'server', 'time'];
    setFloorTableView((current) => modes[(modes.indexOf(current) + 1) % modes.length]);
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
      },
      onError: (error) => setNotice(errorText(error, 'Could not open this table. Try again.')),
    });
  };
  const openQuickOrder = (orderId: string) => {
    setSelectedTableId(null);
    setQuickOrderId(orderId);
    setActiveSeat(1);
    setNotice('');
    setScreen('order');
  };
  const startQuickOrder = (mode: QuickMode, people: number, guestId?: string) => {
    createQuickMutation.mutate({ data: { mode, guestCount: people, guestId } }, {
      onSuccess: (order) => {
        setQuickOrderId(order.id);
        qc.setQueryData(getGetOrderQueryKey(order.id), { order, items: [] });
        setSelectedTableId(null);
        setActiveSeat(1);
        setQuickDialog(false);
        setNotice(`${mode === 'takeaway' ? 'Takeaway' : 'Quick-service'} order started.`);
        refreshPos();
        setScreen('order');
      },
      onError: (error) => setNotice(errorText(error, 'Could not start the order. Try again.')),
    });
  };
  const addMenuItem = (item: MenuItem) => {
    if (!currentOrder) return;
    addItemMutation.mutate({
      orderId: currentOrder.id,
      data: { menuItemId: item.id, seatNumber: activeSeat, quantity: 1 },
    }, {
      onSettled: refreshOrder,
      onSuccess: () => {
        setNotice(`${item.name} added to ${isQuick ? `party ${activeSeat}` : activeSeat ? `seat ${activeSeat}` : 'the table'}.`);
      },
      onError: (error) => setNotice(errorText(error, `Couldn't add ${item.name}. Please retry.`)),
    });
  };
  const duplicateItem = (item: PosOrderItem) => {
    duplicateMutation.mutate({ orderId: item.orderId, itemId: item.id }, {
      onSettled: refreshOrder,
      onSuccess: () => {
        setNotice(`${item.name} duplicated.`);
      },
      onError: (error) => setNotice(errorText(error, 'This item could not be duplicated.')),
    });
  };
  const openLine = orderItems.find((item) => item.id === openLineId) ?? null;
  const removeItem = (item: PosOrderItem) => {
    removeMutation.mutate({ orderId: item.orderId, itemId: item.id }, {
      onSettled: refreshOrder,
      onError: (error) => setNotice(errorText(error, 'This item could not be removed.')),
    });
  };
  const sendOrder = () => {
    if (!currentOrder) return;
    sendMutation.mutate({ orderId: currentOrder.id }, {
      onSettled: refreshOrder,
      onSuccess: () => {
        setNotice('Order sent.');
      },
      onError: (error) => setNotice(errorText(error, 'The order failed to send. Try again.')),
    });
  };
  const holdItem = (item: PosOrderItem, held: boolean) => {
    holdMutation.mutate({ orderId: item.orderId, itemId: item.id, data: { held } }, {
      onSettled: refreshOrder,
      onSuccess: () => {
        setOpenLineId(null);
        setNotice(held ? `${item.name} is on hold.` : `${item.name} released to the kitchen.`);
      },
      onError: (error) => setNotice(errorText(error, 'That did not work. Try again.')),
    });
  };
  const releaseOrder = () => {
    if (!currentOrder) return;
    releaseMutation.mutate({ orderId: currentOrder.id }, {
      onSuccess: (result) => {
        closePanels();
        setFloorNotice(result.message);
        refreshPos();
      },
      onError: (error) => setNotice(errorText(error)),
    });
  };
  const openCheckout = () => {
    setSplit(currentOrder?.splitKind ?? 'full');
    setPayItemIds([]);
    setTipsPaid(0);
    setNotice('');
    setTerminalOpen(true);
  };
  const paymentApproved = (result: PaymentTransaction) => {
    if (!currentOrder) return;
    setCardPending(false);
    const left = balance - result.amountCents;
    const tips = tipsPaid + result.tipCents;
    refreshOrder();
    if (left > 0) {
      // Show the new balance straight away so the next guest cannot be charged the old one.
      const key = quickOrderId ? getGetOrderQueryKey(quickOrderId) : getGetTableOrderQueryKey(selectedTableId ?? '');
      qc.setQueryData(key, { items: orderItems, order: {
        ...currentOrder,
        paidCents: currentOrder.paidCents + result.amountCents,
        balanceCents: left,
        splitKind: splitChoice?.kind ?? currentOrder.splitKind,
        equalPaid: bill.equalPaid + (splitChoice?.kind === 'equal' ? 1 : 0),
        paidSeats: splitChoice?.kind === 'seat' ? [...bill.paidSeats, activePaySeat] : bill.paidSeats,
        paidItemIds: splitChoice?.kind === 'items' ? [...bill.paidItemIds, ...selectedPayIds] : bill.paidItemIds,
      } });
      setTipsPaid(tips);
      setPayItemIds([]);
      setNotice(`${money(result.amountCents)} paid. ${money(left)} left to pay.`);
      return;
    }
    setReceipt({
      orderLabel: currentOrder.label,
      items: liveItems,
      subtotalCents: currentOrder.subtotalCents,
      discountCents: currentOrder.discountCents,
      taxCents: currentOrder.taxCents,
      totalCents: currentOrder.totalCents,
      tipCents: tips,
      paidWith: currentOrder.paidCents > 0 ? 'split payment' : result.provider === 'stripe' ? 'Stripe test card' : `simulated ${result.tenderType}`,
      transactionId: result.id,
      createdAt: result.createdAt,
      quick: isQuick,
    });
    setReceiptPrintMessage('');
    setTerminalOpen(false);
    setNotice('Order paid. No real money moved.');
    setSelectedTableId(null);
    setQuickOrderId(null);
    setScreen('floor');
  };
  const runPayment = (outcome: 'approved' | 'declined') => {
    if (!currentOrder) return;
    paymentMutation.mutate({
      orderId: currentOrder.id,
      data: { amountCents: payNow, tipCents: tipNow, tenderType, outcome, split: splitChoice },
    }, {
      onSuccess: (result) => {
        if (result.status === 'approved') paymentApproved(result);
        else setNotice(`Simulated ${result.tenderType} payment declined.`);
      },
      onError: (error) => setNotice(errorText(error, 'Simulator request failed. Please try again.')),
    });
  };
  const pinAnnouncements = pinPurpose === 'clock-in' ? employeeAnnouncements : [];

  return (
    <div className={`app-shell kiosk-shell ${screen === 'order' ? 'order-mode' : ''}`}>
      {kioskStep === 'welcome' && <section className={`kiosk-screen welcome-screen${employeeAnnouncements.length ? ' has-announcements' : ''}`} data-testid="screen-welcome">
        <div className="welcome-orbit orbit-one" /><div className="welcome-orbit orbit-two" />
        {employeeAnnouncements.length > 0 && <>
          <EmployeeAnnouncementColumn announcements={employeeAnnouncements} placement="left" />
          <EmployeeAnnouncementColumn announcements={employeeAnnouncements} placement="right" />
        </>}
        <div className="welcome-brand"><img src={brandLogo} alt="Bell" /></div>
        <div className="welcome-copy"><div className="eyebrow">SERVICE TERMINAL&nbsp; / &nbsp;{terminal.id}{node && <>&nbsp; / &nbsp;{node.storeName}</>}</div><h1>Service,<br /><em>answered.</em></h1><p>Your shift starts here.</p></div>
        <button className="welcome-start" data-testid="button-begin-shift" onClick={() => { clearCodes(); setPinPurpose('clock-in'); setKioskStep('pin'); }}>Begin shift <ArrowLeft size={19} /></button>
        <div className="welcome-foot"><span><i /> Terminal ready</span><WelcomeClock /></div>
        <PairUnit />
      </section>}

      {kioskStep === 'pin' && <section className={`kiosk-screen pin-screen${pinAnnouncements.length ? ' has-announcements' : ''}`} data-testid="screen-pin">
        {pinPurpose !== 'unlock' && <button className="kiosk-back" data-testid="button-pin-back" onClick={() => { if (pinPurpose === 'clock-out') { cancelClockOut(); return; } setPin(''); setLoginError(''); cardWedgeBuffer.current = ''; setKioskStep(pinPurpose === 'manager-approval' ? 'role' : 'welcome'); }}><ArrowLeft size={18} /> {pinPurpose === 'clock-out' ? 'Back to floor' : pinPurpose === 'manager-approval' ? 'Back to roles' : 'Back'}</button>}
        <div className="pin-announcement-layout">
          <EmployeeAnnouncementColumn announcements={pinAnnouncements} placement="left" />
          <div className="pin-card">
          <div className="pin-brand"><img src={brandLogo} alt="Bell" /></div>
          <div className="eyebrow">{pinPurpose === 'manager-approval' || pinPurpose === 'clock-out' ? 'MANAGER APPROVAL' : pinPurpose === 'unlock' ? 'TERMINAL LOCKED' : 'STAFF SIGN IN'}</div><h1>{pinPurpose === 'clock-out' ? 'Authorize clock out.' : pinPurpose === 'manager-approval' ? 'Authorize role change.' : pinPurpose === 'unlock' ? 'Welcome back.' : 'Clock in.'}</h1>
          <p className="pin-instruction">{pinPurpose === 'clock-out' ? `Manager approval is required to clock out ${staff?.name} and end the shift.` : pinPurpose === 'manager-approval' ? `Manager approval is required to change ${activeRole} to ${pendingRole}.` : pinPurpose === 'unlock' ? `Enter your PIN to return to the floor. ${staff?.name} · ${activeRole}` : 'Enter your staff PIN or swipe your card to continue.'}</p>
          <div className="pin-dots" aria-label={`${pin.length} PIN digits entered`} data-testid="pin-progress">{Array.from({ length: Math.max(4, pin.length) }, (_, index) => <i key={index} className={index < pin.length ? 'filled' : ''} />)}</div>
          <div className="pin-keypad">{['1','2','3','4','5','6','7','8','9','clear','0','enter'].map((key) => <button key={key} className={`pin-key ${key === 'enter' ? 'pin-enter' : ''} ${key === 'clear' ? 'pin-clear' : ''}`} data-testid={`pin-key-${key}`} onClick={() => key === 'clear' ? (setPin(''), cardWedgeBuffer.current = '') : key === 'enter' ? submitCode(pin) : setPin((current) => current.length < 8 ? current + key : current)}>{key === 'clear' ? 'Clear' : key === 'enter' ? 'Enter' : key}</button>)}</div>
          <div className="swipe-hint"><Radio size={17} /><span>Keyboard wedge or card swipe ready</span></div>
          {loginError && <div className="pin-error" role="alert" data-testid="status-login-error">{loginError}</div>}
          {import.meta.env.DEV && <div className="demo-disclosure"><strong>Sample accounts</strong><span>{pinPurpose === 'manager-approval' || pinPurpose === 'clock-out' ? 'Manager 2468 or MGR-2468' : 'Jackie 1008 · Mark 1009 · Manager Morgan 2468'}</span></div>}
          </div>
          <EmployeeAnnouncementColumn announcements={pinAnnouncements} placement="right" />
        </div>
      </section>}

      {kioskStep === 'role' && staff && <section className="kiosk-screen role-screen" data-testid="screen-role">
          <div className="role-topline"><div className="brand"><img className="bell-wordmark" src={brandLogo} alt="Bell" /></div><div className="terminal-label">TERMINAL {terminal.id} · {screenName.toUpperCase()} <i /></div></div>
        <div className="role-layout">
          <div className="role-main"><div className="role-identity"><div className="staff-initials">{staff.name.slice(0, 1)}</div><div><div className="eyebrow">SIGNED IN</div><h1>Welcome back, <em>{staff.name}.</em></h1><p>{isRoleChange ? `Currently working as ${activeRole}. Choose another assigned role.` : 'Choose the role you’re working today.'}</p></div></div>
            <div className="role-picker-label">{isRoleChange ? 'CHANGE TO AN ASSIGNED ROLE' : 'TODAY’S ASSIGNED ROLES'}</div><div className="role-options">{roleOptions.map((role, index) => <button key={role.name} className={`role-option ${selectedRole === role.name ? 'selected' : ''}`} data-testid={`role-${role.name.toLowerCase().replace(/\s+/g, '-')}`} aria-pressed={selectedRole === role.name} onClick={() => isRoleChange ? setPendingRole(role.name) : setActiveRole(role.name)}><span className="role-number">0{index + 1}</span><span className="role-choice-copy"><strong>{role.name}</strong><small>{role.declaration}</small></span><span className="role-check">{selectedRole === role.name && <Check size={17} />}</span></button>)}</div>
            <button className="role-continue" data-testid={isRoleChange ? 'button-request-role-approval' : 'button-clock-in'} disabled={!selectedRole || (isRoleChange && selectedRole === activeRole)} onClick={isRoleChange ? beginManagerApproval : clockIn}>{isRoleChange ? 'Request manager approval' : `Clock in as ${activeRole || '—'}`} <ArrowLeft size={18} /></button>
            <div className="demo-inline">{isRoleChange ? 'A manager PIN or card is required to change roles.' : loginError}</div>
          </div>
          <aside className="role-side"><div className="role-side-mark"><BadgeCheck size={20} /><span>{isRoleChange ? 'MANAGER CHECK' : 'SHIFT READY'}</span></div><h2>{isRoleChange ? <>Change<br /><em>with approval.</em></> : <>One room.<br /><em>One good shift.</em></>}</h2><p>{isRoleChange ? 'A manager must approve the selected role before it becomes active.' : 'Pick the role assigned to you today. You can request a role change from the floor.'}</p>{isRoleChange ? <button className="role-exit" data-testid="button-cancel-role-change" onClick={cancelRoleChange}>Back to floor <ArrowLeft size={16} /></button> : <button className="role-exit" data-testid="button-role-exit" onClick={signOut}>Exit terminal <X size={16} /></button>}<div className="role-side-bottom">BELL POS <span>·</span> SERVICE</div></aside>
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
          <div className="service-card"><div className="service-indicator"><i className="live-dot" /> Demo service</div><div className="service-small">Sample menu. Printers are virtual and no live payment processor is connected.</div></div>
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
          <div className="floor-header-brand"><img className="bell-wordmark" src={brandLogo} alt="Bell" /><div className="floor-terminal-ident"><span>TERMINAL {terminal.id}</span><i /><span>{screenName.toUpperCase()}</span><i /><span>{staff?.name} · {activeRole}</span></div></div>
          <div className="floor-header-summary" data-testid="shift-summary" aria-label={`Simulated current shift totals for ${staff?.name ?? 'employee'}`}>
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
        {(notice || floorNotice) && <div key={`${noticeVersion}-${floorNoticeVersion}`} className="order-notice interaction-notice" role="status" data-testid="status-notice">{notice || floorNotice}</div>}

        <section className="kiosk-floor-layout">
          <div className="panel floor-panel">
            <div className="floor-map-titlebar"><strong>FLOOR PLAN &amp; QUICK ORDERS · {quickTab ? 'Quick Orders View' : activeFloor?.name}</strong></div>
            <div className="panel-body">
              <div className="floor-section-toolbar">
                <div className="section-tabs" role="group" aria-label="Floor plan sections">{sections.map((name) => <button key={name} className={`section-tab ${!quickTab && activeFloor?.name === name ? 'active' : ''}`} data-testid={`filter-section-${name.toLowerCase().replace(/\W+/g, '-')}`} onClick={() => setSection(name)}>{name}</button>)}<button className={`section-tab quick-tab ${quickTab ? 'active' : ''}`} data-testid="filter-quick-orders" onClick={() => { cancelTableSelection(); setSection(QUICK_TAB); }}>{quickHeld > 0 && <HeldAlert count={quickHeld} />}{quickReady > 0 && <ReadyAlert count={quickReady} />} Quick Orders View{quickOrders.length > 0 && ` · ${quickOrders.length}`}</button></div>
                {!quickTab && <div className="legend floor-section-legend" aria-label="Table status legend"><span><i /> Available</span>{(data?.servers ?? []).map((server) => <span key={server.color} data-testid="legend-server"><i style={{ background: serverColor(server.color) }} /> {server.name}</span>)}<span><i className="reserved-dot" /> Reserved</span></div>}
              </div>
              {readyOrders.length > 0 && <div className="ready-bar" role="status" data-testid="ready-bar">
                <strong>Food ready</strong>
                {readyOrders.map((order) => <button type="button" key={order.orderId} data-testid="button-picked-up" disabled={pickUpMutation.isPending} onClick={() => pickUp(order.orderId)}>
                  <Cloche />{order.label}{!order.tableId && ` #${order.orderId.slice(-4).toUpperCase()}`} · {order.count}<span>Picked up</span>
                </button>)}
              </div>}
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
              {quickTab ? <div className="quick-list" data-testid="quick-order-list">
                {quickOrders.length === 0 ? <div className="order-empty">{waiting ? 'Loading orders…' : 'No open quick orders.'}</div> : <table>
                  <thead><tr><th>Order</th><th>Guest</th><th>Type</th><th>People</th><th>Items</th><th>Open</th><th>Status</th><th className="quick-due">Due</th></tr></thead>
                  <tbody>{quickOrders.map((order) => <tr key={order.id} data-testid={`quick-order-${order.id}`} onClick={() => openQuickOrder(order.id)}>
                    <td><button type="button" aria-label={`Open order ${order.id.slice(-4)}`}>#{order.id.slice(-4).toUpperCase()}</button></td>
                    <td>{order.guestName ?? '—'}</td>
                    <td>{order.mode === 'takeaway' ? `Takeaway${order.source ? ` · ${order.source === 'web' ? 'Web' : 'Phone'}` : ''}` : 'Quick service'}</td>
                    <td>{order.guestCount}</td>
                    <td>{order.itemCount}</td>
                    <td>{since(order.openedAt)}</td>
                    <td>{readyFor((entry) => entry.orderId === order.id) > 0 ? <span className="quick-held"><ReadyAlert count={readyFor((entry) => entry.orderId === order.id)} /> Ready</span> : order.heldCount > 0 ? <span className="quick-held"><HeldAlert count={order.heldCount} /> On hold</span> : order.paidCents > 0 ? 'Part paid' : order.status === 'sent' ? 'Sent' : 'Not sent'}</td>
                    <td className="quick-due">{money(order.balanceCents)}</td>
                  </tr>)}</tbody>
                </table>}
              </div> : waiting ? <div className="floor-plan" aria-label="Loading floor plan"><div className="skeleton" /></div> : !activeFloor || (visibleTables.length === 0 && activeFloor.elements.length === 0) ? <div className="order-empty">No tables on this floor yet.</div> : <FloorStage testId="floor-plan" label={`${activeFloor.name} visual floor plan`}>
                {activeFloor.elements.map((element) => <div key={element.id} className="floor-element" style={elementStyle(element)} aria-hidden="true"><ElementArt element={element} /></div>)}
                {visibleTables.map((table) => {
                  const groupNumber = tableGroupNumbers.get(table.id);
                  const isGroupSelected = selectedGroupTableIdSet.has(table.id);
                  const readyCount = readyFor((order) => order.tableId === table.id);
                  // One fact per tile; an empty table always shows its name.
                  const displayLabel = floorTableView === 'name' || table.status !== 'occupied'
                    ? table.label
                    : floorTableView === 'amount'
                      ? table.locked ? '—' : money(table.totalCents)
                      : floorTableView === 'server'
                        ? ownerOf(table) ?? 'N/A'
                        : since(table.openSince);
                  return <button
                    key={table.id}
                    className={`floor-table ${table.shape} ${table.status} view-${floorTableView} ${tableSelectionMode === 'detach' && !groupNumber ? 'unselectable' : ''} ${table.id === selectedTableId ? 'selected' : ''} ${isGroupSelected ? 'multi-selected' : ''} ${groupNumber ? 'grouped' : ''} ${table.ownerColor !== null ? 'server-colored' : ''}`}
                    style={{ ...tableStyle(table), ...(table.ownerColor !== null ? { '--server': serverColor(table.ownerColor) } : {}) } as CSSProperties}
                    data-testid={`table-${table.id}`}
                    aria-label={`${table.label}, ${table.status}${displayLabel === table.label ? '' : `, ${displayLabel}`}${table.ownerName ? `, server ${table.ownerName}` : ''}${table.locked ? ', locked' : ''}${table.heldCount ? `, ${table.heldCount} on hold` : ''}${readyCount ? `, ${readyCount} ready for pick up` : ''}${groupNumber ? `, attached group ${groupNumber}` : ''}`}
                    aria-pressed={tableSelectionMode ? isGroupSelected : undefined}
                    title={tableSelectionMode ? `Select ${table.label} for ${tableSelectionMode === 'attach' ? 'attachment' : 'detachment'}` : groupNumber ? `Attached group ${groupNumber}` : undefined}
                    onClick={() => handleFloorTableClick(table)}
                  >
                    <span className="floor-face"><span className="floor-table-label">{table.locked && <LockKeyhole size={11} aria-hidden="true" />} {displayLabel}</span></span>
                    {isGroupSelected && <span className="floor-table-check" aria-hidden="true"><Check size={15} strokeWidth={3.5} /></span>}
                    {groupNumber && <span className="floor-table-group-badge">G{groupNumber}</span>}
                  </button>;
                })}
                {visibleTables.map((table) => {
                  const readyCount = readyFor((order) => order.tableId === table.id);
                  if (table.heldCount <= 0 && readyCount <= 0) return null;
                  return <span key={`alerts-${table.id}`} className="floor-alerts" style={tableAlertStyle(table)}>
                    {table.heldCount > 0 && <HeldAlert count={table.heldCount} />}
                    {readyCount > 0 && <ReadyAlert count={readyCount} />}
                  </span>;
                })}
              </FloorStage>}
            </div>
          </div>

          <aside className="floor-action-rail" aria-label="Floor quick actions">
            <button className="floor-quick-action primary" data-testid="button-quick-order" onClick={() => setQuickDialog(true)}><ShoppingBag size={19} /><span>Quick<br />order</span></button>
            <button className="floor-quick-action table-view-action" data-testid="button-cycle-table-view" aria-label={`Table view: ${tableViewModeLabels[floorTableView]}. Cycle display mode.`} title="Cycle table names, amounts, servers, and time seated" onClick={cycleFloorTableView}><Eye size={19} /><span>Table view<br /><small>{tableViewModeLabels[floorTableView]}</small></span></button>
            <button className={`floor-quick-action selection-action ${tableSelectionMode === 'attach' ? 'active' : ''}`} data-testid="button-attach-tables" aria-pressed={tableSelectionMode === 'attach'} onClick={() => toggleTableSelectionMode('attach')}><Link2 size={19} /><span>{tableSelectionMode === 'attach' ? <>Cancel<br />attach</> : <>Attach<br />tables</>}</span></button>
            <button className={`floor-quick-action selection-action ${tableSelectionMode === 'detach' ? 'active' : ''}`} data-testid="button-detach-tables" aria-pressed={tableSelectionMode === 'detach'} onClick={() => toggleTableSelectionMode('detach')}><Unlink size={19} /><span>{tableSelectionMode === 'detach' ? <>Cancel<br />detach</> : <>Detach<br />tables</>}</span></button>
            <button className="floor-quick-action" data-testid="button-gift-card-lookup" onClick={() => { setNotice(''); setFloorNotice('Gift card lookup is not connected yet.'); }}><Gift size={19} /><span>Gift card<br />lookup</span></button>
            <button className="floor-quick-action" data-testid="button-loyalty-lookup" onClick={() => { setNotice(''); setFloorNotice('Loyalty lookup is not connected yet.'); }}><Heart size={19} /><span>Loyalty<br />lookup</span></button>
            <button className="floor-quick-action" data-testid="button-table-transfer" onClick={openTransfer}><ArrowRightLeft size={19} /><span>Table<br />transfer</span></button>
            <button className="floor-quick-action" data-testid="button-change-role" onClick={beginRoleChange}><Users size={19} /><span>Change<br />role</span></button>
            {staff?.isManager && <button className="floor-quick-action" data-testid="button-floor-design" onClick={() => { cancelTableSelection(); setScreen('design'); }}><PencilRuler size={19} /><span>Floor<br />design</span></button>}
            {staff?.isManager && canUsePermission('manager_tools') && <button className="floor-quick-action" data-testid="button-manage" onClick={() => setManagerOpen(true)}><BadgeCheck size={19} /><span>Manage<br />store</span></button>}
            <button className="floor-quick-action" data-testid="button-clock-out" onClick={beginClockOut}><LogOut size={19} /><span>Clock<br />out</span></button>
            <button className="floor-quick-action danger" data-testid="button-lock-exit-rail" onClick={lockTerminal}><LockKeyhole size={19} /><span>Lock /<br />exit</span></button>
          </aside>

        </section>

        </>}

        {screen === 'design' && staff?.isManager && <div className="design-page"><FloorDesigner startFloor={activeFloor?.name} onBack={() => setScreen('floor')} /></div>}

        {screen === 'menu' && staff?.isManager && <div className="design-page"><MenuManagement onBack={() => setScreen('floor')} /></div>}
        {screen === 'guests' && staff?.isManager && <div className="design-page"><GuestManager onBack={() => setScreen('floor')} /></div>}

        {screen === 'order' && currentOrder && <section className="order-screen" data-testid="order-entry-screen">
          <header className="order-screen-head">
            <div className="order-context">
              <div className="order-context-kicker"><img src={brandLogo} alt="Bell" /><span>{currentOrder.mode === 'table' ? 'TABLE SERVICE' : 'COUNTER SERVICE'}</span></div>
              <div className="order-context-title"><h1>{currentOrder.label || 'Quick order'}</h1><span className="order-elapsed"><Clock3 size={15} /> {since(currentOrder.openedAt)}</span></div>
              <div className="order-context-meta">
                <span>{currentOrder.guestCount} {isQuick ? (currentOrder.guestCount === 1 ? 'person' : 'people') : currentOrder.guestCount === 1 ? 'guest' : 'guests'}</span>
                <span className="context-divider" />
                <span>{currentOrder.mode === 'table' ? selectedTable?.section ?? 'Dining room' : currentOrder.mode === 'takeaway' ? 'Takeaway' : 'Quick service'}</span>
                <span className={`order-state ${currentOrder.status}`}>{currentOrder.status === 'paid' ? 'Paid' : partPaid ? 'Part paid' : currentOrder.status === 'sent' ? 'Sent' : 'In progress'}</span>
              </div>
            </div>
            <div className="order-header-tools">
              <button className="back-floor-button" data-testid="button-back-to-floor" onClick={() => setScreen('floor')}>Floor</button>
              <button className="theme-toggle order-theme" onClick={() => setIsDark((value) => !value)} aria-label={`Switch to ${isDark ? 'light' : 'dark'} theme`} data-testid="toggle-theme-order">{isDark ? <Sun size={18} /> : <Moon size={18} />}</button>
            </div>
          </header>

          {notice && <div key={noticeVersion} className="order-notice" role="status" data-testid="status-notice">{notice}</div>}

          <div className="order-workspace">
            <aside className="ticket-sheet" data-testid="order-ticket">
              <div className="ticket-titlebar">
                <div><div className="ticket-overline">ACTIVE TICKET</div><h2>{currentOrder.label}</h2></div>
                <span className="ticket-count">{liveItems.reduce((sum, item) => sum + item.quantity, 0)} {liveItems.length === 1 ? 'item' : 'items'}</span>
              </div>
              <div className="seat-assignment">
                <div className="ticket-section-label">{isQuick ? 'Assign to party number' : 'Assign to seat or table'}</div>
                <div className="seat-strip" aria-label={`Assign order items by ${isQuick ? 'party' : 'seat'}`}>{(isQuick ? seats : [0, ...seats]).map((seat) => <button key={seat} className={`seat-button ${activeSeat === seat ? 'active' : ''}`} data-testid={`seat-${seat}`} aria-pressed={activeSeat === seat} title={seat === 0 ? 'Shared by the whole table' : undefined} onClick={() => setActiveSeat(seat)}>{seatName(seat, isQuick)}</button>)}</div>
              </div>
              <div className="ticket-items" data-testid="order-items">
                {orderItems.length === 0 ? <div className="ticket-empty"><ShoppingBag size={23} /><strong>Your ticket is ready</strong><span>Tap a menu item to add it to {seatName(activeSeat, isQuick)}.</span></div> :
                  [0, ...seats].map((seat) => {
                    const seatItems = orderItems.filter((item) => item.seatNumber === seat);
                    if (!seatItems.length) return null;
                    return <section className="ticket-seat-group" key={seat} data-testid={`ticket-seat-${seat}`}>
                      <div className="ticket-seat-heading"><span className="seat-marker" />{seat === 0 && !isQuick ? 'Table · shared' : seatName(seat, isQuick)}<span>{seatItems.reduce((sum, item) => sum + (item.status === 'voided' ? 0 : item.quantity), 0)}</span></div>
                      <TicketLines items={seatItems} locked={partPaid} paidIds={paidIds} onOpen={(item) => setOpenLineId(item.id)} onDuplicate={duplicateItem} onHold={holdItem} />
                    </section>;
                  })}
              </div>
              <div className="ticket-total-area">
                <div className="ticket-total-row"><span>Subtotal</span><strong>{money(subtotal)}</strong></div>
                {currentOrder.discountCents > 0 && <div className="ticket-total-row"><span>Discount · {currentOrder.discountReason}</span><strong>−{money(currentOrder.discountCents)}</strong></div>}
                <div className="ticket-total-row"><span>Tax</span><strong>{money(currentOrder.taxCents)}</strong></div>
                {partPaid && <div className="ticket-total-row"><span>Paid</span><strong>−{money(currentOrder.paidCents)}</strong></div>}
                <div className="ticket-total-row amount-due"><span>Due</span><strong data-testid="value-order-total">{money(balance)}</strong></div>
              </div>
              <div className="ticket-actions">
                {heldCount > 0 && <div className="held-note" data-testid="held-note">{heldCount} on hold. Release or remove before checkout.</div>}
                <button className="button kitchen-action" data-testid="button-send-kitchen" onClick={sendOrder} disabled={!hasNewItems || busy}><ChefHat size={18} /> {sendMutation.isPending ? 'Sending…' : 'Send'}</button>
                <button className="button discount-action" data-testid="button-discount" onClick={() => setApproval({ kind: 'discount' })} disabled={liveItems.length === 0 || partPaid}><Percent size={18} /> Discount</button>
                {!hasNewItems && !heldCount && grandTotal === 0
                  ? <button className="button primary checkout-action" data-testid="button-release" onClick={releaseOrder} disabled={releaseMutation.isPending}>{currentOrder.tableId ? 'Release table' : 'Close order'}</button>
                  : <button className="button primary checkout-action" data-testid="button-checkout" onClick={openCheckout} disabled={!canUsePermission('checkout') || hasNewItems || heldCount > 0 || balance <= 0} title={!canUsePermission('checkout') ? 'This role does not allow checkout.' : undefined}><CreditCard size={18} /> Checkout</button>}
              </div>
            </aside>

            <section className="menu-station" aria-label="Menu">
              <div className="menu-station-head">
                <div><div className="eyebrow">SERVICE MENU</div><h2>Choose items</h2><p>{menuItems.length} available in this view · Tap to add to {seatName(activeSeat, isQuick)}</p></div>
                <label className="menu-search-wrap"><Search size={18} /><input className="menu-search" type="search" placeholder="Search dishes, drinks…" aria-label="Search menu" data-testid="input-menu-search" value={menuSearch} onChange={(event) => setMenuSearch(event.target.value)} /></label>
              </div>
              {menus.length > 1 && <div className="category-scroll menu-categories" aria-label="Menus">{menus.map((menu) => <button key={menu.id} className={`category-chip ${activeMenu?.id === menu.id ? 'active' : ''}`} data-testid={`filter-menu-${menu.name.toLowerCase().replace(/\W+/g, '-')}`} aria-pressed={activeMenu?.id === menu.id} onClick={() => { setMenuChoice(menu.id); setCategory(''); }}>{menu.name}</button>)}</div>}
              <div className="category-scroll menu-categories" aria-label="Menu categories">
                <button className={`category-chip ${!chosenCategory ? 'active' : ''}`} data-testid="filter-category-all-items" aria-pressed={!chosenCategory} onClick={() => setCategory('')}>All items</button>
                {menuCategories.map((entry) => <button key={entry.id} className={`category-chip ${chosenCategory?.id === entry.id ? 'active' : ''}`} data-testid={`filter-category-${entry.name.toLowerCase().replace(/\W+/g, '-')}`} aria-pressed={chosenCategory?.id === entry.id} onClick={() => setCategory(entry.id)}>{entry.name}</button>)}
              </div>
              {waiting ? <div className="menu-grid-loading" aria-label="Loading menu">{Array.from({ length: 12 }, (_, index) => <div className="menu-skeleton" key={index} />)}</div> :
                loadError ? <div className="menu-error" role="alert">Menu couldn't load. <button className="button small" data-testid="button-retry-menu" onClick={() => void bootstrap.refetch()}>Retry</button></div> :
                <div className="menu-grid" data-testid="menu-list">{menuItems.map((item, index) => {
                  const image = menuImageSrc(item.imageUrl);
                  return <button key={item.id} className={`menu-tile ${image ? 'has-image' : ''}`} disabled={!item.available || busy || currentOrder.status === 'paid'} data-testid={`menu-item-${item.id}`} onClick={() => addMenuItem(item)}>
                   {image && <span className="menu-tile-image-frame"><img className="menu-tile-image" src={image} alt="" loading="lazy" /></span>}
                  <span className="menu-tile-index">{String(index + 1).padStart(2, '0')}</span><span className="menu-tile-category">{item.category}</span><span className="menu-tile-name">{item.name}</span><span className="menu-tile-description">{item.description}</span><span className="menu-tile-bottom"><span>{item.station}</span><strong>{money(item.priceCents)}</strong></span>
                </button>;
                })}{menuItems.length === 0 && <div className="menu-empty">No items match this view.<br />Try a different category or search.</div>}</div>}
            </section>
          </div>
        </section>}

        {screen === 'order' && !currentOrder && <section className="order-loading-state" data-testid="order-loading">{tableOrderQuery.isError || quickOrderQuery.isError ? <><strong>Could not load this ticket.</strong><button className="button" data-testid="button-retry-order" onClick={() => void (quickOrderId ? quickOrderQuery : tableOrderQuery).refetch()}>Retry</button></> : <><div className="skeleton" /><span>Opening your ticket…</span></>}<button className="button" data-testid="button-back-loading-order" onClick={() => setScreen('floor')}>Back to floor</button></section>}
      </main>
      </>}

      {clockOutBlocked && <div className="shade" role="presentation"><section className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="clock-out-blocked-title" data-testid="dialog-clock-out-blocked">
        <div className="dialog-head"><div><h2 id="clock-out-blocked-title">Can’t clock out yet</h2><div className="dialog-copy">Close or transfer your open tables first: <strong>{transferableTables.map((table) => table.label).join(', ')}</strong>.</div></div></div>
        <div className="dialog-actions"><button className="button" data-testid="button-clock-out-back" onClick={() => setClockOutBlocked(false)}>Back to floor</button><button className="button primary" data-testid="button-clock-out-transfer" autoFocus onClick={() => { setClockOutBlocked(false); openTransfer(); }}>Transfer tables</button></div>
      </section></div>}

      {approval && currentOrder && <ApprovalDialog approval={approval} order={currentOrder} onClose={() => setApproval(null)} onDone={(message) => { setApproval(null); setNotice(message); refreshOrder(); }} />}
      {managerOpen && staff?.isManager && canUsePermission('manager_tools') && <ManagerScreen tables={tables}
        onClose={() => { setManagerOpen(false); refreshOrder(); }}
        onDayClosed={(report) => { signOut(); setStatement(report); }}
        terminal={terminal}
        paired={Boolean(node)}
        onOpenPage={(page) => { setManagerOpen(false); setScreen(page); }}
        onTerminalChange={(next) => {
          localStorage.setItem('bell-terminal-id', next.id);
          localStorage.setItem('bell-terminal-name', next.name);
          setTerminal(next);
        }}
        onRoleSaved={(role: RoleRecord) => setStaff((current) => current ? {
          ...current,
          roles: [...(current.roles ?? []).filter((existing) => existing.name !== role.name), {
            name: role.name,
            declaration: role.declaration,
            permissions: role.permissions,
          }],
        } : current)}
      />}

      {(kioskStep === 'welcome' || kioskStep === 'pin') && !statement && <Screensaver terminal={`Terminal ${terminal.id} · ${terminal.name}`} />}

      {statement && <div className="shade" role="presentation"><section className="dialog manager-dialog" role="dialog" aria-modal="true" aria-labelledby="statement-title" data-testid="dialog-statement">
        <div className="dialog-head"><div><h2 id="statement-title">{statement.data.staffName ? `${statement.data.staffName}’s shift statement` : `${statement.name} · day closed`}</h2><div className="dialog-copy">{statement.data.notes.slice(0, statement.data.staffName ? 1 : 2).join(' ')}</div></div></div>
        <ReportSummaryView data={statement.data} />
        <div className="dialog-actions"><button className="button" data-testid="button-statement-done" onClick={() => setStatement(null)}>Done</button><button className="button primary" data-testid="button-statement-pdf" onClick={() => downloadReport(statement.name, statement.data)}>Download PDF</button></div>
      </section></div>}

      {takeTable && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setTakeTableId(null); }}><form className="dialog" role="dialog" aria-modal="true" aria-labelledby="take-title" data-testid="dialog-take-over" onSubmit={(event) => { event.preventDefault(); confirmTakeOver(); }}>
        <div className="dialog-head"><div><h2 id="take-title">{takeTable.label} is {takeTable.ownerName}’s table</h2><div className="dialog-copy">To take it over, {takeTable.ownerName} or a manager enters their PIN or card.</div></div><button type="button" className="close-button" data-testid="button-close-take-over" onClick={() => setTakeTableId(null)} aria-label="Close"><X size={15} /></button></div>
        <input className="transfer-input" type="password" autoFocus autoComplete="off" minLength={4} required aria-label="PIN or card" data-testid="input-take-code" value={takeCode} onChange={(event) => { setTakeCode(event.target.value); setTakeError(''); }} />
        {takeError && <div className="pin-error" role="alert">{takeError}</div>}
        <div className="dialog-actions"><button type="button" className="button" onClick={() => setTakeTableId(null)}>Cancel</button><button className="button primary" data-testid="button-take-over" disabled={takeOverMutation.isPending}>Take over table</button></div>
      </form></div>}

      {transferOpen && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setTransferOpen(false); }}><form className="dialog transfer-dialog" role="dialog" aria-modal="true" aria-labelledby="transfer-title" onSubmit={(event) => { event.preventDefault(); confirmTransfer(); }} onKeyDown={(event) => { if (event.key === 'Escape') setTransferOpen(false); }}>
        <div className="dialog-head"><div><h2 id="transfer-title">Table transfer</h2><div className="dialog-copy">New server: enter your PIN or swipe your card to take over {transferableTables.map((table) => table.label).join(', ')}.</div></div><button type="button" className="close-button" data-testid="button-close-transfer" onClick={() => setTransferOpen(false)} aria-label="Close"><X size={15} /></button></div>
        <input className="transfer-input" type="password" autoFocus autoComplete="off" aria-label="New server PIN or card" data-testid="input-transfer-code" value={transferCode} onChange={(event) => { setTransferCode(event.target.value); setTransferError(''); }} />
        <div className="pin-keypad">{['1','2','3','4','5','6','7','8','9','clear','0','enter'].map((key) => <button key={key} type={key === 'enter' ? 'submit' : 'button'} className={`pin-key ${key === 'enter' ? 'pin-enter' : ''} ${key === 'clear' ? 'pin-clear' : ''}`} data-testid={`transfer-key-${key}`} onClick={key === 'enter' ? undefined : () => { setTransferError(''); setTransferCode((current) => key === 'clear' ? '' : current.length < 8 ? current + key : current); }}>{key === 'clear' ? 'Clear' : key === 'enter' ? 'Enter' : key}</button>)}</div>
        {transferError && <div className="pin-error" role="alert">{transferError}</div>}
        {import.meta.env.DEV && <div className="dialog-copy">Sample: Mark, PIN 1009 or card CARD-1009.</div>}
      </form></div>}

      {openDialog && selectedTable && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpenDialog(false); }}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="seat-modal-title"><div className="dialog-head"><div><h2 id="seat-modal-title">Seat {selectedTable.label}</h2><div className="dialog-copy">How many guests are joining this table?</div></div><button className="close-button" data-testid="button-close-seat-dialog" onClick={() => setOpenDialog(false)} aria-label="Close"><X size={15} /></button></div><div className="guest-stepper"><button className="step-button" data-testid="button-guests-decrement" onClick={() => setGuestCount((count) => Math.max(1, count - 1))} aria-label="Remove a guest"><Minus size={14} /></button><div><div className="guest-number" data-testid="value-guest-count">{guestCount}</div><div className="eyebrow" style={{ textAlign: 'center' }}>Guests</div></div><button className="step-button" data-testid="button-guests-increment" onClick={() => setGuestCount((count) => Math.min(selectedTable.seats, count + 1))} aria-label="Add a guest"><Plus size={14} /></button></div><div className="dialog-copy">This table seats up to {selectedTable.seats}. Seats will be ready for individual ordering.</div><div className="dialog-actions"><button className="button" data-testid="button-cancel-open-table" onClick={() => setOpenDialog(false)}>Not now</button><button className="button primary" data-testid="button-confirm-open-table" onClick={openTable} disabled={openTableMutation.isPending}>{openTableMutation.isPending ? 'Opening…' : 'Seat guests'} <Check size={14} /></button></div></section></div>}

      {quickDialog && <QuickOrderDialog busy={createQuickMutation.isPending} modes={data?.quickOrderModes ?? []} defaultMode={defaultQuickOrderMode} onClose={() => setQuickDialog(false)} onStart={startQuickOrder}
        onWeb={() => { setQuickDialog(false); cancelTableSelection(); setSection(QUICK_TAB); setFloorNotice('Web orders appear here. Guests order from the online page.'); }} />}

      {openLine && <LineDialog key={openLine.id} item={openLine} menuItem={data?.menuItems.find((item) => item.id === openLine.menuItemId)} seatLabel={seatName(openLine.seatNumber, isQuick)} locked={partPaid} paid={paidIds.has(openLine.id)}
        onClose={() => setOpenLineId(null)}
        onSaved={() => { setOpenLineId(null); setNotice(`${openLine.name} updated.`); refreshOrder(); }}
        onDuplicate={() => { setOpenLineId(null); duplicateItem(openLine); }}
        onRemove={() => { setOpenLineId(null); removeItem(openLine); }}
        onHold={(held) => holdItem(openLine, held)} onVoid={() => { setOpenLineId(null); setApproval({ kind: 'void', item: openLine }); }} />}

      {terminalOpen && currentOrder && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !cardPending) setTerminalOpen(false); }}>
        <section className="dialog wide" role="dialog" aria-modal="true" aria-labelledby="terminal-title">
          <div className="dialog-head">
            <div><div className="eyebrow" style={{ marginBottom: 6 }}>Bell virtual terminal</div><h2 id="terminal-title">Review & close out</h2><div className="dialog-copy">{currentOrder.label} · {orderItems.length} line items</div></div>
            <button className="close-button" data-testid="button-close-terminal" disabled={cardPending} onClick={() => setTerminalOpen(false)} aria-label="Close terminal"><X size={15} /></button>
          </div>
          <div className="terminal-amount"><span>{split === 'full' ? 'Balance due' : 'Paying now'}</span><strong data-testid="value-terminal-total">{money(payNow)}</strong></div>
          <div className="total-row"><span>Total incl. {money(currentOrder.taxCents)} tax</span><strong>{money(grandTotal)}</strong></div>
          {partPaid && <div className="total-row"><span>Left to pay</span><strong data-testid="value-balance">{money(balance)}</strong></div>}
          <label className="field-label">Split bill</label>
          <div className="tip-choices">
            {([['full', partPaid ? 'Pay the rest' : 'Full'], ['equal', `Equally · ${guests}`], ['seat', isQuick ? 'By party' : 'By seat'], ['items', 'By items']] as const)
              .filter(([value]) => value === 'full' || value === 'items' || guests > 1)
              .map(([value, label]) => <button key={value} className={`tip-choice ${split === value ? 'active' : ''}`} data-testid={`split-${value}`} disabled={cardPending || (value !== 'full' && currentOrder.splitKind !== null && currentOrder.splitKind !== value)} onClick={() => setSplit(value)}>{label}</button>)}
          </div>
          {split === 'equal' && <div className="dialog-copy">{guests} {isQuick ? 'people' : 'guests'} · {guests - bill.equalPaid} {guests - bill.equalPaid === 1 ? 'check' : 'checks'} left to pay.</div>}
          {split === 'seat' && <div className="tip-choices">{unpaidSeats.map((seat) => <button key={seat} className={`tip-choice ${activePaySeat === seat ? 'active' : ''}`} data-testid={`pay-seat-${seat}`} disabled={cardPending} onClick={() => setPaySeat(seat)}>{seatName(seat, isQuick)}</button>)}</div>}
          {split === 'items' && <>
            <div className="dialog-copy">Pick the items for this check.</div>
            <div className="pay-items">{liveItems.map((item) => { const paid = bill.paidItemIds.includes(item.id); const on = selectedPayIds.includes(item.id); return <button type="button" key={item.id} className={`modifier-option multiple ${on ? 'selected' : ''}`} data-testid={`pay-item-${item.id}`} aria-pressed={on} disabled={paid || cardPending} onClick={() => setPayItemIds(on ? selectedPayIds.filter((id) => id !== item.id) : [...selectedPayIds, item.id])}>
              <span className="option-indicator">{(on || paid) && <Check size={13} />}</span>
              <span className="option-name">{item.quantity} × {item.name} <small>{seatName(item.seatNumber, isQuick)}{paid && ' · Paid'}</small></span>
              <span className="option-price">{money((item.unitPriceCents + item.modifierPriceCents) * item.quantity)}</span>
            </button>; })}</div>
          </>}
          <label className="field-label">Add a tip</label>
          <div className="tip-choices">{[0, ...(data?.tipChoices ?? [])].map((tip) => <button className={`tip-choice ${tipPct === tip ? 'active' : ''}`} key={tip} data-testid={`tip-${tip}`} disabled={cardPending} onClick={() => setTipPct(tip)}>{tip}%</button>)}</div>
          <label className="field-label">Tender type</label>
          <div className="tender-choice-group" role="group" aria-label="Choose simulated cash or card">
            <button type="button" className={`tender-choice ${tenderType === 'cash' ? 'active' : ''}`} aria-pressed={tenderType === 'cash'} data-testid="tender-cash" onClick={() => setTenderType('cash')} disabled={!canUsePermission('cash_drawer') || paymentMutation.isPending || cardPending} title={!canUsePermission('cash_drawer') ? 'This role does not have cash drawer access.' : undefined}><Banknote size={16} /> Cash</button>
            <button type="button" className={`tender-choice ${tenderType === 'card' ? 'active' : ''}`} aria-pressed={tenderType === 'card'} data-testid="tender-card" onClick={() => setTenderType('card')} disabled={paymentMutation.isPending}><CreditCard size={16} /> Card</button>
          </div>
          {payNow <= 0 ? <div className="simulator-note">Pick at least one item for this check.</div>
            : stripeTerminal && tenderType === 'card'
            ? <CardTerminal key={`${currentOrder.id}-${currentOrder.paidCents}-${JSON.stringify(splitChoice)}`} split={splitChoice} orderId={currentOrder.id} totalCents={payNow} tipCents={tipNow} onPendingChange={setCardPending} onApproved={paymentApproved} />
            : <><div className="simulator-note"><strong>Simulator only — no cash is collected and no card is charged.</strong><br />This tender type is for shift totals only. Bell is not connected to a payment processor.{tenderType === 'card' && terminalStatus && !stripeTerminal && <><br />Test PIN pad unavailable: {terminalStatus.message}</>}</div>
          <div className="dialog-actions">
            <button className="button" data-testid="button-simulate-decline" onClick={() => runPayment('declined')} disabled={paymentMutation.isPending}>{paymentMutation.isPending ? 'Running…' : 'Simulate decline'}</button>
            <button className="button primary" data-testid="button-simulate-approve" onClick={() => runPayment('approved')} disabled={paymentMutation.isPending}>{paymentMutation.isPending ? 'Running…' : 'Simulate approval'} <Check size={14} /></button>
          </div></>}
          {notice && <div className="status-message" role="status" data-testid="status-payment">{notice}</div>}
        </section>
      </div>}

      {receipt && <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setReceipt(null); }}>
        <section className="dialog receipt-dialog" role="dialog" aria-modal="true" aria-labelledby="receipt-title">
          <div className="dialog-head">
            <div><div className="eyebrow" style={{ marginBottom: 6 }}>Virtual printer · simulation</div><h2 id="receipt-title">Receipt preview</h2><div className="dialog-copy">{receipt.orderLabel} · {new Date(receipt.createdAt).toLocaleString()}</div></div>
            <button className="close-button" data-testid="button-close-receipt" onClick={() => setReceipt(null)} aria-label="Close receipt"><X size={15} /></button>
          </div>
          <div className="receipt-paper" data-testid="receipt-preview">
            <div className="receipt-brand">bell</div><div className="receipt-tagline">Service, answered.</div><div className="receipt-rule" />
            <div className="receipt-lines">{receipt.items.map((item) => <div className="receipt-item" key={item.id}><div className="receipt-line"><span>{item.seatNumber ? `${receipt.quick ? 'P' : 'S'}${item.seatNumber}` : receipt.quick ? 'Shared' : 'Table'} · {item.quantity} × {item.name}</span><strong>{money((item.unitPriceCents + item.modifierPriceCents) * item.quantity)}</strong></div>{item.modifierSelections.map((modifier) => <div className="receipt-modifier" key={modifier.optionId}>{modifier.optionName}{modifier.priceCents > 0 ? ` · +${money(modifier.priceCents * item.quantity)}` : ' · included'}</div>)}</div>)}</div>
            <div className="receipt-rule" /><div className="receipt-line"><span>Subtotal</span><strong>{money(receipt.subtotalCents)}</strong></div>
            {receipt.discountCents > 0 && <div className="receipt-line"><span>Discount</span><strong>−{money(receipt.discountCents)}</strong></div>}
            <div className="receipt-line"><span>Tax</span><strong>{money(receipt.taxCents)}</strong></div>
            {receipt.tipCents > 0 && <div className="receipt-line"><span>Tip</span><strong>{money(receipt.tipCents)}</strong></div>}
            <div className="receipt-line receipt-total"><span>Paid · {receipt.paidWith}</span><strong>{money(receipt.totalCents + receipt.tipCents)}</strong></div>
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
        <Route path="/kitchen" component={Kitchen} />
        <Route path="/office" component={Office} />
        <Route path="/order" component={OrderPage} />
        <Route path="/account" component={AccountPage} />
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
          <BrandTheme />
          <Router />
        </WouterRouter>
        <Toaster />
        <NodeHeartbeat />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
