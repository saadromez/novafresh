import React, { useState, useEffect } from 'react';
import { 
  Package, TrendingUp, TrendingDown, DollarSign, AlertTriangle, 
  BarChart2, Users, Activity, Wallet, Monitor, Building2, 
  CheckCircle2, Clock, Shield, ArrowUpRight, ShoppingBag, Trash2, Plus, X, Printer,
  RefreshCw, Download, RotateCcw, Sparkles, Lock, Eye, EyeOff, KeyRound, AlertCircle
} from 'lucide-react';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip as RechartsTooltip, Legend, BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts';
import { startOfDay, endOfDay, startOfWeek, startOfMonth } from 'date-fns';
import ExpiryPrintModal, { type ExpiryAlertItem } from './ExpiryPrintModal';
import { isBranchAllowed, isProductBranchAllowed } from '../utils/branchAccess';

const formatQty = (n: number | string | undefined | null) => {
  const num = Number(n || 0);
  if (Number.isInteger(num)) return num.toString();
  return parseFloat(num.toFixed(3)).toString();
};

export default function DashboardView({ currentUser }: { currentUser: any }) {
  const [data, setData] = useState<any>(null);
  const [dateRange, setDateRange] = useState('today');
  const [isLoading, setIsLoading] = useState(true);
  const [showAddTerminalModal, setShowAddTerminalModal] = useState(false);
  const [showExpiryPrintModal, setShowExpiryPrintModal] = useState(false);
  const [newTerminal, setNewTerminal] = useState({ id: '', branch_id: 'BR-MAIN', name: '' });
  const [branchesList, setBranchesList] = useState<any[]>([]);

  // POS Software Update System States
  const [updateStatus, setUpdateStatus] = useState<'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'>('idle');
  const [updateVersion, setUpdateVersion] = useState<string>('');
  const [updatePercent, setUpdatePercent] = useState<number>(0);
  const [updateError, setUpdateError] = useState<string>('');
  const [currentAppVersion, setCurrentAppVersion] = useState<string>('0.2.6');
  const [showAdminAuthModal, setShowAdminAuthModal] = useState<boolean>(false);
  const [adminPasswordInput, setAdminPasswordInput] = useState<string>('');
  const [adminAuthError, setAdminAuthError] = useState<string>('');
  const [isAuthorizingUpdate, setIsAuthorizingUpdate] = useState<boolean>(false);
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [isManualSyncing, setIsManualSyncing] = useState<boolean>(false);
  const [heldBillData, setHeldBillData] = useState<{ activeHeldBills: any[]; overdueHeldBills: any[]; logs: any[] }>({
    activeHeldBills: [],
    overdueHeldBills: [],
    logs: []
  });
  const [showHeldBillLogModal, setShowHeldBillLogModal] = useState<boolean>(false);
  const [heldLogTab, setHeldLogTab] = useState<'active' | 'logs'>('active');

  const loadHeldBillLogs = async () => {
    try {
      // @ts-ignore
      const res = await window.db?.invoke?.('get-held-bill-logs');
      if (res) {
        setHeldBillData({
          activeHeldBills: res.activeHeldBills || [],
          overdueHeldBills: res.overdueHeldBills || [],
          logs: res.logs || []
        });
      }
    } catch (_) {}
  };

  const handleForceSyncCatalog = async () => {
    setIsManualSyncing(true);
    try {
      // @ts-ignore
      if (window.db?.triggerSync) {
        // @ts-ignore
        await window.db.triggerSync(true);
      } else {
        // @ts-ignore
        await window.db.invoke('trigger-sync', true);
      }
      await loadDashboardData(false);
    } catch (err: any) {
      alert('Cloud refresh error: ' + (err.message || String(err)));
    } finally {
      setIsManualSyncing(false);
    }
  };

  useEffect(() => {
    loadDashboardData(false);
    loadHeldBillLogs();
    const interval = setInterval(() => {
      loadDashboardData(true);
      loadHeldBillLogs();
    }, 30000);
    return () => clearInterval(interval);
  }, [dateRange, currentUser]);

  useEffect(() => {
    // 1. Fetch current version
    // @ts-ignore
    if (window.db?.getAppVersion) {
      // @ts-ignore
      window.db.getAppVersion().then((v: string) => {
        if (v) setCurrentAppVersion(v);
      }).catch(() => {});
    }

    // 2. Setup auto-updater listeners
    const onUpdateAvailable = (_: any, info: any) => {
      setUpdateStatus('available');
      setUpdateVersion(info?.version || '');
    };
    const onUpdateProgress = (_: any, info: any) => {
      setUpdateStatus('downloading');
      setUpdatePercent(Math.round(info?.percent || 0));
    };
    const onUpdateDownloaded = (_: any, info: any) => {
      setUpdateStatus('ready');
      setUpdateVersion(info?.version || '');
    };
    const onUpdateNone = () => {
      setUpdateStatus('none');
    };
    const onUpdateError = (_: any, info: any) => {
      setUpdateStatus('error');
      setUpdateError(info?.message || 'Update check failed.');
    };

    // @ts-ignore
    if (window.ipcRenderer?.on) {
      // @ts-ignore
      window.ipcRenderer.on('update-available', onUpdateAvailable);
      // @ts-ignore
      window.ipcRenderer.on('update-download-progress', onUpdateProgress);
      // @ts-ignore
      window.ipcRenderer.on('update-downloaded', onUpdateDownloaded);
      // @ts-ignore
      window.ipcRenderer.on('update-not-available', onUpdateNone);
      // @ts-ignore
      window.ipcRenderer.on('update-error', onUpdateError);
    }

    return () => {
      // @ts-ignore
      if (window.ipcRenderer?.off) {
        // @ts-ignore
        window.ipcRenderer.off('update-available', onUpdateAvailable);
        // @ts-ignore
        window.ipcRenderer.off('update-download-progress', onUpdateProgress);
        // @ts-ignore
        window.ipcRenderer.off('update-downloaded', onUpdateDownloaded);
        // @ts-ignore
        window.ipcRenderer.off('update-not-available', onUpdateNone);
        // @ts-ignore
        window.ipcRenderer.off('update-error', onUpdateError);
      }
    };
  }, []);

  const handleCheckForUpdates = async () => {
    setUpdateStatus('checking');
    setUpdateVersion('');
    setUpdateError('');
    try {
      // @ts-ignore
      await window.db?.checkForUpdates?.();
      setTimeout(() => {
        setUpdateStatus(prev => prev === 'checking' ? 'none' : prev);
      }, 12000);
    } catch (err: any) {
      setUpdateStatus('error');
      setUpdateError(err?.message || 'Unable to check for updates.');
    }
  };

  const handleTriggerInstall = () => {
    const isUserAdmin = currentUser?.role?.toLowerCase() === 'admin' || (currentUser?.username || '').toLowerCase() === 'admin';
    if (isUserAdmin) {
      // Direct install for admin
      // @ts-ignore
      window.db?.installUpdateNow?.();
    } else {
      // Ask Cashier for Admin PIN / Password
      setAdminPasswordInput('');
      setAdminAuthError('');
      setShowAdminAuthModal(true);
    }
  };

  const handleAuthorizeAndInstall = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!adminPasswordInput.trim()) {
      setAdminAuthError('Admin Password or PIN is required.');
      return;
    }

    setIsAuthorizingUpdate(true);
    setAdminAuthError('');
    try {
      // @ts-ignore
      const res = await window.db?.verifyAdminAuth?.({ pin: adminPasswordInput });
      if (res?.success) {
        setShowAdminAuthModal(false);
        // @ts-ignore
        await window.db?.installUpdateNow?.();
      } else {
        setAdminAuthError(res?.error || 'Invalid Admin Password or PIN. Authorization failed.');
      }
    } catch (err: any) {
      setAdminAuthError('Verification error: ' + (err.message || String(err)));
    } finally {
      setIsAuthorizingUpdate(false);
    }
  };

  const loadDashboardData = async (isSilent = false) => {
    if (!isSilent) setIsLoading(true);
    const now = new Date();
    const formatLocalYMD = (d: Date) => {
      const yr = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, '0');
      const da = String(d.getDate()).padStart(2, '0');
      return `${yr}-${mo}-${da}`;
    };

    let startStr = formatLocalYMD(now);
    let endStr = formatLocalYMD(now);

    if (dateRange === 'today') {
      startStr = formatLocalYMD(now);
      endStr = formatLocalYMD(now);
    } else if (dateRange === 'week') {
      startStr = formatLocalYMD(startOfWeek(now));
      endStr = formatLocalYMD(now);
    } else if (dateRange === 'month') {
      startStr = formatLocalYMD(startOfMonth(now));
      endStr = formatLocalYMD(now);
    }

    try {
      // Fetch analytical data in parallel
      const [invRes, rawAllProducts, rawProductsAdv, rawAllUsers, rawBranches, rawTerminals, rawSessions, syncStatus, rawBackofficeOverview] = await Promise.all([
        // @ts-ignore
        window.ipcRenderer.invoke('get-analytics-by-date', { 
          startDate: `${startStr} 00:00:00`, 
          endDate: `${endStr} 23:59:59` 
        }),
        // @ts-ignore
        window.ipcRenderer.invoke('get-products').catch(() => []),
        // @ts-ignore
        window.ipcRenderer.invoke('get-products-advanced').catch(() => []),
        // @ts-ignore
        window.ipcRenderer.invoke('get-users').catch(() => []),
        // @ts-ignore
        window.db?.getBranches ? window.db.getBranches().catch(() => []) : Promise.resolve([]),
        // @ts-ignore
        window.db?.getTerminals ? window.db.getTerminals().catch(() => []) : Promise.resolve([]),
        // @ts-ignore
        window.db?.getAllSessions ? window.db.getAllSessions().catch(() => []) : Promise.resolve([]),
        // @ts-ignore
        window.db?.getSyncStatus ? window.db.getSyncStatus().catch(() => ({ isOnline: false })) : Promise.resolve({ isOnline: false }),
        // @ts-ignore
        window.db?.getBackofficeOverview ? window.db.getBackofficeOverview().catch(() => null) : Promise.resolve(null)
      ]);

      const curBranchId = syncStatus?.config?.current_branch_id || 'BR-MAIN';
      const branches = (rawBranches || []).filter((b: any) => isBranchAllowed(currentUser, b.id, curBranchId));
      const terminals = (rawTerminals || []).filter((t: any) => isBranchAllowed(currentUser, t.branch_id, curBranchId));
      const sessions = (rawSessions || []).filter((s: any) => isBranchAllowed(currentUser, s.branch_id, curBranchId));
      const allUsers = (rawAllUsers || []).filter((u: any) => isProductBranchAllowed(currentUser, u.branch_id, curBranchId));
      const allProducts = (rawAllProducts || []).filter((p: any) => isProductBranchAllowed(currentUser, p.branch_id, curBranchId));
      const productsAdv = (rawProductsAdv || []).filter((p: any) => isProductBranchAllowed(currentUser, p.branch_id, curBranchId));
      const backofficeOverview = rawBackofficeOverview ? {
        ...rawBackofficeOverview,
        branches: (rawBackofficeOverview.branches || []).filter((b: any) => isBranchAllowed(currentUser, b.id, curBranchId)),
        terminals: (rawBackofficeOverview.terminals || []).filter((t: any) => isBranchAllowed(currentUser, t.branch_id, curBranchId)),
        shifts: (rawBackofficeOverview.shifts || []).filter((s: any) => isBranchAllowed(currentUser, s.branch_id, curBranchId)),
        todaySales: (rawBackofficeOverview.todaySales || []).filter((ts: any) => isBranchAllowed(currentUser, ts.branch_id, curBranchId)),
      } : null;

      // Calculate 3-month (90 days) Expiry Alerts
      const todayDate = new Date();
      todayDate.setHours(0, 0, 0, 0);
      const cutoff90Days = new Date(todayDate.getTime() + 90 * 24 * 60 * 60 * 1000);
      cutoff90Days.setHours(23, 59, 59, 999);

      const expiryAlertList: ExpiryAlertItem[] = [];
      const productSource = (productsAdv && productsAdv.length > 0) ? productsAdv : (allProducts || []);

      for (const p of productSource) {
        const activeBatches = (p.batches || []).filter((b: any) => Number(b.stock || b.quantity || 0) > 0);
        // 1. Check main product expiry_date (skip if already tracked by active batches or out of stock)
        if (p.expiry_date && activeBatches.length === 0 && Number(p.stock || 0) > 0) {
          const exp = new Date(p.expiry_date);
          if (!isNaN(exp.getTime()) && exp <= cutoff90Days) {
            exp.setHours(0, 0, 0, 0);
            const days = Math.ceil((exp.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
            expiryAlertList.push({
              id: `p-${p.id}`,
              productId: p.id,
              name: p.name,
              code: p.barcode || p.plu || p.item_code || '-',
              type: 'Product',
              detail: 'Main Product Stock',
              stock: Number(p.stock) || 0,
              unit: p.unit || 'pc',
              expiryDate: p.expiry_date,
              daysLeft: days
            });
          }
        }

        // 2. Check variants expiry_date
        for (const v of (p.variants || [])) {
          if (v.expiry_date && Number(v.stock || 0) > 0) {
            const exp = new Date(v.expiry_date);
            if (!isNaN(exp.getTime()) && exp <= cutoff90Days) {
              exp.setHours(0, 0, 0, 0);
              const days = Math.ceil((exp.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
              expiryAlertList.push({
                id: `v-${v.id}`,
                productId: p.id,
                name: p.name,
                code: v.barcode || v.sku || p.barcode || '-',
                type: 'Variant',
                detail: [v.size, v.color].filter(Boolean).join(' / ') || v.sku || `Variant #${v.id}`,
                stock: Number(v.stock) || 0,
                unit: p.unit || 'pc',
                expiryDate: v.expiry_date,
                daysLeft: days
              });
            }
          }
        }

        // 3. Check active batches expiry_date (skip zero-stock batches)
        for (const b of activeBatches) {
          if (b.expiry_date && String(b.expiry_date).trim()) {
            const exp = new Date(b.expiry_date);
            if (!isNaN(exp.getTime()) && exp <= cutoff90Days) {
              exp.setHours(0, 0, 0, 0);
              const days = Math.ceil((exp.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
              expiryAlertList.push({
                id: `b-${b.id}`,
                productId: p.id,
                name: p.name,
                code: p.barcode || p.plu || p.item_code || '-',
                type: 'Batch',
                detail: `Batch: ${b.batch_no}`,
                stock: Number(b.stock || b.quantity) || 0,
                unit: p.unit || 'pc',
                expiryDate: b.expiry_date,
                daysLeft: days
              });
            }
          }
        }
      }

      expiryAlertList.sort((a, b) => a.daysLeft - b.daysLeft);

      const invoices = ((invRes && invRes.invoices) || []).filter((inv: any) => isBranchAllowed(currentUser, inv.branch_id, curBranchId));
      const totalSales = invoices.reduce((a: number, b: any) => a + (Number(b.total) || 0), 0);
      
      let itemsSold = 0;
      let costOfGoodsSold = 0;
      const soldProductMap: Record<string, { id: any; name: string; qty: number }> = {};
      const soldProductIds = new Set<number>();
      const paymentBreakdown = { Cash: 0, Card: 0, Bank: 0, Credit: 0, Split: 0 };
      
      invoices.forEach((inv: any) => {
        // Payment Breakdown
        if (inv.split_payment) {
          paymentBreakdown.Split += Number(inv.total) || 0;
        } else {
          const method = inv.payment_method || 'Cash';
          // @ts-ignore
          paymentBreakdown[method] = (paymentBreakdown[method] || 0) + (Number(inv.total) || 0);
        }

        let items = [];
        try { 
          items = typeof inv.items === 'string' ? JSON.parse(inv.items) : (inv.items || []); 
        } catch (e) {
          items = [];
        }
        
        items.forEach((item: any) => {
          const qty = Number(item.quantity || item.qty || 1);
          itemsSold += qty;
          
          // Calculate COGS
          const prod = (allProducts || []).find((p: any) => p.id === item.id);
          if (prod) {
            costOfGoodsSold += (Number(prod.cost_price) || 0) * qty;
            soldProductIds.add(Number(prod.id));
          } else if (item.id && Number(item.id) > 0) {
            soldProductIds.add(Number(item.id));
          }

          // Use item name from invoice or catalog (fallback to 'Custom Item')
          const displayName = (item.name || prod?.name || item.title || '').trim() || 'Custom Item';
          const key = (item.id && Number(item.id) > 0)
            ? `prod_${item.id}`
            : `custom_${displayName.toLowerCase()}`;

          if (!soldProductMap[key]) {
            soldProductMap[key] = {
              id: item.id || key,
              name: displayName,
              qty: 0
            };
          }
          soldProductMap[key].qty += qty;
        });
      });

      const grossProfit = totalSales - costOfGoodsSold;
      const inventoryValue = (allProducts || []).reduce((acc: number, p: any) => acc + ((Number(p.stock) || 0) * (Number(p.cost_price) || 0)), 0);
      const retailValue = (allProducts || []).reduce((acc: number, p: any) => acc + ((Number(p.stock) || 0) * (Number(p.price) || 0)), 0);
      const remainingItems = (allProducts || []).reduce((acc: number, p: any) => acc + (Number(p.stock) || 0), 0);
      const lowStock = (allProducts || []).filter((p: any) => (Number(p.stock) || 0) <= (p.low_stock_alert !== undefined && p.low_stock_alert !== null ? Number(p.low_stock_alert) : 2));
      
      const productSales = Object.values(soldProductMap);
      productSales.sort((a, b) => b.qty - a.qty);
      const fastMoving = productSales.slice(0, 5);
      const nonMoving = (allProducts || []).filter((p: any) => !soldProductIds.has(Number(p.id)) && (Number(p.stock) || 0) > 0).slice(0, 5);

      const isAdmin = currentUser?.role?.toLowerCase() === 'admin';
      const isManager = currentUser?.role?.toLowerCase() === 'manager';
      const userPerms: string[] = Array.isArray(currentUser?.permissions) ? currentUser.permissions : [];
      const canSeeFinancialSecrets = isAdmin || isManager || userPerms.includes('Reports');

      // Merge shifts from backoffice overview and local sessions
      const allShifts: any[] = [
        ...(backofficeOverview?.shifts || []),
        ...(Array.isArray(sessions) ? sessions : [])
      ];

      // Aggregate all known users from staff accounts, active/past shifts, and billed invoices
      const userMap = new Map<string, any>();
      (allUsers || []).forEach((u: any) => {
        if (u?.username) userMap.set(u.username.toLowerCase(), { ...u });
      });

      // Include cashiers from backoffice shifts
      (allShifts || []).forEach((s: any) => {
        const name = (s.cashier_name || s.username || '').trim();
        if (name && !userMap.has(name.toLowerCase())) {
          userMap.set(name.toLowerCase(), {
            id: `emp_${name}`,
            username: name,
            role: 'Cashier',
            branch_id: s.branch_id || 'BR-MAIN',
            allowed_terminals: s.terminal_id || 'ALL'
          });
        }
      });

      // Include cashiers from invoices
      (invoices || []).forEach((inv: any) => {
        const name = (inv.cashier || '').trim();
        if (name && !userMap.has(name.toLowerCase())) {
          userMap.set(name.toLowerCase(), {
            id: `emp_${name}`,
            username: name,
            role: 'Cashier',
            branch_id: inv.branch_id || 'BR-MAIN',
            allowed_terminals: inv.terminal_id || 'ALL'
          });
        }
      });

      const combinedUsers = Array.from(userMap.values());
      // Sort: Admin first, then active cashiers by sales
      combinedUsers.sort((a, b) => {
        if (a.role === 'Admin' && b.role !== 'Admin') return -1;
        if (b.role === 'Admin' && a.role !== 'Admin') return 1;
        return a.username.localeCompare(b.username);
      });

      // Cashier and non-management user data isolation
      const visibleUsers = canSeeFinancialSecrets
        ? combinedUsers
        : combinedUsers.filter((u: any) => u.username?.toLowerCase() === (currentUser?.username || '').toLowerCase());

      // If user cannot see financial secrets, only calculate user's own invoices
      const visibleInvoices = canSeeFinancialSecrets
        ? invoices
        : invoices.filter((inv: any) => (inv.cashier || '').toLowerCase() === (currentUser?.username || '').toLowerCase());

      const userTotalSales = visibleInvoices.reduce((a: number, b: any) => a + (Number(b.total) || 0), 0);
      let userItemsSold = 0;
      visibleInvoices.forEach((inv: any) => {
        let itms = [];
        try { itms = typeof inv.items === 'string' ? JSON.parse(inv.items) : (inv.items || []); } catch(e) {}
        itms.forEach((i: any) => { userItemsSold += Number(i.quantity || i.qty || 1); });
      });

      // Real Cashier / User Performance Aggregation
      const userPerformance = visibleUsers.map((u: any) => {
        // Match cashier invoices by username
        const uInvs = invoices.filter((inv: any) => {
          if (!inv.cashier) return u.role === 'Admin' && combinedUsers.length === 1;
          return inv.cashier.toLowerCase() === u.username.toLowerCase();
        });

        const uSales = uInvs.reduce((sum: number, inv: any) => sum + (Number(inv.total) || 0), 0);
        const uBillsCount = uInvs.length;
        
        let uItems = 0;
        uInvs.forEach((inv: any) => {
          let itms = [];
          try { itms = typeof inv.items === 'string' ? JSON.parse(inv.items) : (inv.items || []); } catch(e) {}
          itms.forEach((i: any) => { uItems += Number(i.quantity || i.qty || 1); });
        });

        const avgTicket = uBillsCount > 0 ? uSales / uBillsCount : 0;
        const sharePct = totalSales > 0 ? (uSales / totalSales) * 100 : 0;

        return {
          id: u.id,
          username: u.username,
          role: u.role,
          branch_id: u.branch_id || 'ALL',
          allowed_terminals: u.allowed_terminals || 'ALL',
          sales: uSales,
          billsCount: uBillsCount,
          itemsSold: uItems,
          avgTicket,
          sharePct: Math.round(sharePct)
        };
      });

      // Real Terminal Performance Aggregation - Use backoffice live terminals if available
      const rawTerminalList = (backofficeOverview?.terminals && backofficeOverview.terminals.length > 0)
        ? backofficeOverview.terminals
        : (terminals && terminals.length > 0)
          ? terminals
          : [{ id: 'TERM-01', name: 'Touch Terminal 01', branch_id: 'BR-MAIN', status: 'online' }];

      const terminalPerformance = rawTerminalList.map((term: any) => {
        const tInvs = invoices.filter((inv: any) => {
          const tId = (inv.terminal_id || '').toLowerCase();
          const targetId = (term.id || '').toLowerCase();
          if (!tId) return targetId === 'term-01';
          return tId === targetId || (tId.replace(/\D/g, '') && tId.replace(/\D/g, '') === targetId.replace(/\D/g, ''));
        });

        const computedSales = tInvs.reduce((sum: number, inv: any) => sum + (Number(inv.total) || 0), 0);
        const computedBills = tInvs.length;

        const tSales = (dateRange === 'today' && term.today_revenue != null && computedBills === 0 && term.today_orders > 0)
          ? Number(term.today_revenue)
          : computedSales;
        const tBillsCount = (dateRange === 'today' && term.today_orders != null && computedBills === 0 && term.today_orders > 0)
          ? Number(term.today_orders)
          : computedBills;

        const avgBill = tBillsCount > 0 ? tSales / tBillsCount : 0;
        const sharePct = totalSales > 0 ? (tSales / totalSales) * 100 : 0;

        // Check active session for this terminal (checks both local sessions & remote shifts)
        const activeSession = allShifts.find((s: any) => {
          if (!s) return false;
          const sTerm = (s.terminal_id || '').toLowerCase();
          const tId = (term.id || '').toLowerCase();
          const matchId = sTerm === tId || (sTerm.replace(/\D/g, '') && sTerm.replace(/\D/g, '') === tId.replace(/\D/g, ''));
          const isOpen = (s.status || '').toLowerCase() === 'open' && !s.closed_at;
          return matchId && isOpen;
        });

        return {
          id: term.id,
          name: term.name,
          branch_id: term.branch_id,
          status: term.status || 'offline',
          is_current: term.is_current,
          last_active: term.last_active || term.last_active_at,
          hasOpenShift: !!activeSession,
          currentCashier: activeSession?.username || term.current_user || 'Idle',
          sales: tSales,
          billsCount: tBillsCount,
          avgBill,
          sharePct: Math.round(sharePct)
        };
      });

      setData({
        totalSales: canSeeFinancialSecrets ? totalSales : userTotalSales,
        grossProfit: canSeeFinancialSecrets ? grossProfit : 0,
        costOfGoodsSold: canSeeFinancialSecrets ? costOfGoodsSold : 0,
        itemsSold: canSeeFinancialSecrets ? itemsSold : userItemsSold,
        billsCount: canSeeFinancialSecrets ? invoices.length : visibleInvoices.length,
        inventoryValue: canSeeFinancialSecrets ? inventoryValue : 0,
        retailValue: canSeeFinancialSecrets ? retailValue : 0,
        remainingItems,
        lowStock: canSeeFinancialSecrets ? lowStock : [],
        fastMoving,
        nonMoving,
        productsCount: (allProducts || []).length,
        userPerformance,
        terminalPerformance: canSeeFinancialSecrets ? terminalPerformance : [],
        branchesCount: (branches && branches.length > 0) ? branches.length : 1,
        terminalsCount: rawTerminalList.length,
        usersCount: visibleUsers.length,
        syncStatus,
        isAdmin,
        isManager,
        canSeeFinancialSecrets,
        paymentBreakdown,
        expiryAlerts: expiryAlertList
      });
      setBranchesList(branches || []);
    } catch (err) {
      console.error('Failed to load dashboard data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleOpenAddTerminal = () => {
    const count = data?.terminalPerformance?.length || 1;
    const nextNum = count + 1;
    const idPad = nextNum < 10 ? `0${nextNum}` : `${nextNum}`;
    setNewTerminal({
      id: `TERM-${idPad}`,
      name: `Touch Terminal ${idPad}`,
      branch_id: branchesList?.[0]?.id || 'BR-MAIN'
    });
    setShowAddTerminalModal(true);
  };

  const handleCreateTerminal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTerminal.name.trim()) return alert('Please enter terminal name');
    if (!newTerminal.branch_id) return alert('Please select a branch');

    try {
      // @ts-ignore
      if (window.db?.createTerminal) {
        // @ts-ignore
        await window.db.createTerminal(newTerminal);
        setShowAddTerminalModal(false);
        await loadDashboardData();
      }
    } catch (err: any) {
      alert('Failed to register terminal: ' + err.message);
    }
  };

  const handleDeleteTerminal = async (termId: string, termName: string) => {
    try {
      // @ts-ignore
      if (window.db?.getTerminalConfig) {
        // @ts-ignore
        const cfg = await window.db.getTerminalConfig();
        if (cfg && cfg.current_terminal_id === termId) {
          alert(`Cannot delete terminal "${termName}" (${termId}) because it is actively used by THIS PC. Switch this machine to another terminal first.`);
          return;
        }
      }

      if (!confirm(`Are you sure you want to permanently delete POS terminal "${termName}" (${termId})?`)) return;

      // @ts-ignore
      if (window.db?.deleteTerminal) {
        // @ts-ignore
        await window.db.deleteTerminal(termId);
        await loadDashboardData();
      }
    } catch (err: any) {
      alert('Failed to delete terminal: ' + err.message);
    }
  };

  if (isLoading || !data) {
    return (
      <div className="h-full flex flex-col items-center justify-center font-bold text-gray-500 gap-3">
        <div className="w-10 h-10 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
        <p className="text-sm font-black text-brand-dark animate-pulse">Loading Live Terminal & Store Metrics...</p>
      </div>
    );
  }

  const COLORS = ['#008B44', '#10B981', '#34D399', '#F97316', '#3B82F6', '#8B5CF6'];

  const salesPieData = (data?.fastMoving && data.fastMoving.length > 0)
    ? data.fastMoving.map((item: any) => ({ name: item.name, value: item.qty }))
    : [{ name: 'No Sales Yet', value: 1, isDummy: true }];

  const activeUserPerf = (data?.userPerformance || []).filter((u: any) => Number(u?.sales || 0) > 0);
  const userPieData = activeUserPerf.length > 0
    ? activeUserPerf.map((u: any) => ({ name: u.username || 'User', value: Number(u.sales) }))
    : [{ name: 'No Sales Recorded', value: 1, isDummy: true }];

  return (
    <div className="bg-[#F8FAF9] min-h-full flex flex-col p-6 overflow-y-auto space-y-6">
      
      {/* Header & Date Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0 bg-white p-5 rounded-3xl border border-gray-100 shadow-sm">
        <div>
          <h2 className="text-2xl font-black text-brand-dark tracking-tight flex items-center gap-2">
            <span className="p-2 rounded-xl bg-emerald-100 text-emerald-800">
              {data.isAdmin ? <Shield size={20} /> : <Users size={20} />}
            </span>
            {data.isAdmin ? 'Executive Admin Dashboard' : 'Cashier Shift Performance'}
          </h2>
          <p className="text-xs font-semibold text-gray-500 mt-1">
            Real-time terminal telemetry, cashier performance, and inventory health.
          </p>
        </div>

        <div className="flex items-center gap-2 bg-gray-100 p-1.5 rounded-2xl border border-gray-200 self-start sm:self-auto">
          <button 
            onClick={() => setDateRange('today')} 
            className={`px-4 py-2 text-xs font-black rounded-xl transition-all ${
              dateRange === 'today' ? 'bg-white text-emerald-800 shadow-sm' : 'text-gray-500 hover:text-gray-800'
            }`}
          >
            Today
          </button>
          <button 
            onClick={() => setDateRange('week')} 
            className={`px-4 py-2 text-xs font-black rounded-xl transition-all ${
              dateRange === 'week' ? 'bg-white text-emerald-800 shadow-sm' : 'text-gray-500 hover:text-gray-800'
            }`}
          >
            This Week
          </button>
          <button 
            onClick={() => setDateRange('month')} 
            className={`px-4 py-2 text-xs font-black rounded-xl transition-all ${
              dateRange === 'month' ? 'bg-white text-emerald-800 shadow-sm' : 'text-gray-500 hover:text-gray-800'
            }`}
          >
            This Month
          </button>
        </div>
      </div>

      {/* ── SYSTEM UPDATE CONTROL WIDGET (VISIBLE TO CASHIER & ADMIN) ── */}
      <div className="bg-white p-4 sm:p-5 rounded-3xl border border-gray-100 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white flex items-center justify-center shrink-0 shadow-md shadow-emerald-500/20">
            <Sparkles size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-black text-slate-800 uppercase tracking-wider">Nova FreshMart System Updates</h3>
              <span className="text-[11px] font-bold font-mono bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full">
                v{currentAppVersion}
              </span>
            </div>
            <p className="text-xs text-gray-500 mt-0.5">
              {updateStatus === 'checking' && 'Checking for latest POS updates from server...'}
              {updateStatus === 'none' && 'System is running the latest verified release.'}
              {updateStatus === 'available' && `Update v${updateVersion} discovered. Downloading in background...`}
              {updateStatus === 'downloading' && `Downloading update v${updateVersion} (${updatePercent}%)...`}
              {updateStatus === 'ready' && `Update v${updateVersion} downloaded & ready! ${!data.isAdmin ? '(Requires Admin Password to apply)' : ''}`}
              {updateStatus === 'error' && (updateError || 'Unable to reach update server. Check internet connection.')}
              {updateStatus === 'idle' && 'Check for new features, speed improvements, and automatic bug fixes.'}
            </p>
          </div>
        </div>

        {/* Action Controls & Progress */}
        <div className="flex items-center gap-3 flex-wrap">
          {updateStatus === 'downloading' && (
            <div className="flex flex-col gap-1 min-w-[200px]">
              <div className="flex justify-between text-[11px] font-bold text-emerald-700">
                <span>Downloading update...</span>
                <span>{updatePercent}%</span>
              </div>
              <div className="w-full bg-emerald-100 rounded-full h-2 overflow-hidden">
                <div 
                  className="bg-emerald-600 h-2 rounded-full transition-all duration-300"
                  style={{ width: `${updatePercent}%` }}
                />
              </div>
            </div>
          )}

          {updateStatus === 'ready' ? (
            <button
              onClick={handleTriggerInstall}
              className="flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black text-xs uppercase tracking-wider rounded-2xl transition-all shadow-lg shadow-emerald-600/30 active:scale-95 cursor-pointer animate-pulse"
            >
              <RotateCcw size={15} />
              <span>Apply & Restart POS {data.isAdmin ? '' : '(Admin Auth)'}</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                onClick={handleForceSyncCatalog}
                disabled={isManualSyncing}
                title="Force refresh entire catalog, GRNs, and stock from cloud database"
                className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 disabled:opacity-60 font-bold text-xs rounded-2xl transition-all cursor-pointer border border-slate-200"
              >
                <RefreshCw size={13} className={isManualSyncing ? 'animate-spin text-emerald-600' : ''} />
                <span>{isManualSyncing ? 'Syncing...' : 'Force Cloud Sync'}</span>
              </button>
              <button
                onClick={handleCheckForUpdates}
                disabled={updateStatus === 'checking' || updateStatus === 'downloading'}
                className="flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 disabled:opacity-60 font-bold text-xs rounded-2xl transition-all cursor-pointer border border-slate-200"
              >
                <RefreshCw size={13} className={updateStatus === 'checking' ? 'animate-spin text-emerald-600' : ''} />
                <span>{updateStatus === 'checking' ? 'Checking Updates...' : 'Check for Updates'}</span>
              </button>
            </div>
          )}

          {updateStatus === 'none' && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl">
              <CheckCircle2 size={14} /> Up to Date
            </span>
          )}
        </div>
      </div>

      {/* HARDWARE, TERMINALS & NETWORK OVERVIEW STRIP (FOR ADMINS & MANAGERS) */}
      {data.canSeeFinancialSecrets && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {/* Terminals Count Card */}
          <div className="bg-white p-4 rounded-3xl border border-gray-100 shadow-sm flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <Monitor size={24} />
            </div>
            <div>
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-wider">POS Terminals</p>
              <h4 className="text-2xl font-black text-brand-dark">{data.terminalsCount} Machines</h4>
              <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full inline-block mt-0.5">
                🟢 Live Telemetry Ready
              </span>
            </div>
          </div>

          {/* Branches / Devices Card */}
          <div className="bg-white p-4 rounded-3xl border border-gray-100 shadow-sm flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
              <Building2 size={24} />
            </div>
            <div>
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-wider">Branches & Stores</p>
              <h4 className="text-2xl font-black text-brand-dark">{data.branchesCount} Location{data.branchesCount > 1 ? 's' : ''}</h4>
              <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full inline-block mt-0.5">
                Multi-Branch Architecture
              </span>
            </div>
          </div>

          {/* Registered Users & Cashiers */}
          <div className="bg-white p-4 rounded-3xl border border-gray-100 shadow-sm flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-purple-50 text-purple-700 flex items-center justify-center shrink-0">
              <Users size={24} />
            </div>
            <div>
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-wider">Registered Staff</p>
              <h4 className="text-2xl font-black text-brand-dark">{data.usersCount} Staff Accounts</h4>
              <span className="text-[10px] font-bold text-purple-600 bg-purple-50 px-2 py-0.5 rounded-full inline-block mt-0.5">
                Role & Hardware Protected
              </span>
            </div>
          </div>

          {/* Cloud & Local DB Health */}
          <div className="bg-white p-4 rounded-3xl border border-gray-100 shadow-sm flex items-center gap-3">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
              data.syncStatus?.isOnline ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'
            }`}>
              <Activity size={24} />
            </div>
            <div>
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-wider">Cloud Sync State</p>
              <h4 className="text-lg font-black text-brand-dark">
                {(data.syncStatus?.online || data.syncStatus?.isOnline) ? 'Cloud Online' : 'Local Engine'}
              </h4>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full inline-block mt-0.5 ${
                (data.syncStatus?.online || data.syncStatus?.isOnline) ? 'text-emerald-700 bg-emerald-50' : 'text-amber-700 bg-amber-50'
              }`}>
                {(data.syncStatus?.online || data.syncStatus?.isOnline) ? '🟢 Cloud Sync Active' : '🟠 Local SQLite (Offline Resilient)'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* HOLD BILL MONITOR & 24H+ OVERDUE ADMIN ALERT */}
      {heldBillData.overdueHeldBills.length > 0 ? (
        <div className="bg-rose-50 border-2 border-rose-300 rounded-3xl p-4 sm:p-5 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-2xl bg-rose-600 text-white shrink-0">
                <AlertTriangle size={20} />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-black text-rose-900">
                  {heldBillData.overdueHeldBills.length} Held Bill{heldBillData.overdueHeldBills.length > 1 ? 's' : ''} Exceeded 24 Hours!
                </h3>
                <p className="text-xs text-rose-700">
                  Please review the overdue held bills below (cashier, bill reference, amount, and elapsed time).
                </p>
              </div>
            </div>
            <button
              onClick={() => { loadHeldBillLogs(); setHeldLogTab('active'); setShowHeldBillLogModal(true); }}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shrink-0 cursor-pointer"
            >
              View Held Bills & Logs
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {heldBillData.overdueHeldBills.slice(0, 6).map((b: any) => (
              <div key={b.id} className="bg-white border border-rose-200 rounded-2xl p-3 text-xs flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-rose-900 truncate">{b.bill_reference}</span>
                  <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-black text-[10px] shrink-0">
                    {b.age_hours}h old
                  </span>
                </div>
                <div className="text-gray-700">
                  Cashier: <strong>{b.held_by}</strong> · Customer: <strong>{b.customer_name}</strong>
                </div>
                <div className="flex items-center justify-between text-gray-500">
                  <span>{b.item_count} item(s) · {b.terminal_id}</span>
                  <span className="font-black text-gray-900">Rs. {Number(b.total || 0).toLocaleString()}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="bg-white border border-gray-100 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="flex items-center gap-2.5 text-xs text-gray-600">
            <Clock size={16} className="text-emerald-600" />
            <span>
              <strong className="text-gray-800">Held Bills Monitor:</strong>{' '}
              {heldBillData.activeHeldBills.length} active held bill{heldBillData.activeHeldBills.length !== 1 ? 's' : ''} ·{' '}
              {heldBillData.logs.length} logged event{heldBillData.logs.length !== 1 ? 's' : ''} (24h+ overdue alert active)
            </span>
          </div>
          <button
            onClick={() => { loadHeldBillLogs(); setHeldLogTab('logs'); setShowHeldBillLogModal(true); }}
            className="px-3 py-1.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold cursor-pointer"
          >
            View Hold Bill Logs
          </button>
        </div>
      )}

      {/* CORE FINANCIAL METRICS (SALES, PROFIT, COGS, ALERTS) */}
      {data.canSeeFinancialSecrets ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-gradient-to-br from-[#008B44] to-[#0A5C36] p-5 rounded-3xl shadow-lg shadow-emerald-900/10 text-white flex flex-col justify-between">
            <p className="text-[11px] font-bold text-white/80 uppercase tracking-widest mb-1 flex items-center">
              <DollarSign size={13} className="mr-1"/> Gross Revenue ({dateRange})
            </p>
            <p className="text-3xl font-black mb-2">Rs. {data.totalSales.toLocaleString()}</p>
            <div className="flex items-center justify-between text-xs font-semibold text-white/90 bg-white/10 px-3 py-1.5 rounded-xl">
              <span>{data.billsCount} bills billed</span>
              <span>{formatQty(data.itemsSold)} items</span>
            </div>
          </div>
          
          <div className="bg-white border border-emerald-100 p-5 rounded-3xl shadow-sm flex flex-col justify-between">
            <p className="text-[11px] font-bold text-emerald-600 uppercase tracking-widest mb-1 flex items-center">
              <TrendingUp size={13} className="mr-1"/> Estimated Gross Margin
            </p>
            <p className="text-3xl font-black text-emerald-700 mb-2">Rs. {data.grossProfit.toLocaleString()}</p>
            <p className="text-xs font-semibold text-emerald-800 bg-emerald-50 px-3 py-1.5 rounded-xl w-fit">
              Sales minus Cost of Inventory
            </p>
          </div>

          <div className="bg-white border border-gray-100 p-5 rounded-3xl shadow-sm flex flex-col justify-between">
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1 flex items-center">
              <Activity size={13} className="mr-1"/> Cost of Goods Sold (COGS)
            </p>
            <p className="text-3xl font-black text-brand-dark mb-2">Rs. {data.costOfGoodsSold.toLocaleString()}</p>
            <p className="text-xs font-semibold text-gray-500 bg-gray-100 px-3 py-1.5 rounded-xl w-fit">
              Purchase cost of billed goods
            </p>
          </div>

          <div className="bg-white border border-gray-100 p-5 rounded-3xl shadow-sm flex flex-col justify-between">
            <p className="text-[11px] font-bold text-red-500 uppercase tracking-widest mb-1 flex items-center">
              <AlertTriangle size={13} className="mr-1"/> Low Stock Warnings
            </p>
            <p className="text-3xl font-black text-red-600 mb-2">{data.lowStock.length} SKUs</p>
            <p className="text-xs font-semibold text-red-600 bg-red-50 px-3 py-1.5 rounded-xl w-fit">
              Below re-order threshold
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-gradient-to-br from-[#008B44] to-[#0A5C36] p-5 rounded-3xl shadow-lg shadow-emerald-900/10 text-white flex flex-col justify-between">
            <p className="text-[11px] font-bold text-white/80 uppercase tracking-widest mb-1 flex items-center">
              <DollarSign size={13} className="mr-1"/> My Billed Revenue ({dateRange})
            </p>
            <p className="text-3xl font-black mb-2">Rs. {data.totalSales.toLocaleString()}</p>
            <div className="flex items-center justify-between text-xs font-semibold text-white/90 bg-white/10 px-3 py-1.5 rounded-xl">
              <span>{data.billsCount} bills completed</span>
              <span>{formatQty(data.itemsSold)} items</span>
            </div>
          </div>

          <div className="bg-white border border-emerald-100 p-5 rounded-3xl shadow-sm flex flex-col justify-between">
            <p className="text-[11px] font-bold text-emerald-600 uppercase tracking-widest mb-1 flex items-center">
              <CheckCircle2 size={13} className="mr-1"/> Invoices Billed
            </p>
            <p className="text-3xl font-black text-emerald-800 mb-2">{data.billsCount} Bills</p>
            <p className="text-xs font-semibold text-emerald-800 bg-emerald-50 px-3 py-1.5 rounded-xl w-fit">
              Successfully processed
            </p>
          </div>

          <div className="bg-white border border-gray-100 p-5 rounded-3xl shadow-sm flex flex-col justify-between">
            <p className="text-[11px] font-bold text-blue-600 uppercase tracking-widest mb-1 flex items-center">
              <ShoppingBag size={13} className="mr-1"/> Quantity Sold
            </p>
            <p className="text-3xl font-black text-blue-900 mb-2">{formatQty(data.itemsSold)} Items</p>
            <p className="text-xs font-semibold text-blue-800 bg-blue-50 px-3 py-1.5 rounded-xl w-fit">
              Supermarket merchandise
            </p>
          </div>

          <div className="bg-white border border-gray-100 p-5 rounded-3xl shadow-sm flex flex-col justify-between">
            <p className="text-[11px] font-bold text-purple-600 uppercase tracking-widest mb-1 flex items-center">
              <TrendingUp size={13} className="mr-1"/> Cashier Avg Ticket
            </p>
            <p className="text-3xl font-black text-purple-900 mb-2">
              Rs. {data.billsCount > 0 ? Math.round(data.totalSales / data.billsCount).toLocaleString() : 0}
            </p>
            <p className="text-xs font-semibold text-purple-800 bg-purple-50 px-3 py-1.5 rounded-xl w-fit">
              Average bill size
            </p>
          </div>
        </div>
      )}

      {/* INVENTORY EXPIRY WARNING & AUDIT SECTION (PRIOR 3 MONTHS / 90 DAYS ALERT) */}
      <div className={`rounded-3xl p-6 shadow-sm border transition-all ${
        (data.expiryAlerts || []).length > 0 
          ? 'bg-gradient-to-r from-amber-500/10 via-orange-500/5 to-white border-amber-300' 
          : 'bg-white border-gray-100'
      }`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-gray-100 pb-4">
          <div className="flex items-center gap-3">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
              (data.expiryAlerts || []).length > 0 
                ? 'bg-amber-100 text-amber-700 animate-pulse' 
                : 'bg-emerald-50 text-emerald-600'
            }`}>
              <AlertTriangle size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-black text-brand-dark">
                  Product Expiry Early-Warning Alert
                </h3>
                <span className="text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                  Prior 3 Months (90-Day Warning)
                </span>
              </div>
              <p className="text-xs font-medium text-gray-500 mt-0.5">
                {(data.expiryAlerts || []).length > 0 
                  ? `Identified ${data.expiryAlerts.length} item(s) expiring within 90 days or already expired.`
                  : 'All inventory items are currently fresh (> 90 days remaining to expiration).'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 self-start sm:self-auto">
            {(data.expiryAlerts || []).length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setShowExpiryPrintModal(true)}
                  className="flex items-center gap-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-black text-xs px-4 py-2.5 rounded-xl shadow-md shadow-emerald-600/20 transition-all cursor-pointer"
                  title="Print Expiry Audit Report"
                >
                  <Printer size={16} />
                  <span>Print Expiry Report</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowExpiryPrintModal(true)}
                  className="flex items-center gap-1.5 bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold text-xs px-3.5 py-2.5 rounded-xl transition-colors cursor-pointer"
                >
                  <span>View All ({data.expiryAlerts.length})</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* If alerts exist, show summary cards & quick preview table */}
        {(data.expiryAlerts || []).length > 0 ? (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-white/90 p-3.5 rounded-2xl border border-amber-200 shadow-xs">
                <p className="text-[10px] font-black uppercase text-gray-400">Total Expiring SKUs</p>
                <p className="text-2xl font-black text-slate-800">{data.expiryAlerts.length}</p>
                <p className="text-[11px] font-bold text-gray-500 mt-0.5">Prior 3-month window</p>
              </div>
              <div className="bg-red-50 p-3.5 rounded-2xl border border-red-200 shadow-xs">
                <p className="text-[10px] font-black uppercase text-red-600">Already Expired</p>
                <p className="text-2xl font-black text-red-700">
                  {data.expiryAlerts.filter((a: any) => a.daysLeft <= 0).length} SKUs
                </p>
                <p className="text-[11px] font-bold text-red-600 mt-0.5">Immediate action</p>
              </div>
              <div className="bg-orange-50 p-3.5 rounded-2xl border border-orange-200 shadow-xs">
                <p className="text-[10px] font-black uppercase text-orange-700">Urgent (&lt; 30 Days)</p>
                <p className="text-2xl font-black text-orange-800">
                  {data.expiryAlerts.filter((a: any) => a.daysLeft > 0 && a.daysLeft <= 30).length} SKUs
                </p>
                <p className="text-[11px] font-bold text-orange-700 mt-0.5">Priority clearance</p>
              </div>
              <div className="bg-amber-50 p-3.5 rounded-2xl border border-amber-200 shadow-xs">
                <p className="text-[10px] font-black uppercase text-amber-700">Total Units at Risk</p>
                <p className="text-2xl font-black text-amber-900">
                  {data.expiryAlerts.reduce((acc: number, item: any) => acc + (Number(item.stock) || 0), 0)} Units
                </p>
                <p className="text-[11px] font-bold text-amber-700 mt-0.5">Physical count</p>
              </div>
            </div>

            {/* Quick table preview (top 5 urgent items) */}
            <div className="bg-white rounded-2xl border border-amber-200 overflow-hidden shadow-xs">
              <div className="px-4 py-2.5 bg-amber-50/70 border-b border-amber-100 flex items-center justify-between text-xs font-bold text-amber-900">
                <span>Top Urgent Expiring Items</span>
                <span className="text-[11px] font-medium text-amber-700">Sorted by earliest expiry date</span>
              </div>
              <div className="divide-y divide-gray-100">
                {data.expiryAlerts.slice(0, 5).map((item: any) => (
                  <div key={item.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-amber-50/30 transition-colors">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 text-xs font-black ${
                        item.daysLeft <= 0 ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'
                      }`}>
                        <Package size={15} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-black text-slate-800 truncate">{item.name}</p>
                        <p className="text-[11px] text-gray-500 font-mono">
                          {item.code ? `Code: ${item.code}` : ''} {item.detail !== 'Main Product Stock' ? `• ${item.detail}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-4 shrink-0 justify-between sm:justify-end">
                      <div className="text-right">
                        <span className="text-xs font-black text-slate-900">{item.stock} {item.unit}</span>
                        <p className="text-[10px] text-gray-400">Available Qty</p>
                      </div>
                      <div className="text-right">
                        <span className="text-xs font-bold text-slate-700">{item.expiryDate}</span>
                        <p className="text-[10px] text-gray-400">Exp. Date</p>
                      </div>
                      <div>
                        {item.daysLeft <= 0 ? (
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-black bg-red-100 text-red-700 border border-red-200">
                            Expired {Math.abs(item.daysLeft)}d ago
                          </span>
                        ) : item.daysLeft <= 30 ? (
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-black bg-orange-100 text-orange-800 border border-orange-200">
                            {item.daysLeft}d left
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                            {item.daysLeft}d left
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex items-center gap-2 text-xs font-semibold text-emerald-700 bg-emerald-50 px-4 py-3 rounded-2xl border border-emerald-100">
            <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            <span>Inventory Quality Verified: No items found within the 90-day (3-month) expiration threshold. All stock is safe and in date.</span>
          </div>
        )}
      </div>

      {/* ADMIN-ONLY: LIVE TERMINAL PERFORMANCE BREAKDOWN */}
      {data.isAdmin && (
        <div className="bg-white rounded-3xl p-6 shadow-sm border border-emerald-100 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 pb-4">
            <div>
              <h3 className="text-lg font-black text-brand-dark flex items-center gap-2">
                <Monitor className="text-brand-primary" size={20} />
                POS Terminal Hardware Performance & Status
              </h3>
              <p className="text-xs font-medium text-gray-400 mt-0.5">
                Live billing volume, active cashier, and average transaction value per terminal.
              </p>
            </div>
            <div className="flex items-center gap-2 self-start sm:self-auto">
              {(() => {
                const onlineCount = data.terminalPerformance.filter((t: any) => t.status === 'online').length;
                const totalCount = data.terminalPerformance.length;
                return (
                  <span className={`text-xs font-bold px-3 py-1.5 rounded-full flex items-center gap-1.5 border ${
                    onlineCount > 0 ? 'text-emerald-800 bg-emerald-50 border-emerald-200' : 'text-slate-600 bg-slate-100 border-slate-200'
                  }`}>
                    <span className={`w-2 h-2 rounded-full ${onlineCount > 0 ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`}></span>
                    {onlineCount} of {totalCount} Terminal{totalCount > 1 ? 's' : ''} Online
                  </span>
                );
              })()}
              <button
                onClick={handleOpenAddTerminal}
                className="flex items-center gap-1.5 bg-brand-primary hover:bg-brand-secondary text-white font-black text-xs px-3.5 py-1.5 rounded-xl shadow-sm transition-all"
              >
                <Plus size={15} /> Add Terminal
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-[#F8FAF9] text-gray-500 text-xs font-bold uppercase tracking-wider border-b border-gray-100">
                <tr>
                  <th className="px-5 py-3.5">Terminal Hardware</th>
                  <th className="px-5 py-3.5 text-center">Hardware Status</th>
                  <th className="px-5 py-3.5">Branch</th>
                  <th className="px-5 py-3.5">Shift Status</th>
                  <th className="px-5 py-3.5">Active Cashier</th>
                  <th className="px-5 py-3.5 text-right">Bills Billed</th>
                  <th className="px-5 py-3.5 text-right">Avg Bill Size</th>
                  <th className="px-5 py-3.5 text-right">Revenue ({dateRange})</th>
                  <th className="px-5 py-3.5 text-right">Sales Share</th>
                  <th className="px-5 py-3.5 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-sm">
                {data.terminalPerformance.map((term: any) => (
                  <tr key={term.id} className="hover:bg-gray-50/70 transition-colors">
                    <td className="px-5 py-4">
                      <div className="font-black text-brand-dark flex items-center gap-2">
                        <span className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold text-xs relative ${
                          term.status === 'online' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'
                        }`}>
                          <Monitor size={15} />
                          <span className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${
                            term.status === 'online' ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                          }`} />
                        </span>
                        <div>
                          <p className="leading-tight flex items-center gap-1.5">
                            {term.name}
                            {term.is_current && (
                              <span className="text-[9px] bg-amber-100 text-amber-800 font-bold px-1.5 py-0.5 rounded border border-amber-300">THIS PC</span>
                            )}
                          </p>
                          <p className="text-[10px] font-mono text-gray-400">{term.id}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-4 text-center">
                      <span className={`text-xs font-black px-3 py-1.5 rounded-full inline-flex items-center gap-1.5 border shadow-xs ${
                        term.status === 'online'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-slate-100 text-slate-500 border-slate-200'
                      }`}>
                        <span className={`w-2 h-2 rounded-full ${term.status === 'online' ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`}></span>
                        {term.status === 'online' ? 'ONLINE' : 'OFFLINE'}
                      </span>
                    </td>
                    <td className="px-5 py-4">
                      <span className="text-xs font-bold text-slate-700 bg-slate-100 px-2.5 py-1 rounded-lg">
                        {term.branch_id || 'BR-MAIN'}
                      </span>
                    </td>
                    <td className="px-5 py-4">
                      <span className={`text-xs font-bold px-3 py-1 rounded-full inline-flex items-center gap-1.5 ${
                        term.hasOpenShift
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-gray-100 text-gray-600'
                      }`}>
                        <span className={`w-2 h-2 rounded-full ${term.hasOpenShift ? 'bg-emerald-600 animate-pulse' : 'bg-gray-400'}`}></span>
                        {term.hasOpenShift ? 'Shift Active' : 'Shift Closed'}
                      </span>
                    </td>
                    <td className="px-5 py-4">
                      <span className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
                        <Users size={13} className="text-gray-400" />
                        {term.currentCashier}
                      </span>
                    </td>
                    <td className="px-5 py-4 text-right font-black text-gray-700">
                      {term.billsCount}
                    </td>
                    <td className="px-5 py-4 text-right font-bold text-gray-600 text-xs">
                      Rs. {Math.round(term.avgBill).toLocaleString()}
                    </td>
                    <td className="px-5 py-4 text-right font-black text-emerald-700 text-base">
                      Rs. {term.sales.toLocaleString()}
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <div className="w-16 bg-gray-100 rounded-full h-2 overflow-hidden">
                          <div 
                            className="bg-brand-primary h-full rounded-full transition-all duration-500"
                            style={{ width: `${term.sharePct}%` }}
                          ></div>
                        </div>
                        <span className="text-xs font-black text-gray-700 w-8 text-right">{term.sharePct}%</span>
                      </div>
                    </td>
                    <td className="px-5 py-4 text-center">
                      <button
                        onClick={() => handleDeleteTerminal(term.id, term.name)}
                        className="p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 rounded-xl transition-colors inline-flex items-center justify-center"
                        title="Delete Terminal"
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CASHIER & USER PERFORMANCE SECTION */}
      <div className="bg-white rounded-3xl p-6 shadow-sm border border-gray-100 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 pb-4">
          <div>
            <h3 className="text-lg font-black text-brand-dark flex items-center gap-2">
              <Users className="text-brand-primary" size={20} />
              {data.isAdmin ? 'Staff & Cashier Performance Audit' : 'My Billing Performance'}
            </h3>
            <p className="text-xs font-medium text-gray-400 mt-0.5">
              Verified invoice totals, bill volume, and allowed terminal authorization per user.
            </p>
          </div>
          <span className="text-xs font-bold text-slate-700 bg-slate-100 px-3 py-1.5 rounded-full self-start sm:self-auto">
            {data.userPerformance.length} Account{data.userPerformance.length > 1 ? 's' : ''} Tracked
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-[#F8FAF9] text-gray-500 text-xs font-bold uppercase tracking-wider border-b border-gray-100">
              <tr>
                <th className="px-5 py-3.5">Staff / Cashier</th>
                <th className="px-5 py-3.5">Role</th>
                <th className="px-5 py-3.5">Branch Assigned</th>
                <th className="px-5 py-3.5">Allowed Terminal</th>
                <th className="px-5 py-3.5 text-right">Bills Processed</th>
                <th className="px-5 py-3.5 text-right">Items Sold</th>
                <th className="px-5 py-3.5 text-right">Avg Ticket</th>
                <th className="px-5 py-3.5 text-right">Total Billed ({dateRange})</th>
                {data.isAdmin && <th className="px-5 py-3.5 text-right">Store Share</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 text-sm">
              {data.userPerformance.map((u: any) => (
                <tr key={u.id || u.username} className="hover:bg-gray-50/70 transition-colors">
                  <td className="px-5 py-4">
                    <div className="font-black text-brand-dark flex items-center gap-2">
                      <span className="w-8 h-8 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center font-black text-xs">
                        {u.username.substring(0, 2).toUpperCase()}
                      </span>
                      {u.username}
                    </div>
                  </td>
                  <td className="px-5 py-4">
                    <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                      u.role === 'Admin' ? 'bg-purple-100 text-purple-700' : 'bg-emerald-100 text-emerald-800'
                    }`}>
                      {u.role}
                    </span>
                  </td>
                  <td className="px-5 py-4">
                    <span className="text-xs font-bold text-slate-700 bg-slate-100 px-2.5 py-1 rounded-lg">
                      {u.branch_id === 'ALL' ? 'ALL Branches' : u.branch_id}
                    </span>
                  </td>
                  <td className="px-5 py-4">
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-lg ${
                      u.allowed_terminals === 'ALL'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-indigo-50 text-indigo-700'
                    }`}>
                      {u.allowed_terminals === 'ALL' ? 'ALL Terminals' : u.allowed_terminals}
                    </span>
                  </td>
                  <td className="px-5 py-4 text-right font-black text-gray-700">
                    {u.billsCount} bills
                  </td>
                  <td className="px-5 py-4 text-right font-bold text-gray-600">
                    {formatQty(u.itemsSold)}
                  </td>
                  <td className="px-5 py-4 text-right font-bold text-gray-600 text-xs">
                    Rs. {Math.round(u.avgTicket).toLocaleString()}
                  </td>
                  <td className="px-5 py-4 text-right font-black text-emerald-700 text-base">
                    Rs. {u.sales.toLocaleString()}
                  </td>
                  {data.isAdmin && (
                    <td className="px-5 py-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <div className="w-16 bg-gray-100 rounded-full h-2 overflow-hidden">
                          <div 
                            className="bg-purple-600 h-full rounded-full transition-all duration-500"
                            style={{ width: `${u.sharePct}%` }}
                          ></div>
                        </div>
                        <span className="text-xs font-black text-gray-700 w-8 text-right">{u.sharePct}%</span>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* CHARTS & REVENUE INSIGHTS (PAYMENTS & TOP MOVING PRODUCTS) */}
      <div className={`grid grid-cols-1 ${data.canSeeFinancialSecrets ? 'lg:grid-cols-3' : 'lg:grid-cols-2'} gap-6`}>
        
        {/* Payment Methods Breakdown */}
        <div className="bg-white border border-gray-100 rounded-3xl p-6 shadow-sm flex flex-col justify-between">
          <div>
            <h3 className="font-black text-brand-dark mb-1 text-sm flex items-center gap-2">
              <Wallet size={18} className="text-blue-500" />
              Payment Methods Breakdown ({dateRange})
            </h3>
            <p className="text-xs text-gray-400 font-medium mb-4">Cash vs electronic payments</p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="bg-emerald-50 p-4 rounded-2xl border border-emerald-100">
              <p className="text-xs font-bold text-emerald-600 uppercase">Cash</p>
              <p className="text-lg font-black text-emerald-800">Rs. {(data.paymentBreakdown?.Cash || 0).toLocaleString()}</p>
            </div>
            <div className="bg-blue-50 p-4 rounded-2xl border border-blue-100">
              <p className="text-xs font-bold text-blue-600 uppercase">Card</p>
              <p className="text-lg font-black text-blue-800">Rs. {(data.paymentBreakdown?.Card || 0).toLocaleString()}</p>
            </div>
            <div className="bg-purple-50 p-4 rounded-2xl border border-purple-100">
              <p className="text-xs font-bold text-purple-600 uppercase">Bank Transfer</p>
              <p className="text-lg font-black text-purple-800">Rs. {(data.paymentBreakdown?.Bank || 0).toLocaleString()}</p>
            </div>
            <div className="bg-orange-50 p-4 rounded-2xl border border-orange-100">
              <p className="text-xs font-bold text-orange-600 uppercase">Split / Credit</p>
              <p className="text-lg font-black text-orange-800">Rs. {((data.paymentBreakdown?.Split || 0) + (data.paymentBreakdown?.Credit || 0)).toLocaleString()}</p>
            </div>
          </div>
        </div>

        {/* User Sales Contribution Pie (ADMIN & MANAGEMENT ONLY) */}
        {data.canSeeFinancialSecrets && (
          <div className="bg-white border border-gray-100 rounded-3xl p-6 shadow-sm flex flex-col">
            <h3 className="font-black text-brand-dark mb-1 text-sm flex items-center gap-2">
              <Users size={18} className="text-brand-primary" />
              Revenue Share by Staff
            </h3>
            <p className="text-xs text-gray-400 font-medium mb-2">Contribution percentage</p>
            
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie 
                    data={userPieData} 
                    cx="50%" 
                    cy="50%" 
                    innerRadius={55} 
                    outerRadius={75} 
                    paddingAngle={5} 
                    dataKey="value"
                  >
                    {userPieData.map((entry: any, index: number) => (
                      <Cell key={`cell-${index}`} fill={entry?.isDummy ? '#e5e7eb' : COLORS[index % COLORS.length]} />
                    ))}
                  </Pie>
                  {Boolean(userPieData?.[0] && !userPieData[0]?.isDummy) && (
                    <RechartsTooltip 
                      formatter={(val: number) => 'Rs. ' + val.toLocaleString()} 
                      contentStyle={{ borderRadius: '16px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }} 
                    />
                  )}
                  <Legend iconType="circle" wrapperStyle={{ fontSize: '11px', fontWeight: 'bold' }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Top Moving Supermarket Products */}
        <div className="bg-white border border-gray-100 rounded-3xl p-6 shadow-sm flex flex-col">
          <h3 className="font-black text-brand-dark mb-1 text-sm flex items-center gap-2">
            <TrendingUp size={18} className="text-emerald-500" />
            Fast-Moving Supermarket Items
          </h3>
          <p className="text-xs text-gray-400 font-medium mb-3">Highest velocity inventory</p>

          <div className="space-y-2.5 overflow-y-auto max-h-56">
            {data.fastMoving.map((item: any, idx: number) => (
              <div key={item.id || item.name || idx} className="flex justify-between items-center p-3 rounded-2xl bg-gray-50 border border-gray-100">
                <span className="font-bold text-xs text-brand-dark truncate max-w-[180px]">{item.name}</span>
                <span className="text-xs font-black text-emerald-800 bg-emerald-100 px-3 py-1 rounded-full shrink-0">
                  {item.qty} units
                </span>
              </div>
            ))}
            {data.fastMoving.length === 0 && (
              <p className="text-xs font-semibold text-gray-400 py-6 text-center">No sales registered for this period.</p>
            )}
          </div>
        </div>

      </div>

      {/* ADD POS TERMINAL MODAL */}
      {showAddTerminalModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-gray-100">
            <div className="flex items-center justify-between border-b border-gray-100 pb-4 mb-4">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
                  <Monitor size={20} />
                </div>
                <div>
                  <h3 className="font-black text-lg text-brand-dark">Register POS Terminal</h3>
                  <p className="text-xs text-gray-500">Configure new checkout counter station</p>
                </div>
              </div>
              <button 
                onClick={() => setShowAddTerminalModal(false)}
                className="text-gray-400 hover:text-gray-600 p-1.5 rounded-xl hover:bg-gray-100 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateTerminal} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1">Terminal ID *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. TERM-02, TERM-POS3"
                  className="w-full border border-gray-200 rounded-xl px-4 py-2.5 font-mono text-sm outline-none focus:border-brand-primary"
                  value={newTerminal.id}
                  onChange={e => setNewTerminal({ ...newTerminal, id: e.target.value.toUpperCase() })}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1">Terminal Friendly Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Touch Terminal 02, Express Billing Counter"
                  className="w-full border border-gray-200 rounded-xl px-4 py-2.5 font-bold text-sm outline-none focus:border-brand-primary"
                  value={newTerminal.name}
                  onChange={e => setNewTerminal({ ...newTerminal, name: e.target.value })}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1">Assigned Store Branch *</label>
                <select
                  className="w-full border border-gray-200 rounded-xl px-4 py-2.5 font-bold text-sm outline-none bg-white focus:border-brand-primary"
                  value={newTerminal.branch_id}
                  onChange={e => setNewTerminal({ ...newTerminal, branch_id: e.target.value })}
                >
                  {branchesList.map(b => (
                    <option key={b.id} value={b.id}>{b.name} ({b.id})</option>
                  ))}
                  {branchesList.length === 0 && (
                    <option value="BR-MAIN">Main FreshMart Branch (BR-MAIN)</option>
                  )}
                </select>
              </div>

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="submit"
                  className="flex-1 bg-brand-primary hover:bg-brand-secondary text-white font-black py-2.5 px-4 rounded-xl shadow-md transition-all text-xs"
                >
                  Create Terminal
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddTerminalModal(false)}
                  className="px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl transition-all text-xs"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PRODUCT EXPIRY AUDIT & PRINT MODAL */}
      <ExpiryPrintModal
        isOpen={showExpiryPrintModal}
        onClose={() => setShowExpiryPrintModal(false)}
        alerts={data?.expiryAlerts || []}
        currentUser={currentUser}
        branchName={branchesList?.[0]?.name || 'Main FreshMart Branch'}
      />

      {/* ── MODAL: ADMIN PASSWORD AUTHORIZATION TO INSTALL UPDATE ── */}
      {showAdminAuthModal && (
        <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm z-[9999] flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-2xl max-w-md w-full border border-slate-100 overflow-hidden transform scale-100 transition-all">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-slate-900 to-slate-800 p-5 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center border border-emerald-500/30">
                  <Shield size={20} />
                </div>
                <div>
                  <h3 className="text-sm font-black uppercase tracking-wider text-white">Admin Authorization Required</h3>
                  <p className="text-[11px] text-slate-300">Authorize POS Software Update</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAdminAuthModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg transition"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleAuthorizeAndInstall} className="p-6 space-y-4">
              <div className="text-center">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto mb-2.5 border border-emerald-100">
                  <KeyRound size={24} />
                </div>
                <h4 className="font-black text-slate-800 text-base">Enter Admin Password / PIN</h4>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Cashiers cannot apply software updates without supervisor approval.
                  Please ask an <strong>Admin</strong> or <strong>Manager</strong> to enter their PIN or password to proceed.
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-black text-slate-700 uppercase tracking-wider mb-1.5">
                  Admin PIN or Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={adminPasswordInput}
                    onChange={e => setAdminPasswordInput(e.target.value)}
                    placeholder="Enter Admin PIN or Password"
                    className="w-full bg-slate-50 border border-slate-300 rounded-2xl px-4 py-3.5 pr-11 text-center text-lg font-black tracking-widest text-slate-900 outline-none focus:border-emerald-600 focus:bg-white transition"
                    autoFocus
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(p => !p)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              {/* Touchscreen On-Screen Keypad */}
              <div className="grid grid-cols-3 gap-1.5 pt-1">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(num => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setAdminPasswordInput(p => p + num)}
                    className="py-2.5 bg-slate-100 hover:bg-slate-200 active:bg-slate-300 rounded-xl font-black text-slate-800 text-base transition select-none cursor-pointer"
                  >
                    {num}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setAdminPasswordInput('')}
                  className="py-2.5 bg-rose-50 hover:bg-rose-100 active:bg-rose-200 text-rose-700 rounded-xl font-bold text-xs uppercase tracking-wider transition select-none cursor-pointer"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setAdminPasswordInput(p => p + '0')}
                  className="py-2.5 bg-slate-100 hover:bg-slate-200 active:bg-slate-300 rounded-xl font-black text-slate-800 text-base transition select-none cursor-pointer"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={() => setAdminPasswordInput(p => p.slice(0, -1))}
                  className="py-2.5 bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-slate-700 rounded-xl font-bold text-xs uppercase tracking-wider transition select-none cursor-pointer"
                >
                  Del
                </button>
              </div>

              {adminAuthError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl text-xs font-bold flex items-center gap-2">
                  <AlertCircle size={16} className="shrink-0" />
                  <span>{adminAuthError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAdminAuthModal(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isAuthorizingUpdate || !adminPasswordInput.trim()}
                  className="flex-1 px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-white rounded-xl text-xs font-black uppercase tracking-wider shadow-md shadow-emerald-600/20 transition cursor-pointer flex items-center justify-center gap-1.5"
                >
                  {isAuthorizingUpdate ? (
                    <RefreshCw size={14} className="animate-spin" />
                  ) : (
                    <Lock size={14} />
                  )}
                  <span>{isAuthorizingUpdate ? 'Verifying...' : 'Authorize & Install'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* HELD BILLS & ACTIVITY LOG MODAL */}
      {showHeldBillLogModal && (
        <div className="fixed inset-0 bg-black/50 z-[90] flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="p-5 sm:p-6 border-b border-gray-100 flex items-center justify-between bg-gray-50/70">
              <div>
                <h3 className="text-lg font-black text-brand-dark flex items-center gap-2">
                  <Clock size={20} className="text-brand-primary" />
                  Held Bills & Activity Log
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Tracks when cashiers hold, retrieve, or discard bills. Bills held for 24+ hours trigger an Admin alert.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={loadHeldBillLogs}
                  className="px-3 py-1.5 rounded-xl bg-white border border-gray-200 hover:bg-gray-100 text-xs font-bold text-gray-600 flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw size={13} /> Refresh
                </button>
                <button
                  onClick={() => setShowHeldBillLogModal(false)}
                  className="p-2 rounded-full hover:bg-gray-200 text-gray-500 cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="px-6 pt-3 flex gap-2 border-b border-gray-100 bg-white">
              <button
                onClick={() => setHeldLogTab('active')}
                className={`px-4 py-2 text-xs font-bold rounded-t-xl border-b-2 transition cursor-pointer ${heldLogTab === 'active' ? 'border-brand-primary text-brand-primary bg-emerald-50/50' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
              >
                Active Held Bills ({heldBillData.activeHeldBills.length})
                {heldBillData.overdueHeldBills.length > 0 && (
                  <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black">
                    {heldBillData.overdueHeldBills.length} overdue
                  </span>
                )}
              </button>
              <button
                onClick={() => setHeldLogTab('logs')}
                className={`px-4 py-2 text-xs font-bold rounded-t-xl border-b-2 transition cursor-pointer ${heldLogTab === 'logs' ? 'border-brand-primary text-brand-primary bg-emerald-50/50' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
              >
                Hold / Retrieve Log ({heldBillData.logs.length})
              </button>
            </div>

            <div className="p-5 overflow-auto flex-1">
              {heldLogTab === 'active' ? (
                heldBillData.activeHeldBills.length === 0 ? (
                  <p className="text-center py-12 text-sm text-gray-400">No active held bills right now.</p>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-gray-50 sticky top-0">
                      <tr className="text-gray-500 border-b border-gray-100">
                        <th className="p-3 font-bold">Bill Ref</th>
                        <th className="p-3 font-bold">Cashier</th>
                        <th className="p-3 font-bold">Customer</th>
                        <th className="p-3 font-bold">Terminal</th>
                        <th className="p-3 font-bold text-right">Items</th>
                        <th className="p-3 font-bold text-right">Total</th>
                        <th className="p-3 font-bold">Held At</th>
                        <th className="p-3 font-bold text-right">Age</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {heldBillData.activeHeldBills.map((b: any) => (
                        <tr key={b.id} className={b.is_overdue ? 'bg-rose-50/70' : 'hover:bg-gray-50'}>
                          <td className="p-3 font-bold text-gray-900">{b.bill_reference}</td>
                          <td className="p-3 font-semibold text-gray-800">{b.held_by}</td>
                          <td className="p-3 text-gray-600">{b.customer_name}</td>
                          <td className="p-3 text-gray-500">{b.terminal_id}</td>
                          <td className="p-3 text-right text-gray-600">{b.item_count}</td>
                          <td className="p-3 text-right font-black text-gray-900">Rs. {Number(b.total || 0).toLocaleString()}</td>
                          <td className="p-3 text-gray-500">{b.created_at}</td>
                          <td className="p-3 text-right">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${b.is_overdue ? 'bg-rose-600 text-white' : 'bg-emerald-100 text-emerald-700'}`}>
                              {b.age_hours}h {b.is_overdue ? 'OVERDUE' : ''}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              ) : heldBillData.logs.length === 0 ? (
                <p className="text-center py-12 text-sm text-gray-400">No hold / retrieve activity logged yet.</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-gray-50 sticky top-0">
                    <tr className="text-gray-500 border-b border-gray-100">
                      <th className="p-3 font-bold">Time</th>
                      <th className="p-3 font-bold">Action</th>
                      <th className="p-3 font-bold">Bill Ref</th>
                      <th className="p-3 font-bold">Cashier</th>
                      <th className="p-3 font-bold">Customer</th>
                      <th className="p-3 font-bold">Terminal</th>
                      <th className="p-3 font-bold text-right">Items</th>
                      <th className="p-3 font-bold text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {heldBillData.logs.map((l: any) => {
                      const act = String(l.action || '').toUpperCase();
                      const badgeCls = act === 'HOLD'
                        ? 'bg-amber-100 text-amber-800'
                        : act === 'RETRIEVE'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-700';
                      return (
                        <tr key={l.id} className="hover:bg-gray-50">
                          <td className="p-3 text-gray-500 whitespace-nowrap">{l.created_at}</td>
                          <td className="p-3">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${badgeCls}`}>
                              {act}
                            </span>
                          </td>
                          <td className="p-3 font-bold text-gray-900">{l.bill_reference}</td>
                          <td className="p-3 font-semibold text-gray-800">{l.cashier || 'Cashier'}</td>
                          <td className="p-3 text-gray-600">{l.customer_name || 'Walk-in'}</td>
                          <td className="p-3 text-gray-500">{l.terminal_id || '-'}</td>
                          <td className="p-3 text-right text-gray-600">{l.item_count || 0}</td>
                          <td className="p-3 text-right font-black text-gray-900">Rs. {Number(l.total || 0).toLocaleString()}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
