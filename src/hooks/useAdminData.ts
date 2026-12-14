import { useState, useEffect } from 'react';
import { Product, OrderListItem, DashboardStats, StoreSettings, PublicUser, JobPriceListItem, JobEntry, UserRole } from '../types';
import { authHeaders, parseJsonOrThrow } from '../lib/api';
import { useLoading } from '../contexts/LoadingContext';

interface UseAdminDataParams {
  isLoggedIn: boolean;
  token: string;
  role: UserRole | '';
  onUnauthorized: () => void;
}

const DEFAULT_SETTINGS: StoreSettings = {
  lateToleranceHours: 4,
  pendingExpiryHours: 2,
  operatingHours: {
    monday: { open: '09:00', close: '22:00' },
    tuesday: { open: '09:00', close: '22:00' },
    wednesday: { open: '09:00', close: '22:00' },
    thursday: { open: '09:00', close: '22:00' },
    friday: { open: '09:00', close: '22:00' },
    saturday: { open: '09:00', close: '22:00' },
    sunday: { open: '09:00', close: '22:00' },
  },
  footer: {
    description: '',
    address: '',
    instagramHandle: '',
    instagramUrl: '',
    whatsappText: '',
    copyrightText: '',
  },
  runningText: [],
  termsAndConditions: '',
  paymentChannels: {
    cash: true,
    qris: true,
    va: true,
    emoney: false,
    vaBanks: {},
    wallets: {},
  },
};

export function useAdminData({ isLoggedIn, token, role, onUnauthorized }: UseAdminDataParams) {
  const [orders, setOrders] = useState<OrderListItem[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [stats, setStats] = useState<DashboardStats>({
    activeRentalsCount: 0,
    totalRevenue: 0,
    dueTodayCount: 0,
  });
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_SETTINGS);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [jobPriceList, setJobPriceList] = useState<JobPriceListItem[]>([]);
  const [jobEntries, setJobEntries] = useState<JobEntry[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const { withLoading } = useLoading();

  // Shared shape behind every fetch* below: GET a URL, hand the parsed body
  // to a setter, and on failure log + (for authenticated requests) trigger
  // onUnauthorized on a 401 - factored out since all 7 admin-data fetches
  // repeated this identically. `auth: false` is only for /api/products,
  // the one public endpoint in this set (no headers, no 401 handling).
  const fetchResource = async <T,>(
    url: string,
    setter: (data: T) => void,
    errorLabel: string,
    options?: { auth?: boolean }
  ) => {
    const auth = options?.auth ?? true;
    try {
      const res = auth ? await fetch(url, { headers: authHeaders(token) }) : await fetch(url);
      const data = auth ? await parseJsonOrThrow(res, errorLabel) : await res.json();
      setter(data);
    } catch (err: any) {
      console.error(err);
      if (auth && err.message.includes('Unauthorized')) {
        onUnauthorized();
      }
    }
  };

  // Narrow refresh for just the Overview stats - the only cached value that
  // an order write can change without already being returned by that write's
  // own response (stats is a server-computed aggregate over db.orders, see
  // server.ts's GET /api/stats). Used after order mutations instead of a full
  // fetchAdminData() so a status/payment/penalty change doesn't also
  // re-download products/job-prices/job-entries/users/settings.
  const fetchStats = async () => {
    if (role !== 'owner') return;
    await fetchResource<DashboardStats>('/api/stats', setStats, 'Failed to fetch stats');
  };

  // Narrow refresh for just the orders list - polled periodically below
  // instead of on every mutation. Since mutation hooks no longer call the
  // full fetchAdminData() as a side effect, a brand-new customer order
  // (placed via the public portal, not any admin action) needs its own way
  // to surface without the admin having to notice and click "Refresh Data"
  // manually - a flat-rate poll of this one lightweight endpoint is far
  // cheaper than the old "refetch everything on every admin write" pattern.
  const fetchOrders = async () => fetchResource<OrderListItem[]>('/api/orders', setOrders, 'Failed to fetch orders');

  // Fast-poll target for ORDERS_POLL_INTERVAL_MS below (2026-12-12) - hits
  // GET /api/orders/active, a narrow superset (non-terminal orders + recently
  // closed ones) instead of fetchOrders' full unbounded read, to cut Supabase
  // egress on this 60s tick. Must merge by id rather than setOrders(data)
  // directly: the response is not the full order history, so replacing state
  // would make older closed orders disappear from Manajemen Order/Overview
  // until the next 15-min fetchAdminData() reconciliation.
  const fetchActiveOrders = async () => {
    try {
      const res = await fetch('/api/orders/active', { headers: authHeaders(token) });
      const data: OrderListItem[] = await parseJsonOrThrow(res, 'Failed to fetch active orders');
      setOrders((prev) => {
        const merged = new Map<string, OrderListItem>(prev.map((o) => [o.id, o]));
        for (const o of data) merged.set(o.id, o);
        return Array.from(merged.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      });
    } catch (err: any) {
      console.error(err);
      if (err.message.includes('Unauthorized')) {
        onUnauthorized();
      }
    }
  };

  const fetchProducts = async () => fetchResource<Product[]>('/api/products', setProducts, 'Failed to fetch products', { auth: false });

  const fetchJobPriceList = async () => fetchResource<JobPriceListItem[]>('/api/job-prices', setJobPriceList, 'Failed to fetch job prices');

  // Owner + karyawan (server filters to own entries for karyawan).
  const fetchJobEntries = async () => fetchResource<JobEntry[]>('/api/job-entries', setJobEntries, 'Failed to fetch job entries');

  // Owner-only - never fetched as karyawan, avoids a spurious 403 being
  // mistaken for an expired session.
  const fetchSettings = async () => {
    if (role !== 'owner') return;
    await fetchResource<StoreSettings>('/api/settings', setSettings, 'Failed to fetch settings');
  };

  const fetchUsers = async () => {
    if (role !== 'owner') return;
    await fetchResource<PublicUser[]>('/api/users', setUsers, 'Failed to fetch users');
  };

  // Fetches everything the admin panel needs in one shot (login, manual
  // "Refresh Data", and the 15-min background poll below). Each entity above
  // is independent of the others, so they run concurrently rather than as a
  // sequential waterfall - awaiting them one at a time was turning N cheap
  // requests into N stacked latencies (measured ~37s total in production for
  // a login that should take a few seconds). Every fetch* function already
  // catches and logs its own errors (including calling onUnauthorized on a
  // 401), so there's nothing left for this function to catch - it just waits
  // for all of them and clears the loading flag.
  //
  // `fullOrders` (default true) picks fetchOrders vs fetchActiveOrders for
  // the orders slice (2026-12-12) - login and manual "Refresh Data" need the
  // real full history (first load, or the admin explicitly asking to
  // reconcile everything). The 15-min background poll below passes false:
  // with 470 production orders and 99% of them already terminal (checked
  // 2026-12-14), re-downloading all of them every 15 minutes per open admin
  // tab was pure egress waste - the 60s poll already keeps the handful of
  // active orders fresh in real time, and a terminal order's fields don't
  // change on their own, so there's nothing for a periodic full reconcile to
  // actually catch there. fetchActiveOrders' own merge-by-id (never replace)
  // behavior is exactly what keeps this safe.
  const fetchAdminData = async ({ fullOrders = true }: { fullOrders?: boolean } = {}) => {
    setIsLoading(true);
    await Promise.all([
      fullOrders ? fetchOrders() : fetchActiveOrders(),
      fetchProducts(),
      fetchJobPriceList(),
      fetchJobEntries(),
      fetchStats(),
      fetchSettings(),
      fetchUsers(),
    ]);
    setIsLoading(false);
  };

  // Fetch all admin data once on login. Mutation hooks patch their own slice
  // of state directly from each write's response instead of re-calling this -
  // fetchAdminData now only runs here and from the manual "Refresh Data"
  // button, both already wrapped in their own withLoading scope.
  useEffect(() => {
    if (isLoggedIn && token) {
      withLoading(fetchAdminData);
    }
  }, [isLoggedIn, token]);

  // Keep the orders list eventually-fresh without polling everything else -
  // see fetchOrders' comment above. 60s bounds the worst case ("how stale can
  // a new order be before it's visible") to something reasonable for a
  // walk-in pickup workflow, at a flat, predictable request rate.
  const ORDERS_POLL_INTERVAL_MS = 60000;
  useEffect(() => {
    if (!isLoggedIn || !token) return;
    const interval = setInterval(fetchActiveOrders, ORDERS_POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [isLoggedIn, token]);

  // Background refresh of everything else (products, job-prices, job-entries,
  // settings, users, stats - orders too, though that's redundant with the
  // faster poll above) so a long-open admin session doesn't drift from
  // changes made elsewhere (another staff member editing a product, price
  // list, etc.) without anyone noticing or remembering to click "Refresh
  // Data". Much slower than the orders poll - this data changes far less
  // often (own-tab writes already patch local state directly from the
  // write's own response, see the mutation hooks; this poll only exists to
  // catch a DIFFERENT tab's change, rare with this few staff accounts), and
  // calling fetchAdminData() (not withLoading(fetchAdminData)) keeps this
  // non-blocking, just a brief spin of the refresh icon, same as clicking
  // the button manually.
  //
  // Widened from 15 to 20 minutes (2026-12-14) - checked production:
  // products/job_price_list/job_entries/settings/users total only ~600KB on
  // disk combined, so this was never a large single cost, but it's
  // unconditional waste on every tick regardless of whether anything
  // actually changed, stacking with every open admin tab. 20 trades a
  // smaller egress cut than 30 would give for a shorter cross-tab staleness
  // window - owner's choice after comparing 15/20/30.
  const FULL_DATA_POLL_INTERVAL_MS = 20 * 60 * 1000;
  useEffect(() => {
    if (!isLoggedIn || !token) return;
    const interval = setInterval(() => fetchAdminData({ fullOrders: false }), FULL_DATA_POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [isLoggedIn, token]);

  return {
    orders,
    setOrders,
    products,
    setProducts,
    stats,
    settings,
    setSettings,
    users,
    setUsers,
    jobPriceList,
    setJobPriceList,
    jobEntries,
    setJobEntries,
    isLoading,
    fetchAdminData,
    fetchStats,
  };
}
