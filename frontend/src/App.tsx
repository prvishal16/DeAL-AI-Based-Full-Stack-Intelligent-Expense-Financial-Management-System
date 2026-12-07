import { Component, lazy, Suspense, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import {
  BrowserRouter,
  Navigate,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import {
  ArrowRightLeft,
  ArrowUpRight,
  CalendarDays,
  Camera,
  ChartPie,
  ChevronDown,
  Copy,
  CreditCard,
  Crown,
  FileArchive,
  FileUp,
  FolderKanban,
  History,
  ImagePlus,
  LayoutDashboard,
  Lightbulb,
  ListOrdered,
  LockKeyhole,
  Menu,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Plus,
  ReceiptText,
  RefreshCcw,
  Repeat,
  Scale,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Tablet,
  Tags,
  Target,
  TrendingUp,
  Users,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import { SettingsProvider, useSettings } from './hooks/useSettings';
import { ToastProvider } from './hooks/useToast';
import { useOnline } from './hooks/useOnline';
import { CloudSyncProvider } from './hooks/useCloudSync';
import { AuthProvider, useAuth } from './auth/AuthProvider';
import { AppLock, useAppLock } from './components/AppLock';
import { QuickAddProvider, useQuickAdd } from './components/QuickAdd';
import { SyncStatus } from './components/SyncStatus';
import { Onboarding } from './components/Onboarding';
import { GlobalSearch } from './components/GlobalSearch';
import { Modal } from './components/ui';
import { APP_MARK, APP_NAME, APP_TAGLINE, RECEIPT_ACCEPT } from './lib/constants';
import { browserSummary, logClientError } from './lib/errorLog';
import type { ThemeMode } from './types';

const Scanner = lazy(() => import('./pages/Scanner'));
import Welcome from './pages/Welcome';
import SignIn from './pages/SignIn';
import SignUp from './pages/SignUp';
import ForgotPassword from './pages/ForgotPassword';
import Legal from './pages/Legal';
import Dashboard from './pages/Dashboard';
import Transactions from './pages/Transactions';
import Income from './pages/Income';
import Receipts from './pages/Receipts';
import ImportStatement from './pages/ImportStatement';
import Budgets from './pages/Budgets';
import Reports from './pages/Reports';
import Projects from './pages/Projects';
import ProjectDetail from './pages/ProjectDetail';
import NotFound from './pages/NotFound';
import Recurring from './pages/Recurring';
import Loans from './pages/Loans';
import Accounts from './pages/Accounts';
import Documents from './pages/Documents';
import SettingsPage from './pages/Settings';
import PlanPage from './pages/Plan';
import Insights from './pages/Insights';
import CashFlow from './pages/CashFlow';
import CalendarPage from './pages/CalendarPage';
import NetWorth from './pages/NetWorth';
import Household from './pages/Household';
import Remittances from './pages/Remittances';
import Planning from './pages/Planning';
import Categories from './pages/Categories';
import Subscriptions from './pages/Subscriptions';
import Activity from './pages/Activity';
import ShareTarget from './pages/ShareTarget';

type PreviewMode = 'auto' | 'mobile' | 'tablet' | 'desktop';

const PREVIEW_DEVICES: Record<Exclude<PreviewMode, 'auto'>, { width: number; height: number; label: string }> = {
  mobile: { width: 390, height: 844, label: 'Mobile' },
  tablet: { width: 820, height: 1180, label: 'Tablet' },
  desktop: { width: 1280, height: 800, label: 'Desktop' },
};

class RouteErrorBoundary extends Component<
  { children: ReactNode; route: string },
  { error: Error | null; copied: boolean }
> {
  state = { error: null as Error | null, copied: false };

  static getDerivedStateFromError(error: Error) {
    return { error, copied: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('DeAl route error', error, info);
    void logClientError({
      message: error.message,
      stack: `${error.stack ?? ''}\n\nComponent stack:${info.componentStack ?? ''}`,
      route: this.props.route,
      context: browserSummary(),
    });
  }

  copyDetails = async () => {
    const error = this.state.error;
    if (!error) return;
    const details = [
      `Route: ${this.props.route}`,
      `Browser: ${browserSummary()}`,
      `Message: ${error.message}`,
      `Stack:\n${error.stack ?? 'No stack available'}`,
      `Time: ${new Date().toISOString()}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(details);
      this.setState({ copied: true });
    } catch {
      this.setState({ copied: false });
    }
  };

  render() {
    if (this.state.error) {
      return (
        <section className="fatal-error" role="alert" aria-live="assertive">
          <span className="fatal-error-mark" aria-hidden="true">!</span>
          <h1>This page hit a problem</h1>
          <p>The rest of the app is still available and your saved data is safe. Retry this page, or go back home and keep working.</p>
          <div className="inline-actions fatal-error-actions">
            <button type="button" className="button button-primary" onClick={() => this.setState({ error: null, copied: false })}>
              <RefreshCcw size={16} /> Try again
            </button>
            <a className="button button-secondary" href="/">Go to Home</a>
            <button type="button" className="button button-ghost" onClick={() => void this.copyDetails()}>
              <Copy size={16} /> {this.state.copied ? 'Copied' : 'Copy error details'}
            </button>
          </div>
          <details className="fatal-error-details">
            <summary>Technical details</summary>
            <pre>{this.state.error.message}{this.state.error.stack ? `\n\n${this.state.error.stack}` : ''}</pre>
          </details>
        </section>
      );
    }
    return this.props.children;
  }
}

const NAV_GROUPS: {
  label: string;
  items: {
    to: string;
    label: string;
    icon: ReactNode;
    end?: boolean;
  }[];
}[] = [
  {
    label: 'Main',
    items: [
      { to: '/', label: 'Home', icon: <LayoutDashboard size={18} />, end: true },
      { to: '/transactions', label: 'Expenses', icon: <ListOrdered size={18} /> },
      { to: '/income', label: 'Income', icon: <TrendingUp size={18} /> },
      { to: '/reports', label: 'Reports', icon: <ChartPie size={18} /> },
    ],
  },
  {
    label: 'Planning',
    items: [
      { to: '/budgets', label: 'Budgets', icon: <Target size={18} /> },
      { to: '/recurring', label: 'Repeating bills', icon: <Repeat size={18} /> },
      { to: '/projects', label: 'Goals & projects', icon: <FolderKanban size={18} /> },
      { to: '/calendar', label: 'Calendar', icon: <CalendarDays size={18} /> },
    ],
  },
  {
    label: 'My money',
    items: [
      { to: '/accounts', label: 'Accounts', icon: <Wallet size={18} /> },
      { to: '/net-worth', label: 'Net worth', icon: <Scale size={18} /> },
      { to: '/loans', label: 'Loans & rent', icon: <CreditCard size={18} /> },
      { to: '/cash-flow', label: 'Cash flow', icon: <ArrowRightLeft size={18} /> },
    ],
  },
  {
    label: 'Tools',
    items: [
      { to: '/receipts', label: 'Receipt scanner', icon: <ReceiptText size={18} /> },
      { to: '/scanner', label: 'AI receipt scanner', icon: <Sparkles size={18} /> },
      { to: '/import', label: 'Add from bank PDF', icon: <FileUp size={18} /> },
      { to: '/insights', label: 'Insights', icon: <Lightbulb size={18} /> },
      { to: '/categories', label: 'Categories', icon: <Tags size={18} /> },
      { to: '/documents', label: 'Documents', icon: <FileArchive size={18} /> },
    ],
  },
  {
    label: 'Advanced',
    items: [
      { to: '/planning', label: 'Planning scenarios', icon: <Target size={18} /> },
      { to: '/remittances', label: 'Remittances', icon: <Send size={18} /> },
      { to: '/household', label: 'Household', icon: <Users size={18} /> },
      { to: '/subscriptions', label: 'Subscriptions', icon: <Sparkles size={18} /> },
      { to: '/activity', label: 'Activity & trash', icon: <History size={18} /> },
    ],
  },
];

const PAGE_TITLES: Record<string, string> = {
  '/': 'Home',
  '/transactions': 'Expenses',
  '/income': 'Income',
  '/receipts': 'Receipt scanner',
  '/scanner': 'AI receipt scanner',
  '/import': 'Add from bank PDF',
  '/budgets': 'Budgets',
  '/reports': 'Reports',
  '/projects': 'Goals & projects',
  '/recurring': 'Repeating bills',
  '/loans': 'Loans & rent',
  '/accounts': 'Accounts',
  '/net-worth': 'Net worth',
  '/cash-flow': 'Cash flow',
  '/insights': 'Insights',
  '/calendar': 'Calendar',
  '/subscriptions': 'Subscriptions',
  '/household': 'Household',
  '/remittances': 'Remittances',
  '/planning': 'Planning scenarios',
  '/categories': 'Categories',
  '/activity': 'Activity & trash',
  '/share-target': 'Shared item',
  '/documents': 'Documents',
  '/plan': 'Plan & upgrade',
  '/settings': 'Settings',
};

function pageTitle(pathname: string): string {
  if (pathname.startsWith('/projects/')) return 'Project details';
  return PAGE_TITLES[pathname] ?? APP_NAME;
}

function storedPreference<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return allowed.includes(value as T) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function storePreference(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Preferences still work for the current session when storage is blocked.
  }
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { settings } = useSettings();
  const { lock } = useAppLock();
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    try {
      return { Main: true, Planning: true, 'My money': true, Tools: true, Advanced: true, ...JSON.parse(localStorage.getItem('kk-nav-groups') ?? '{}') };
    } catch {
      return { Main: true, Planning: true, 'My money': true, Tools: true, Advanced: true };
    }
  });

  function toggleGroup(label: string) {
    setOpenGroups(current => {
      const next = { ...current, [label]: !current[label] };
      storePreference('kk-nav-groups', JSON.stringify(next));
      return next;
    });
  }

  return (
    <>
      <div className="sidebar-brand">
        <div className="brand-mark" aria-hidden="true">{APP_MARK}</div>
        <div className="brand-copy">
          <strong>{APP_NAME}</strong>
          <span>{APP_TAGLINE}</span>
        </div>
      </div>
      <nav className="sidebar-nav" aria-label="Main navigation">
        {NAV_GROUPS.map((group) => {
          const open = openGroups[group.label] !== false;
          return (
            <div className={`nav-group ${open ? 'open' : ''}`} key={group.label}>
              <button type="button" className="nav-group-toggle" aria-expanded={open} onClick={() => toggleGroup(group.label)}>
                <span>{group.label}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {open ? <div className="nav-group-items">
                  {group.items.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      onClick={onNavigate}
                      title={item.label}
                      className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                    >
                      <span className="nav-icon">{item.icon}</span>
                      <span className="nav-label">{item.label}</span>
                    </NavLink>
                  ))}
                </div> : null}
            </div>
          );
        })}
      </nav>
      <div className="sidebar-footer">
        <NavLink to="/plan" onClick={onNavigate} className={({ isActive }) => (isActive ? 'nav-link sidebar-plan-link active' : 'nav-link sidebar-plan-link')}>
          <span className="nav-icon"><Crown size={18} /></span>
          <span className="nav-label">Plan</span>
        </NavLink>
        <NavLink to="/settings" onClick={onNavigate} className={({ isActive }) => (isActive ? 'nav-link sidebar-settings-link active' : 'nav-link sidebar-settings-link')}>
          <span className="nav-icon"><Settings size={18} /></span>
          <span className="nav-label">Settings</span>
        </NavLink>
        <SyncStatus />
        <div className="sidebar-actions">
          {settings.pinHash ? (
            <button type="button" className="icon-button" aria-label="Lock app now" onClick={lock}>
              <LockKeyhole size={17} />
            </button>
          ) : null}
          <span className="version">v1.0</span>
        </div>
      </div>
    </>
  );
}

function QuickActionsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { open: openQuickAdd } = useQuickAdd();
  const navigate = useNavigate();
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);

  function run(action: () => void) {
    onClose();
    action();
  }

  function scan(file: File | undefined) {
    if (!file) return;
    run(() => navigate('/receipts', { state: { scanFile: file } }));
  }

  return (
    <Modal open={open} onClose={onClose} title="Add" size="md" className="add-sheet">
      <div className="add-sheet-options">
        <button type="button" className="add-option add-option-primary" onClick={() => cameraInput.current?.click()}>
          <span className="add-option-icon"><Camera size={24} /></span>
          <span><strong>Take photo</strong><small>Capture a receipt with your camera</small></span>
        </button>
        <button type="button" className="add-option" onClick={() => galleryInput.current?.click()}>
          <span className="add-option-icon"><ImagePlus size={24} /></span>
          <span><strong>Choose from gallery</strong><small>Select a receipt photo already on this device</small></span>
        </button>
        <button type="button" className="add-option" onClick={() => run(() => navigate('/import'))}>
          <span className="add-option-icon"><FileUp size={24} /></span>
          <span><strong>Add from bank PDF</strong><small>Import a statement from your bank</small></span>
        </button>
        <button type="button" className="add-option" onClick={() => run(() => openQuickAdd({ type: 'expense' }))}>
          <span className="add-option-icon"><PenLine size={24} /></span>
          <span><strong>Add expense manually</strong><small>Enter products, VAT, splits or a recurring payment</small></span>
        </button>
        <button type="button" className="add-option" onClick={() => run(() => openQuickAdd({ type: 'income' }))}>
          <span className="add-option-icon"><ArrowUpRight size={24} /></span>
          <span><strong>Add income</strong><small>Salary, refunds, gifts or money from a friend</small></span>
        </button>
        <button type="button" className="add-option" onClick={() => run(() => openQuickAdd({ type: 'transfer' }))}>
          <span className="add-option-icon"><ArrowRightLeft size={24} /></span>
          <span><strong>Move money</strong><small>Move money between your accounts or pay a loan</small></span>
        </button>
      </div>
      <input
        ref={cameraInput}
        type="file"
        accept={RECEIPT_ACCEPT}
        capture="environment"
        hidden
        onChange={(event) => {
          scan(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <input
        ref={galleryInput}
        type="file"
        accept={RECEIPT_ACCEPT}
        hidden
        onChange={(event) => {
          scan(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <p className="privacy-note">Receipt photos are read on this device. DeAl does not upload them unless you explicitly export a backup.</p>
    </Modal>
  );
}

function PreviewFrame({ mode, path, onChange, onClose }: {
  mode: Exclude<PreviewMode, 'auto'>;
  path: string;
  onChange: (mode: PreviewMode) => void;
  onClose: () => void;
}) {
  const device = PREVIEW_DEVICES[mode];
  const [rotated, setRotated] = useState(false);
  const [zoom, setZoom] = useState(100);
  const width = rotated ? device.height : device.width;
  const height = rotated ? device.width : device.height;
  const scale = zoom / 100;

  return (
    <div className="device-preview-host">
      <header className="device-preview-toolbar">
        <div className="device-preview-brand">
          <span className="brand-mark" aria-hidden="true">{APP_MARK}</span>
          <strong>{APP_NAME}</strong>
          <span>Device preview</span>
        </div>
        <div className="segmented-control device-preview-modes" role="group" aria-label="Preview device">
          {(['auto', 'mobile', 'tablet', 'desktop'] as const).map(option => (
            <button key={option} type="button" className={mode === option ? 'active' : ''} aria-pressed={mode === option} onClick={() => onChange(option)}>
              {option === 'auto' ? 'Auto' : PREVIEW_DEVICES[option].label}
            </button>
          ))}
        </div>
        <div className="device-preview-actions">
          <button type="button" className="button button-ghost button-small" onClick={() => setRotated(value => !value)}>Rotate</button>
          <button type="button" className="button button-ghost button-small" onClick={() => setZoom(value => value === 100 ? 75 : 100)}>{zoom}%</button>
          <button type="button" className="icon-button" aria-label="Close preview" onClick={onClose}><X size={18} /></button>
        </div>
      </header>
      <div className="device-preview-stage">
        <div className="device-preview-frame" style={{ width: width * scale, height: height * scale }}>
          <iframe
            title={`${device.label} preview`}
            src={path}
            style={{ width, height, transform: `scale(${scale})` }}
          />
        </div>
      </div>
    </div>
  );
}

function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [quickActionsOpen, setQuickActionsOpen] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('kk-sidebar-collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [preview, setPreview] = useState<PreviewMode>(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 900) return 'auto';
    return storedPreference('kk-preview', ['auto', 'mobile', 'tablet', 'desktop'] as const, 'auto');
  });
  const location = useLocation();
  const online = useOnline();
  const { settings, setTheme } = useSettings();
  const [dbStatus, setDbStatus] = useState<{ type: string; detail: string } | null>(null);
  const isEmbedded = typeof window !== 'undefined' && window.self !== window.top;
  const effectivePreview: PreviewMode = isEmbedded ? 'auto' : preview;

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ type: string; detail: string }>).detail;
      if (detail?.type === 'blocked' || detail?.type === 'failed') setDbStatus(detail);
    };
    window.addEventListener('deal-db-status', handler);
    return () => window.removeEventListener('deal-db-status', handler);
  }, []);

  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      if (/ResizeObserver loop/i.test(event.message)) return;
      void logClientError({
        message: event.message || 'Unknown window error',
        stack: event.error instanceof Error ? event.error.stack : undefined,
        route: location.pathname,
        context: `${browserSummary()} · ${event.filename || 'unknown'}:${event.lineno ?? 0}`,
      });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason instanceof Error ? event.reason : new Error(String(event.reason ?? 'Unhandled rejection'));
      void logClientError({
        message: reason.message,
        stack: reason.stack,
        route: location.pathname,
        context: `${browserSummary()} · unhandled promise rejection`,
      });
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, [location.pathname]);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (isEmbedded) return;
    if (window.innerWidth >= 900) storePreference('kk-preview', preview);
  }, [preview, isEmbedded]);

  useEffect(() => {
    storePreference('kk-sidebar-collapsed', collapsed ? '1' : '0');
  }, [collapsed]);

  useEffect(() => {
    document.body.classList.toggle('nav-open', mobileOpen);
    return () => document.body.classList.remove('nav-open');
  }, [mobileOpen]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setGlobalSearchOpen(true);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const themeIcon = settings.theme === 'light'
    ? <Sun size={17} />
    : settings.theme === 'dark'
      ? <Moon size={17} />
      : <Monitor size={17} />;
  const previewIcon = effectivePreview === 'mobile'
    ? <Smartphone size={17} />
    : effectivePreview === 'tablet'
      ? <Tablet size={17} />
      : effectivePreview === 'desktop'
        ? <Monitor size={17} />
        : <LayoutDashboard size={17} />;

  if (effectivePreview !== 'auto') {
    return (
      <PreviewFrame
        mode={effectivePreview}
        path={`${location.pathname}${location.search}`}
        onChange={setPreview}
        onClose={() => setPreview('auto')}
      />
    );
  }

  return (
    <div className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''}`}>
      <a href="#main-content" className="skip-link">Skip to content</a>
      {!online ? (
        <div className="offline-banner" role="status">
          <WifiOff size={15} aria-hidden="true" />
          You are offline. Adding transactions, budgets and local reports still work; online exchange rates are unavailable.
        </div>
      ) : null}
      {dbStatus ? (
        <div className="app-alert" role="alert">
          <ShieldCheck size={16} aria-hidden="true" />
          <span>
            {dbStatus.type === 'blocked'
              ? 'Your database needs to finish updating. Close other DeAl tabs and retry; your saved data is safe.'
              : 'The local database was interrupted. Retry to reopen it safely.'}
          </span>
          <button type="button" className="button button-secondary button-small" onClick={() => window.location.reload()}>
            Retry
          </button>
        </div>
      ) : null}

      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`} aria-label="Sidebar">
        <div className="sidebar-mobile-head">
          <span>Navigation</span>
          <button type="button" className="icon-button" aria-label="Close navigation" onClick={() => setMobileOpen(false)}>
            <X size={18} />
          </button>
        </div>
        <SidebarContent onNavigate={() => setMobileOpen(false)} />
      </aside>
      {mobileOpen ? (
        <button
          type="button"
          className="sidebar-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
        />
      ) : null}

      <div className="app-main">
        <header className="topbar">
          <div className="topbar-leading">
            <button
              type="button"
              className="icon-button desktop-sidebar-toggle"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => setCollapsed((value) => !value)}
            >
              {collapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}
            </button>
            <button
              type="button"
              className="icon-button mobile-menu-button"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={20} />
            </button>
            <div className="topbar-title">
              <span className="mobile-only brand-inline">{APP_NAME}</span>
              <h2>{pageTitle(location.pathname)}</h2>
            </div>
          </div>

          <div className="topbar-actions">
            {!online ? <span className="offline-chip">Offline</span> : null}
            <button type="button" className="icon-button global-search-trigger" aria-label="Search" title="Search (Ctrl K)" onClick={() => setGlobalSearchOpen(true)}>
              <Search size={18} />
            </button>
            <label className="icon-select" title={`Theme: ${settings.theme}`}>
              {themeIcon}
              <select
                aria-label="Theme"
                value={settings.theme}
                onChange={(event) => void setTheme(event.target.value as ThemeMode)}
              >
                <option value="system">System theme</option>
                <option value="light">Light theme</option>
                <option value="dark">Dark theme</option>
              </select>
            </label>
            {!isEmbedded ? <label className="icon-select" title={`Device preview: ${effectivePreview}`}>
              {previewIcon}
              <select
                aria-label="Device preview"
                value={preview}
                onChange={(event) => setPreview(event.target.value as PreviewMode)}
              >
                <option value="auto">Automatic preview</option>
                <option value="mobile">Mobile preview</option>
                <option value="tablet">Tablet preview</option>
                <option value="desktop">Desktop preview</option>
              </select>
            </label> : null}
            <button
              type="button"
              className="button button-primary button-small desktop-quick-add"
              onClick={() => setQuickActionsOpen(true)}
            >
              <Plus size={16} />
              Add
            </button>
          </div>
        </header>

        <main id="main-content" className="content" tabIndex={-1}>
          <RouteErrorBoundary route={location.pathname} key={location.pathname}>
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/transactions" element={<Transactions />} />
              <Route path="/income" element={<Income />} />
              <Route path="/receipts" element={<Receipts />} />
              <Route path="/scanner" element={<Suspense fallback={<div className="page-loading">Preparing the on-device OCR engine…</div>}><Scanner /></Suspense>} />
              <Route path="/import" element={<ImportStatement />} />
              <Route path="/budgets" element={<Budgets />} />
              <Route path="/reports" element={<Reports />} />
              <Route path="/projects" element={<Projects />} />
              <Route path="/projects/:id" element={<ProjectDetail />} />
              <Route path="/recurring" element={<Recurring />} />
              <Route path="/loans" element={<Loans />} />
              <Route path="/accounts" element={<Accounts />} />
              <Route path="/documents" element={<Documents />} />
              <Route path="/plan" element={<PlanPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/insights" element={<Insights />} />
              <Route path="/cash-flow" element={<CashFlow />} />
              <Route path="/net-worth" element={<NetWorth />} />
              <Route path="/calendar" element={<CalendarPage />} />
              <Route path="/household" element={<Household />} />
              <Route path="/remittances" element={<Remittances />} />
              <Route path="/planning" element={<Planning />} />
              <Route path="/categories" element={<Categories />} />
              <Route path="/subscriptions" element={<Subscriptions />} />
              <Route path="/activity" element={<Activity />} />
              <Route path="/share-target" element={<ShareTarget />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </RouteErrorBoundary>
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Mobile navigation">
        <NavLink to="/transactions" className={({ isActive }) => (isActive ? 'active' : '')}>
          <ListOrdered size={20} />
          <span>Expenses</span>
        </NavLink>
        <NavLink to="/reports" className={({ isActive }) => (isActive ? 'active' : '')}>
          <ChartPie size={20} />
          <span>Reports</span>
        </NavLink>
        <button
          type="button"
          className="bottom-add"
          aria-label="Open quick add actions"
          onClick={() => setQuickActionsOpen(true)}
        >
          <Plus size={24} />
        </button>
        <NavLink to="/income" className={({ isActive }) => (isActive ? 'active' : '')}>
          <TrendingUp size={20} />
          <span>Income</span>
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => (isActive ? 'active' : '')}>
          <Settings size={20} />
          <span>Settings</span>
        </NavLink>
      </nav>

      <QuickActionsModal open={quickActionsOpen} onClose={() => setQuickActionsOpen(false)} />
      <GlobalSearch open={globalSearchOpen} onClose={() => setGlobalSearchOpen(false)} />
      <Onboarding />
    </div>
  );
}

function ProtectedApp() {
  return (
    <SettingsProvider>
      <ToastProvider>
        <CloudSyncProvider>
          <AppLock>
            <QuickAddProvider>
              <AppShell />
              <div className="mobile-quick-add-spacer" />
            </QuickAddProvider>
          </AppLock>
        </CloudSyncProvider>
      </ToastProvider>
    </SettingsProvider>
  );
}

function AppRoutes() {
  const { status } = useAuth();
  return (
    <Routes>
      <Route path="/welcome" element={<Welcome />} />
      <Route path="/sign-in" element={<SignIn />} />
      <Route path="/sign-up" element={<SignUp />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/privacy" element={<Legal />} />
      <Route path="/terms" element={<Legal />} />
      <Route
        path="/*"
        element={status === 'signed-out' ? <Navigate to="/welcome" replace /> : <ProtectedApp />}
      />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}
