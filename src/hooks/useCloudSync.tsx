import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BackendDetection } from '../lib/backendDetector';
import type { BillingCurrency, PaymentMethodInfo, PlanInfo } from '../../shared/types';
import { configuredApiUrl, detectBackend, hasExplicitApiUrl, setApiUrlOverride } from '../lib/backendDetector';
import {
  CloudApiError,
  clearCloudSession,
  cloudBillingPortal,
  cloudCreateCheckout,
  cloudCreatePaymentIntent,
  cloudListPaymentMethods,
  cloudListPlans,
  cloudLogin,
  cloudLogout,
  cloudMe,
  cloudRegister,
  readCloudSession,
  updateCloudSessionUser,
  type CloudPaymentIntent,
  type CloudSession,
} from '../lib/cloudClient';
import { applyRemoteRecords, attachSyncHooks, queueFullLocalSnapshot, readSyncMeta, syncWithCloud } from '../lib/syncEngine';
import { pendingCount } from '../lib/syncQueue';

export type CloudConnectionStatus = 'checking' | 'online' | 'offline';

interface CloudSyncContextValue {
  status: CloudConnectionStatus;
  backend: BackendDetection | null;
  session: CloudSession | null;
  syncing: boolean;
  pending: number;
  lastSyncAt?: string;
  error: string;
  apiUrl: string;
  checkBackend: () => Promise<BackendDetection | null>;
  changeApiUrl: (url: string) => void;
  cloudSignIn: (email: string, password: string) => Promise<void>;
  cloudSignUp: (name: string, email: string, password: string) => Promise<void>;
  currency: BillingCurrency;
  plans: PlanInfo[] | null;
  methods: PaymentMethodInfo[] | null;
  loadingCatalog: boolean;
  catalogError: string;
  cloudSignOut: () => Promise<void>;
  syncNow: () => Promise<void>;
  loadCatalog: (currency?: BillingCurrency) => Promise<void>;
  createCheckout: (plan: string, currency?: BillingCurrency) => Promise<string>;
  createIntent: (amountMinor: number, currency?: string) => Promise<CloudPaymentIntent>;
  billingPortal: () => Promise<string>;
  refreshPending: () => Promise<void>;
}

const CloudSyncContext = createContext<CloudSyncContextValue | null>(null);

function bootstrapKey(userId: string): string {
  return `deal-cloud-bootstrapped:${userId}`;
}

function markBootstrapped(userId: string): void {
  try {
    localStorage.setItem(bootstrapKey(userId), '1');
  } catch {
    // Initial snapshot can run again when storage is blocked; server upserts are idempotent.
  }
}

function wasBootstrapped(userId: string): boolean {
  try {
    return localStorage.getItem(bootstrapKey(userId)) === '1';
  } catch {
    return false;
  }
}

export function CloudSyncProvider({ children }: { children: ReactNode }) {
  const [backend, setBackend] = useState<BackendDetection | null>(null);
  const [status, setStatus] = useState<CloudConnectionStatus>(() =>
    readCloudSession() || hasExplicitApiUrl() ? 'checking' : 'offline');
  const [session, setSession] = useState<CloudSession | null>(() => readCloudSession());
  const [syncing, setSyncing] = useState(false);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState('');
  const [apiUrl, setApiUrl] = useState(() => configuredApiUrl());
  const [currency, setCurrency] = useState<BillingCurrency>('inr');
  const [plans, setPlans] = useState<PlanInfo[] | null>(null);
  const [methods, setMethods] = useState<PaymentMethodInfo[] | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [lastSyncAt, setLastSyncAt] = useState<string | undefined>(() => {
    const stored = readCloudSession();
    return stored ? readSyncMeta(stored.user.id).lastSyncAt : undefined;
  });
  const syncLock = useRef(false);
  const pendingTimer = useRef<number | null>(null);
  const mountRef = useRef(true);
  const statusRef = useRef(status);
  const pendingRef = useRef(pending);
  const runSyncRef = useRef<(activeSession: CloudSession | null, forceBackend?: boolean) => Promise<void>>(async () => undefined);

  useEffect(() => {
    mountRef.current = true;
    return () => {
      mountRef.current = false;
    };
  }, []);

  const refreshPending = useCallback(async () => {
    const count = await pendingCount();
    if (mountRef.current) setPending(count);
  }, []);

  const runSync = useCallback(async (activeSession: CloudSession | null, forceBackend = false) => {
    if (!activeSession || syncLock.current) return;
    syncLock.current = true;
    setSyncing(true);
    setError('');
    try {
      let healthy = backend?.online ?? false;
      if (forceBackend || !healthy) {
        const detection = await detectBackend(activeSession.apiUrl, 3000);
        if (mountRef.current) {
          setBackend(detection);
          setStatus(detection.online ? 'online' : 'offline');
        }
        healthy = detection.online;
      }
      if (!healthy) {
        setError('The cloud server is not reachable. Changes stay in the local queue.');
        return;
      }
      if (!wasBootstrapped(activeSession.user.id)) {
        await queueFullLocalSnapshot();
        markBootstrapped(activeSession.user.id);
      }
      const result = await syncWithCloud(activeSession.user.id);
      if (mountRef.current) {
        setLastSyncAt(result.lastSyncAt);
        setPending(result.pending);
        if (!result.ok && result.error) setError(result.error);
      }
    } catch (cause) {
      if (mountRef.current) setError(cause instanceof Error ? cause.message : 'Cloud sync failed.');
    } finally {
      syncLock.current = false;
      if (mountRef.current) {
        setSyncing(false);
        await refreshPending();
      }
    }
  }, [backend?.online, refreshPending]);

  statusRef.current = status;
  pendingRef.current = pending;
  runSyncRef.current = runSync;

  const checkBackend = useCallback(async (): Promise<BackendDetection | null> => {
    const current = readCloudSession();
    const url = current?.apiUrl || configuredApiUrl();
    setStatus('checking');
    const detection = await detectBackend(url, 3000);
    if (!mountRef.current) return detection;
    setBackend(detection);
    setStatus(detection.online ? 'online' : 'offline');
    if(!detection.online) setError(detection.error ?? 'The cloud server is not reachable.');
    else setError('');
    return detection;
  }, []);

  useEffect(() => {
    attachSyncHooks();
    void refreshPending();
    const stored = readCloudSession();
    if (!stored && !hasExplicitApiUrl()) {
      setBackend(null);
      setStatus('offline');
    } else {
      void (async () => {
        const detection = await detectBackend(stored?.apiUrl || configuredApiUrl(), 3000);
        if (!mountRef.current) return;
        setBackend(detection);
        setStatus(detection.online ? 'online' : 'offline');
        if (!stored) return;
        try {
          const user = await cloudMe();
          if (user) {
            const refreshed = updateCloudSessionUser(user);
            if (refreshed && mountRef.current) setSession(refreshed);
          }
        } catch (cause) {
          if (cause instanceof CloudApiError && cause.status === 401) {
            clearCloudSession();
            if (mountRef.current) setSession(null);
            return;
          }
        }
        const current = readCloudSession();
        if (current && detection.online) await runSync(current);
        else if (current) await refreshPending();
      })();
    }
    const onAuth = () => {
      const next = readCloudSession();
      setSession(next);
      setLastSyncAt(next ? readSyncMeta(next.user.id).lastSyncAt : undefined);
      if (!next) {
        setPending(0);
        return;
      }
      void runSync(next, true);
    };
    const onRequest = () => {
      void refreshPending();
      const current = readCloudSession();
      if (current) void runSync(current);
    };
    const onSync = () => {
      const current = readCloudSession();
      if (current) setLastSyncAt(readSyncMeta(current.user.id).lastSyncAt);
      void refreshPending();
    };
    const onNetwork = () => {
      if (navigator.onLine && (readCloudSession() || hasExplicitApiUrl())) void checkBackend();
      else setStatus('offline');
    };
    window.addEventListener('deal-cloud-auth', onAuth);
    window.addEventListener('deal-sync-request', onRequest);
    window.addEventListener('deal-cloud-sync', onSync);
    window.addEventListener('online', onNetwork);
    window.addEventListener('offline', onNetwork);
    const interval = window.setInterval(() => {
      if (!navigator.onLine) return;
      const current = readCloudSession();
      if (!current) {
        if (!hasExplicitApiUrl()) return;
        if (statusRef.current !== 'online') void checkBackend();
        return;
      }
      if (statusRef.current !== 'online') {
        void checkBackend().then((result) => {
          if (result?.online) void runSyncRef.current(readCloudSession(), false);
        });
        return;
      }
      const meta = readSyncMeta(current.user.id);
      const last = meta.lastSyncAt ? Date.parse(meta.lastSyncAt) : 0;
      if (pendingRef.current > 0 || Date.now() - last > 5 * 60_000) void runSyncRef.current(current);
    }, 30_000);
    return () => {
      window.removeEventListener('deal-cloud-auth', onAuth);
      window.removeEventListener('deal-sync-request', onRequest);
      window.removeEventListener('deal-cloud-sync', onSync);
      window.removeEventListener('online', onNetwork);
      window.removeEventListener('offline', onNetwork);
      window.clearInterval(interval);
      if (pendingTimer.current !== null) window.clearTimeout(pendingTimer.current);
    };
    // The interval intentionally reads current state through storage and refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!session || !backend?.online) return;
    const accessToken = session.accessToken;
    const baseUrl = backend.url;
    const provider = backend.provider;
    let closed = false;
    let cleanup: (() => void) | null = null;
    void (async () => {
      if (provider === 'node') {
        try {
          const { io } = await import('socket.io-client');
          if (closed) return;
          const socket = io(baseUrl, {
            auth: { token: accessToken },
            transports: ['websocket', 'polling'],
            reconnection: true,
            reconnectionAttempts: 8,
          });
          const apply = (payload: unknown) => {
            const record = payload && typeof payload === 'object' ? payload as Record<string, unknown> : null;
            if (!record?.id) return;
            void applyRemoteRecords('transaction', [record as never]).then(() => refreshPending());
          };
          socket.on('transaction:created', apply);
          socket.on('transaction:updated', apply);
          socket.on('sync:complete', () => {
            const current = readCloudSession();
            if (current) void runSync(current);
          });
          socket.on('auth:expired', () => socket.disconnect());
          cleanup = () => socket.disconnect();
          return;
        } catch {
          // The HTTP sync loop remains active without the socket client.
        }
      }
      try {
        const wsUrl = `${baseUrl.replace(/^http/i, 'ws')}/ws?token=${encodeURIComponent(accessToken)}`;
        const socket = new WebSocket(wsUrl);
        socket.onmessage = (event) => {
          try {
            const message = JSON.parse(String(event.data)) as { event?: string; data?: unknown };
            if (message.event === 'auth:expired') {
              socket.close();
              return;
            }
            if (message.event === 'transaction:created' || message.event === 'transaction:updated') {
              const record = message.data && typeof message.data === 'object' ? message.data as Record<string, unknown> : null;
              if (record?.id) void applyRemoteRecords('transaction', [record as never]).then(() => refreshPending());
            }
          } catch {
            // Ignore malformed socket frames.
          }
        };
        cleanup = () => socket.close();
      } catch {
        // WebSocket is optional; polling continues over HTTP.
      }
    })();
    return () => {
      closed = true;
      cleanup?.();
    };
  }, [session, backend?.online, backend?.url, backend?.provider, refreshPending, runSync]);

  const syncNow = useCallback(async () => {
    const current = readCloudSession();
    if (!current) {
      setError('Sign in to the cloud before syncing.');
      return;
    }
    await runSync(current, true);
  }, [runSync]);

  const cloudSignIn = useCallback(async (email: string, password: string) => {
    setError('');
    const detection = await detectBackend(configuredApiUrl(), 3500);
    if (!detection.online) throw new Error('The cloud server is not reachable. Local mode still works.');
    const next = await cloudLogin(email.trim(), password);
    setSession(next);
    setLastSyncAt(readSyncMeta(next.user.id).lastSyncAt);
    setBackend(detection);
    setStatus('online');
    await runSync(next, true);
  }, [runSync]);

  const cloudSignUp = useCallback(async (name: string, email: string, password: string) => {
    setError('');
    const detection = await detectBackend(configuredApiUrl(), 3500);
    if (!detection.online) throw new Error('The cloud server is not reachable. Create the local account instead.');
    const next = await cloudRegister(name.trim(), email.trim(), password);
    setSession(next);
    setLastSyncAt(readSyncMeta(next.user.id).lastSyncAt);
    setBackend(detection);
    setStatus('online');
    await runSync(next, true);
  }, [runSync]);

  const cloudSignOut = useCallback(async () => {
    await cloudLogout();
    setSession(null);
    setLastSyncAt(undefined);
    setPending(0);
  }, []);

  const changeApiUrl = useCallback(async (url: string) => {
    const nextUrl = setApiUrlOverride(url);
    setApiUrl(nextUrl);
    clearCloudSession();
    setSession(null);
    setLastSyncAt(undefined);
    setBackend(null);
    setStatus('checking');
    const detection = await detectBackend(nextUrl, 3500);
    if (!mountRef.current) return;
    setBackend(detection);
    setStatus(detection.online ? 'online' : 'offline');
    setError(detection.online ? '' : detection.error ?? 'The cloud server is not reachable.');
  }, []);

  const createCheckout = useCallback(async (plan: string, currency?: BillingCurrency) => {
    if (!readCloudSession()) throw new Error('Sign in to the cloud before starting a payment.');
    setCurrency(currency ?? 'inr');
    return cloudCreateCheckout(plan, currency ?? 'inr');
  }, []);

  const loadCatalog = useCallback(async (nextCurrency?: BillingCurrency) => {
    if (nextCurrency) setCurrency(nextCurrency);
    setLoadingCatalog(true);
    setCatalogError('');
    try {
      const [plansPayload, methodsPayload] = await Promise.all([
        cloudListPlans(currency),
        cloudListPaymentMethods(currency),
      ]);
      setPlans(plansPayload.plans);
      setMethods(methodsPayload.methods);
    } catch (cause) {
      setPlans(null);
      setMethods(null);
      setCatalogError(cause instanceof Error ? cause.message : 'Could not load plans.');
    } finally {
      setLoadingCatalog(false);
    }
  }, [currency]);

  const createIntent = useCallback(async (amountMinor: number, currency?: string) => {
    if (!readCloudSession()) throw new Error('Sign in to the cloud before starting a payment.');
    return cloudCreatePaymentIntent(amountMinor, currency);
  }, []);

  const billingPortal = useCallback(async () => {
    if (!readCloudSession()) throw new Error('Sign in to the cloud first.');
    return cloudBillingPortal();
  }, []);

  useEffect(() => {
    if (!session) return;
    void loadCatalog();
  }, [session, loadCatalog]);

  const value = useMemo<CloudSyncContextValue>(() => {
    return {
      status,
      backend,
      session,
      syncing,
      pending,
      lastSyncAt,
      error,
      apiUrl,
      checkBackend,
      changeApiUrl,
      cloudSignIn,
      cloudSignUp,
      cloudSignOut,
      syncNow,
      loadCatalog,
      createCheckout,
      createIntent,
      billingPortal,
      refreshPending,
      currency,
      plans,
      methods,
      loadingCatalog,
      catalogError,
    };
  }, [
    status,
    backend,
    session,
    syncing,
    pending,
    lastSyncAt,
    error,
    apiUrl,
    currency,
    plans,
    methods,
    loadingCatalog,
    catalogError,
    cloudSignOut,
    syncNow,
    loadCatalog,
    createCheckout,
    createIntent,
    billingPortal,
    refreshPending,
  ]);

  return <CloudSyncContext.Provider value={value}>{children}</CloudSyncContext.Provider>;
}

export function useCloudSync(): CloudSyncContextValue {
  const value = useContext(CloudSyncContext);
  if (!value) throw new Error('useCloudSync must be used inside CloudSyncProvider.');
  return value;
}
