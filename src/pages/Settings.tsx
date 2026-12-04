import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, Archive, Check, Cloud, CloudDownload, DatabaseBackup, Download, HardDrive, Info, KeyRound, LockKeyhole, LogOut, Monitor, Moon, Palette, Pencil, Plus, RefreshCw, RotateCcw, Save, Share2, ShieldCheck, Smartphone, Sparkles, Sun, Tags, Trash2, Upload, User } from 'lucide-react';
import { db } from '../db/db';
import { useAuth } from '../auth/AuthProvider';
import { AuthError, changePassword, deleteAccount, regenerateRecoveryCodes, updateUserName } from '../auth/service';
import { passwordProblem } from '../auth/crypto';
import type { Category, CategoryType, ThemeMode } from '../types';
import { CATEGORY_ICON_OPTIONS, CURRENCIES, PAYMENT_METHODS } from '../lib/constants';
import { formatDate, formatDateTime, nowTimestamp, todayISO } from '../lib/dates';
import { formatMoney } from '../lib/money';
import { OCR_LANGUAGES, sanitizeOcrLanguages } from '../lib/language';
import { AI_PROVIDERS, clearAiScanKey, readAiScanSettings, saveAiScanSettings, type AiScanSettings } from '../lib/aiScan';
import { createBackupBlob, parseBackupFile, restoreBackupData, type BackupPayload, type RestoreMode } from '../lib/backup';
import { hashPin, randomSalt, verifyPin } from '../lib/security';
import { moveToTrash, recordAudit, uid } from '../lib/actions';
import { downloadBlob } from '../lib/csv';
import { useSettings } from '../hooks/useSettings';
import { useAppLock } from '../components/AppLock';
import { useInstallPrompt, useOnline } from '../hooks/useOnline';
import { useToast } from '../hooks/useToast';
import { DynamicIcon } from '../components/Icon';
import { Badge, EmptyState, Field, Modal, PageHeader, SectionCard } from '../components/ui';
import { RecoveryCodes } from '../components/RecoveryCodes';
import { CloudSettings } from '../components/CloudSettings';
type SettingsTab = 'general' | 'cloud' | 'account' | 'rates' | 'categories' | 'backup' | 'security' | 'data';
const TABS: {
  value: SettingsTab;
  label: string;
  icon: typeof User;
}[] = [{
  value: 'general',
  label: "General",
  icon: User
}, {
  value: 'cloud',
  label: "Cloud sync",
  icon: Cloud
}, {
  value: 'account',
  label: "Account",
  icon: KeyRound
}, {
  value: 'rates',
  label: "Exchange rates",
  icon: RefreshCw
}, {
  value: 'categories',
  label: "Categories",
  icon: Tags
}, {
  value: 'backup',
  label: "Backup",
  icon: DatabaseBackup
}, {
  value: 'security',
  label: "Security",
  icon: ShieldCheck
}, {
  value: 'data',
  label: "Data & app",
  icon: HardDrive
}];
const CATEGORY_COLORS = ['#2f9e44', '#e8590c', '#f08c00', '#1c7ed6', '#0ca678', '#e03131', '#9c36b5', '#d6336c', '#7048e8', '#1098ad', '#495057', '#868e96'];
const FRANKFURTER_CODES = new Set(['INR', 'USD', 'GBP', 'CHF', 'PLN', 'CZK', 'DKK', 'SEK', 'NOK', 'TRY']);
const TIME_ZONES = [
  { value: 'Europe/Berlin', label: 'Berlin · Central European Time' },
  { value: 'Europe/London', label: 'London · Greenwich Mean Time' },
  { value: 'Europe/Paris', label: 'Paris · Central European Time' },
  { value: 'America/New_York', label: 'New York · Eastern Time' },
  { value: 'America/Los_Angeles', label: 'Los Angeles · Pacific Time' },
  { value: 'Asia/Kolkata', label: 'Kolkata · India Standard Time' },
  { value: 'Asia/Dubai', label: 'Dubai · Gulf Standard Time' },
  { value: 'Asia/Kathmandu', label: 'Kathmandu · Nepal Time' },
  { value: 'UTC', label: 'UTC' },
];
interface CategoryFormState {
  id?: string;
  name: string;
  type: CategoryType;
  group: string;
  icon: string;
  color: string;
  keywords: string;
  archived: boolean;
}
function emptyCategoryForm(type: CategoryType = 'expense'): CategoryFormState {
  return {
    id: undefined,
    name: '',
    type,
    group: type === 'income' ? "Income" : "Everyday",
    icon: type === 'income' ? 'Wallet' : 'MoreHorizontal',
    color: type === 'income' ? '#2b8a3e' : '#1971c2',
    keywords: '',
    archived: false
  };
}
function categoryFormFrom(category: Category): CategoryFormState {
  return {
    id: category.id,
    name: category.name,
    type: category.type,
    group: category.group,
    icon: category.icon,
    color: category.color,
    keywords: category.keywords.join(', '),
    archived: category.archived
  };
}
function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
export default function SettingsPage() {
  const {
    settings,
    update,
    setTheme
  } = useSettings();
  const {
    notify
  } = useToast();
  const {
    lock
  } = useAppLock();
  const {
    session,
    status: authStatus,
    signOutNow
  } = useAuth();
  const online = useOnline();
  const {
    canInstall,
    installed,
    install
  } = useInstallPrompt();
  const accounts = useLiveQuery(() => db.accounts.filter(account => !account.archived).toArray(), []);
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const rateRows = useLiveQuery(() => db.rates.toArray(), []);
  const documents = useLiveQuery(() => db.documents.toArray(), []);
  const budgets = useLiveQuery(() => db.budgets.toArray(), []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const [tab, setTab] = useState<SettingsTab>('general');
  const [displayName, setDisplayName] = useState(settings.displayName ?? '');
  const [secondaryCurrency, setSecondaryCurrency] = useState(settings.secondaryCurrency);
  const [extraCurrencies, setExtraCurrencies] = useState<string[]>(settings.extraCurrencies);
  const [defaultAccountId, setDefaultAccountId] = useState(settings.defaultAccountId ?? '');
  const [reminderDays, setReminderDays] = useState(String(settings.backupReminderDays));
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [customPaymentMethod, setCustomPaymentMethod] = useState('');
  const autoSaveReady = useRef(false);
  const [rateDrafts, setRateDrafts] = useState<Record<string, string>>({});
  const [rateSource, setRateSource] = useState<'manual' | 'api'>('manual');
  const [fetchingRates, setFetchingRates] = useState(false);
  const [categoryType, setCategoryType] = useState<CategoryType>('expense');
  const [showArchived, setShowArchived] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [categoryForm, setCategoryForm] = useState<CategoryFormState>(emptyCategoryForm());
  const [categoryError, setCategoryError] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [backupPassword, setBackupPassword] = useState('');
  const [backupPasswordConfirm, setBackupPasswordConfirm] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [importMode, setImportMode] = useState<RestoreMode>('merge');
  const [importPassword, setImportPassword] = useState('');
  const [pendingBackup, setPendingBackup] = useState<BackupPayload | null>(null);
  const [importing, setImporting] = useState(false);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinSaving, setPinSaving] = useState(false);
  const [storage, setStorage] = useState<{
    usage: number;
    quota: number;
  } | null>(null);
  const [dangerText, setDangerText] = useState('');
  const [dangerMode, setDangerMode] = useState<'transactions' | 'all' | null>(null);
  const [accountName, setAccountName] = useState(session?.name ?? '');
  const [accountCurrentPassword, setAccountCurrentPassword] = useState('');
  const [accountNewPassword, setAccountNewPassword] = useState('');
  const [accountConfirmPassword, setAccountConfirmPassword] = useState('');
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountError, setAccountError] = useState('');
  const [newRecoveryCodes, setNewRecoveryCodes] = useState<string[]>([]);
  const [recoveryModalOpen, setRecoveryModalOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const [ai, setAi] = useState<AiScanSettings>(() => readAiScanSettings());
  const [aiKeyDraft, setAiKeyDraft] = useState('');
  const [aiBusy, setAiBusy] = useState(false);

  async function saveAiOptions() {
    setAiBusy(true);
    try {
      const saved = await saveAiScanSettings({
        enabled: ai.enabled,
        provider: ai.provider,
        model: ai.model,
        apiKey: aiKeyDraft,
      });
      setAi(saved);
      setAiKeyDraft('');
      notify('AI scanning options saved.', 'success');
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'The AI options could not be saved.', 'error');
    } finally {
      setAiBusy(false);
    }
  }

  function removeAiKey() {
    setAi(clearAiScanKey());
    setAiKeyDraft('');
    notify('The AI API key was removed from this device.', 'success');
  }

  async function saveAccountProfile() {
    if (!session) return;
    setAccountError('');
    setAccountBusy(true);
    try {
      await updateUserName(session.userId, accountName);
      notify('Account name updated.', 'success');
    } catch (cause) {
      setAccountError(cause instanceof Error ? cause.message : 'Could not update the account.');
    } finally {
      setAccountBusy(false);
    }
  }

  async function saveAccountPassword() {
    if (!session) return;
    setAccountError('');
    const problem = passwordProblem(accountNewPassword);
    if (problem) {
      setAccountError(problem);
      return;
    }
    if (accountNewPassword !== accountConfirmPassword) {
      setAccountError('The new passwords do not match.');
      return;
    }
    setAccountBusy(true);
    try {
      await changePassword(session.userId, accountCurrentPassword, accountNewPassword);
      setAccountCurrentPassword('');
      setAccountNewPassword('');
      setAccountConfirmPassword('');
      notify('Password updated.', 'success');
    } catch (cause) {
      setAccountError(cause instanceof AuthError ? cause.message : 'Could not update the password.');
    } finally {
      setAccountBusy(false);
    }
  }

  async function generateNewRecoveryCodes() {
    if (!session) return;
    setAccountError('');
    setAccountBusy(true);
    try {
      const codes = await regenerateRecoveryCodes(session.userId, accountCurrentPassword);
      setNewRecoveryCodes(codes);
      setRecoveryModalOpen(true);
      setAccountCurrentPassword('');
    } catch (cause) {
      setAccountError(cause instanceof AuthError ? cause.message : 'Could not create new codes.');
    } finally {
      setAccountBusy(false);
    }
  }

  async function removeAccount() {
    if (!session || deleteText !== 'DELETE') return;
    setAccountBusy(true);
    try {
      await deleteAccount(session.userId);
      window.location.assign('/welcome');
    } catch {
      setAccountError('The account could not be deleted.');
      setAccountBusy(false);
    }
  }

  useEffect(() => {
    setDisplayName(settings.displayName ?? '');
    setSecondaryCurrency(settings.secondaryCurrency);
    setExtraCurrencies(current => (
      current.length === settings.extraCurrencies.length
      && current.every((entry, index) => entry === settings.extraCurrencies[index])
        ? current
        : settings.extraCurrencies
    ));
    setDefaultAccountId(settings.defaultAccountId ?? '');
    setReminderDays(String(settings.backupReminderDays));
    autoSaveReady.current = true;
  }, [settings.displayName, settings.secondaryCurrency, settings.extraCurrencies, settings.defaultAccountId, settings.backupReminderDays]);
  useEffect(() => {
    if (!autoSaveReady.current) return;
    const normalized = {
      displayName: displayName.trim() || undefined,
      secondaryCurrency,
      extraCurrencies: extraCurrencies.filter(currency => currency !== secondaryCurrency),
      defaultAccountId: defaultAccountId || undefined,
      backupReminderDays: Math.max(1, Math.min(365, Number(reminderDays) || 14)),
    };
    const unchanged = normalized.displayName === settings.displayName
      && normalized.secondaryCurrency === settings.secondaryCurrency
      && normalized.defaultAccountId === settings.defaultAccountId
      && normalized.backupReminderDays === settings.backupReminderDays
      && normalized.extraCurrencies.length === settings.extraCurrencies.length
      && normalized.extraCurrencies.every((entry, index) => entry === settings.extraCurrencies[index]);
    if (unchanged) return;
    setAutoSaveStatus('saving');
    const timer = window.setTimeout(() => {
      void update(normalized).then(() => {
        setAutoSaveStatus('saved');
        notify('Settings saved automatically.', 'success');
      }).catch((saveError: unknown) => {
        setAutoSaveStatus('idle');
        notify(saveError instanceof Error ? saveError.message : 'Settings could not be saved.', 'error');
      });
    }, 550);
    return () => window.clearTimeout(timer);
  }, [displayName, secondaryCurrency, extraCurrencies, defaultAccountId, reminderDays]);
  useEffect(() => {
    if (!rateRows) return;
    const next: Record<string, string> = {};
    for (const currency of CURRENCIES) {
      if (currency.code === 'EUR') continue;
      const row = rateRows.find(entry => entry.currency === currency.code);
      next[currency.code] = row ? String(row.rate) : '';
    }
    setRateDrafts(next);
  }, [rateRows]);
  useEffect(() => {
    if (!navigator.storage?.estimate) return;
    navigator.storage.estimate().then(estimate => {
      setStorage({
        usage: estimate.usage ?? 0,
        quota: estimate.quota ?? 0
      });
    }).catch(() => undefined);
  }, [documents, transactions]);
  const filteredCategories = useMemo(() => (categories ?? []).filter(category => category.type === categoryType && (showArchived || !category.archived)).sort((a, b) => a.group.localeCompare(b.group, 'en') || a.name.localeCompare(b.name, 'en')), [categories, categoryType, showArchived]);

  function toggleExtraCurrency(code: string) {
    setExtraCurrencies(current => current.includes(code) ? current.filter(entry => entry !== code) : [...current, code]);
  }
  function toggleOcrLanguage(code: string) {
    const current = sanitizeOcrLanguages(settings.ocrLanguages);
    const next = current.includes(code)
      ? current.filter(entry => entry !== code)
      : [...current, code];
    if (next.length === 0) return;
    void update({ ocrLanguages: next });
  }
  async function saveRates(source: 'manual' | 'api' = rateSource, overrides?: Record<string, string>) {
    const drafts = overrides ?? rateDrafts;
    const timestamp = nowTimestamp();
    const rows = [];
    for (const [currency, text] of Object.entries(drafts)) {
      if (currency === 'EUR' || !text.trim()) continue;
      const value = Number(text.replace(',', '.'));
      if (!Number.isFinite(value) || value <= 0) continue;
      const existing = rateRows?.find(row => row.currency === currency);
      rows.push({
        currency,
        rate: value,
        updatedAt: timestamp,
        source
      });
      if (!existing || existing.rate !== value) {
        await db.rateHistory.add({
          id: uid(),
          currency,
          rate: value,
          date: todayISO(),
          source,
          createdAt: timestamp
        });
      }
    }
    if (rows.length > 0) await db.rates.bulkPut(rows);
    const emptyExisting = (rateRows ?? []).filter(row => !drafts[row.currency]?.trim());
    if (emptyExisting.length > 0) await db.rates.bulkDelete(emptyExisting.map(row => row.currency));
    setRateSource('manual');
    notify(`${rows.length} exchange rate(s) saved.`, 'success');
  }
  async function fetchRates() {
    if (!online) {
      notify("An internet connection is required for online rates.", 'error');
      return;
    }
    setFetchingRates(true);
    try {
      const targets = CURRENCIES.map(currency => currency.code).filter(code => code !== 'EUR' && FRANKFURTER_CODES.has(code));
      const response = await fetch(`https://api.frankfurter.app/latest?from=EUR&to=${targets.join(',')}`);
      if (!response.ok) throw new Error(`Rate service responded with ${response.status}.`);
      const data = (await response.json()) as {
        rates?: Record<string, number>;
        date?: string;
      };
      if (!data.rates) throw new Error("Response without exchange rates.");
      const nextDrafts = {
        ...rateDrafts
      };
      for (const [currency, value] of Object.entries(data.rates)) {
        nextDrafts[currency] = new Intl.NumberFormat('de-DE', {
          maximumFractionDigits: 6,
          useGrouping: false
        }).format(value);
      }
      setRateDrafts(nextDrafts);
      setRateSource('api');
      await saveRates('api', nextDrafts);
      notify(`Rates from ${data.date ?? 'today'} loaded and saved.`, 'success');
    } catch (fetchError) {
      notify(fetchError instanceof Error ? fetchError.message : "Exchange rates could not be loaded.", 'error');
    } finally {
      setFetchingRates(false);
    }
  }
  function openCategoryCreate(type: CategoryType) {
    setCategoryError('');
    setCategoryForm(emptyCategoryForm(type));
    setCategoryOpen(true);
  }
  function openCategoryEdit(category: Category) {
    setCategoryError('');
    setCategoryForm(categoryFormFrom(category));
    setCategoryOpen(true);
  }
  async function saveCategory() {
    if (!categoryForm.name.trim()) return setCategoryError("Enter a name.");
    const duplicate = categories?.find(category => category.id !== categoryForm.id && category.type === categoryForm.type && category.name.trim().toLocaleLowerCase('en') === categoryForm.name.trim().toLocaleLowerCase('en'));
    if (duplicate) return setCategoryError("A category with this name already exists for this type.");
    const existing = categoryForm.id ? categories?.find(category => category.id === categoryForm.id) : undefined;
    const category: Category = {
      id: categoryForm.id ?? uid(),
      name: categoryForm.name.trim(),
      type: categoryForm.type,
      group: categoryForm.group.trim() || (categoryForm.type === 'income' ? "Income" : "Everyday"),
      icon: categoryForm.icon,
      color: categoryForm.color,
      keywords: categoryForm.keywords.split(',').map(keyword => keyword.trim()).filter(Boolean),
      archived: categoryForm.archived,
      isSeed: existing?.isSeed ?? false
    };
    await db.categories.put(category);
    setCategoryOpen(false);
    notify(existing ? "Category updated." : "Category created.", 'success');
  }
  async function toggleCategoryArchive(category: Category) {
    await db.categories.update(category.id, {
      archived: !category.archived
    });
    notify(category.archived ? "Category reactivated." : "Category archived.");
  }
  async function deleteCategory(category: Category) {
    const [txCount, budgetCount, recurringCount] = await Promise.all([db.transactions.where('categoryId').equals(category.id).count(), db.budgets.where('categoryId').equals(category.id).count(), db.recurring.where('categoryId').equals(category.id).count()]);
    if (txCount + budgetCount + recurringCount > 0) {
      window.alert(`This category is still in use (${txCount} transaction(s), ${budgetCount} budget(s), ${recurringCount} recurring payment(s)). Archive it instead.`);
      return;
    }
    if (!window.confirm(`Delete category “${category.name}”? It can be restored from Trash.`)) return;
    await moveToTrash('category', category.id, category.name, category);
    await db.categories.delete(category.id);
    await recordAudit('trash', category.id, 'delete', `Category moved to trash: ${category.name}`);
    notify("Category moved to trash.", 'success');
  }
  async function exportBackup(password?: string) {
    setBackupBusy(true);
    try {
      const {
        blob,
        filename
      } = await createBackupBlob(db, password);
      downloadBlob(blob, filename);
      await update({
        lastBackupAt: nowTimestamp()
      });
      notify(`Backup “${filename}” created.`, 'success');
      setPasswordOpen(false);
      setBackupPassword('');
      setBackupPasswordConfirm('');
    } catch (backupError) {
      notify(backupError instanceof Error ? backupError.message : "Backup failed.", 'error');
    } finally {
      setBackupBusy(false);
    }
  }
  async function shareBackup() {
    setBackupBusy(true);
    try {
      const { blob, filename } = await createBackupBlob(db);
      const file = new File([blob], filename, { type: blob.type || 'application/json' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'DeAl backup', text: 'Local DeAl backup file' });
        await update({ lastBackupAt: nowTimestamp() });
        notify('Backup shared.', 'success');
      } else {
        downloadBlob(blob, filename);
        await update({ lastBackupAt: nowTimestamp() });
        notify('Sharing files is not supported here, so the backup was downloaded instead.', 'success');
      }
    } catch (backupError) {
      if (backupError instanceof DOMException && backupError.name === 'AbortError') return;
      notify(backupError instanceof Error ? backupError.message : 'The backup could not be shared.', 'error');
    } finally {
      setBackupBusy(false);
    }
  }

  function startEncryptedBackup() {
    if (backupPassword.length < 6) {
      notify("The backup password must be at least 6 characters.", 'error');
      return;
    }
    if (backupPassword !== backupPasswordConfirm) {
      notify("Passwords do not match.", 'error');
      return;
    }
    void exportBackup(backupPassword);
  }
  async function pickBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const payload = await parseBackupFile(file, importPassword || undefined);
      setPendingBackup(payload);
      notify("Backup read. Review the summary, then restore it.");
    } catch (importError) {
      notify(importError instanceof Error ? importError.message : "The backup could not be read.", 'error');
    }
  }
  async function restore() {
    if (!pendingBackup) return;
    const counts = pendingBackup.data;
    if (importMode === 'replace' && !window.confirm(`All current data will be replaced by the backup (${counts.transactions.length} transactions, ${counts.accounts.length} accounts, ${counts.documents.length} documents). Continue?`)) return;
    setImporting(true);
    try {
      await restoreBackupData(pendingBackup, importMode);
      await update({
        lastBackupAt: nowTimestamp()
      });
      notify("Backup restored. The app will reload.", 'success');
      window.setTimeout(() => window.location.reload(), 900);
    } catch (restoreError) {
      notify(restoreError instanceof Error ? restoreError.message : "Restore failed.", 'error');
    } finally {
      setImporting(false);
    }
  }
  async function savePin() {
    setPinError('');
    if (!/^\d{4,12}$/.test(newPin)) return setPinError("The PIN must be 4 to 12 digits.");
    if (newPin !== confirmPin) return setPinError("PINs do not match.");
    if (settings.pinHash && settings.pinSalt) {
      const valid = await verifyPin(currentPin, settings.pinSalt, settings.pinHash);
      if (!valid) return setPinError("The current PIN is incorrect.");
    }
    setPinSaving(true);
    try {
      const salt = randomSalt();
      const hash = await hashPin(newPin, salt);
      await update({
        pinHash: hash,
        pinSalt: salt
      });
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      notify(settings.pinHash ? "PIN changed." : "PIN set up.", 'success');
    } catch (pinSaveError) {
      setPinError(pinSaveError instanceof Error ? pinSaveError.message : "The PIN could not be saved.");
    } finally {
      setPinSaving(false);
    }
  }
  async function removePin() {
    if (!settings.pinHash || !settings.pinSalt) return;
    setPinError('');
    const valid = await verifyPin(currentPin, settings.pinSalt, settings.pinHash);
    if (!valid) return setPinError("The current PIN is incorrect.");
    await update({
      pinHash: undefined,
      pinSalt: undefined
    });
    setCurrentPin('');
    notify("PIN protection removed.");
  }
  async function executeDanger() {
    if (dangerText !== (dangerMode === 'all' ? "DELETE" : 'TRANSACTIONS')) {
      notify("Confirmation text does not match.", 'error');
      return;
    }
    if (dangerMode === 'transactions') {
      await db.transaction('rw', db.transactions, db.documents, db.loans, db.recurring, async () => {
        await db.transactions.clear();
        await db.loans.toCollection().modify({
          paidInstallments: []
        });
        await db.recurring.toCollection().modify({
          lastPaidDate: undefined,
          lastTransactionId: undefined
        });
        await db.documents.toCollection().modify({
          transactionId: undefined
        });
      });
      setDangerMode(null);
      setDangerText('');
      notify("All transactions were deleted.", 'success');
    } else if (dangerMode === 'all') {
      try {
        sessionStorage.removeItem('kk-unlocked');
        localStorage.removeItem('kk-theme');
      } catch {

        // Storage can be blocked; database deletion still proceeds.
      }
      await db.delete();
      window.location.reload();
    }
  }
  const rateRowsMap = new Map((rateRows ?? []).map(row => [row.currency, row]));
  const expenseCount = (categories ?? []).filter(category => category.type === 'expense').length;
  const incomeCount = (categories ?? []).filter(category => category.type === 'income').length;
  return <div className="page settings-page">
      <PageHeader title="Settings" subtitle="Currency, categories, security and backups — all local and under your control." />
      

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {TABS.map(entry => {
          const Icon = entry.icon;
          return <button key={entry.value} type="button" className={tab === entry.value ? 'active' : ''} onClick={() => setTab(entry.value)} aria-current={tab === entry.value ? 'page' : undefined}>
                
                <Icon size={17} /> {entry.label}
              </button>;
        })}
        </nav>

        <div className="settings-content">
          {tab === 'cloud' ? <CloudSettings /> : null}

          {tab === 'general' ? <>
              <SectionCard title="Profile & display" subtitle="App name and design">
                <div className="form-grid form-grid-2">
                  <Field label="Display name (optional)" htmlFor="settings-name" hint="Appears on the dashboard.">
                    <input id="settings-name" value={displayName} onChange={event => setDisplayName(event.target.value)} placeholder="e.g. Alex" />
                  </Field>
                  <div className="field">
                    <span className="field-label">Design</span>
                    <div className="theme-picker">
                      {([['system', "System", Monitor], ['light', "Light", Sun], ['dark', "Dark", Moon]] as [ThemeMode, string, typeof Sun][]).map(([value, label, Icon]) => <button key={value} type="button" className={settings.theme === value ? 'active' : ''} onClick={() => void setTheme(value)}>
                      
                          <Icon size={16} /> {label}
                        </button>)}
                    </div>
                  </div>
                  <Field label="Secondary currency" htmlFor="settings-secondary" hint="For comparison displays; the base stays euro.">
                    <select id="settings-secondary" value={secondaryCurrency} onChange={event => setSecondaryCurrency(event.target.value)}>
                      {CURRENCIES.filter(currency => currency.code !== 'EUR').map(currency => <option key={currency.code} value={currency.code}>{currency.code} – {currency.label}</option>)}
                    </select>
                  </Field>
                  <Field label="Default account" htmlFor="settings-default-account">
                    <select id="settings-default-account" value={defaultAccountId} onChange={event => setDefaultAccountId(event.target.value)}>
                      <option value="">First available account</option>
                      {accounts?.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
                    </select>
                  </Field>
                  <Field label="Backup reminder (days)" htmlFor="settings-reminder" hint="The reminder appears on the dashboard.">
                    <input id="settings-reminder" inputMode="numeric" value={reminderDays} onChange={event => setReminderDays(event.target.value.replace(/\D/g, ''))} />
                  </Field>
                  <label className="checkbox-field field-full">
                    <input type="checkbox" checked={settings.autoPostRecurring} onChange={event => void update({
                  autoPostRecurring: event.target.checked
                })} />
                    <span>Automatically post due recurring payments at startup (only marked items)</span>
                  </label>
                </div>
              </SectionCard>

              <SectionCard title="Formatting & document recognition" subtitle="Display preferences and languages used by the on-device OCR engine">
                <div className="form-grid form-grid-2">
                  <Field label="Currency display" htmlFor="settings-currency-format" hint={`Example: ${formatMoney(123456)}`}>
                    <select id="settings-currency-format" value={settings.currencyFormat} onChange={event => void update({
                      currencyFormat: event.target.value === 'international' ? 'international' : 'locale'
                    })}>
                      <option value="locale">Local format (1.234,56 €)</option>
                      <option value="international">International format (€1,234.56)</option>
                    </select>
                  </Field>
                  <Field label="Date format" htmlFor="settings-date-format" hint={`Preview: ${formatDate(todayISO())}`}>
                    <select id="settings-date-format" value={settings.dateFormat} onChange={event => void update({
                      dateFormat: event.target.value as 'locale' | 'dmy' | 'mdy' | 'iso'
                    })}>
                      <option value="locale">Local (29 Oct 2026)</option>
                      <option value="dmy">Day first (29/10/2026)</option>
                      <option value="mdy">Month first (10/29/2026)</option>
                      <option value="iso">ISO (2026-10-29)</option>
                    </select>
                  </Field>
                  <Field label="Week starts on" htmlFor="settings-week-start">
                    <select id="settings-week-start" value={settings.weekStartsOn} onChange={event => void update({
                      weekStartsOn: event.target.value === 'sunday' ? 'sunday' : 'monday'
                    })}>
                      <option value="monday">Monday</option>
                      <option value="sunday">Sunday</option>
                    </select>
                  </Field>
                  <Field label="Time zone" htmlFor="settings-timezone" hint="Used for today's date and transaction times.">
                    <select id="settings-timezone" value={settings.timeZone} onChange={event => void update({ timeZone: event.target.value })}>
                      {TIME_ZONES.map(zone => <option key={zone.value} value={zone.value}>{zone.label}</option>)}
                    </select>
                  </Field>
                  <div className="field">
                    <span className="field-label">OCR languages</span>
                    <div className="currency-chips" role="group" aria-label="OCR languages">
                      {OCR_LANGUAGES.map(language => {
                        const active = sanitizeOcrLanguages(settings.ocrLanguages).includes(language.code);
                        return <button key={language.code} type="button" className={`currency-chip ${active ? 'active' : ''}`} aria-pressed={active} onClick={() => toggleOcrLanguage(language.code)}>
                          {active ? <Check size={13} /> : null}
                          {language.label} <small>{language.nativeLabel}</small>
                        </button>;
                      })}
                    </div>
                    <p className="field-hint">At least one language stays enabled. Hindi requires the local recognition pack.</p>
                  </div>
                  <label className="checkbox-field field-full">
                    <input type="checkbox" checked={settings.autoDetectDocumentLanguage} onChange={event => void update({
                      autoDetectDocumentLanguage: event.target.checked
                    })} />
                    <span>Detect document language automatically and preserve the original text</span>
                  </label>
                </div>
              </SectionCard>

              <SectionCard title="AI receipt scanning (optional)" subtitle="Bring your own API key for a second, cloud-based reading of hard receipts">
                <div className="ai-scan-panel">
                  <div className="ai-scan-intro">
                    <div><Sparkles size={18} /><strong>Off by default</strong></div>
                    <p>The on-device scanner always works. When AI scanning is on, the cropped receipt photo is sent to the provider you choose, and on-device OCR takes over if the request fails. The key is stored only in this browser, encrypted with AES-GCM, and is never included in backups.</p>
                  </div>
                  <div className="form-grid form-grid-2">
                    <Field label="Provider" htmlFor="settings-ai-provider" hint="Choose the company that will read the receipt.">
                      <select id="settings-ai-provider" value={ai.provider} onChange={event => {
                        const provider = AI_PROVIDERS.find(entry => entry.value === event.target.value) ?? AI_PROVIDERS[0];
                        setAi(current => ({ ...current, provider: provider.value, model: provider.defaultModel }));
                      }}>
                        {AI_PROVIDERS.map(provider => <option key={provider.value} value={provider.value}>{provider.label}</option>)}
                      </select>
                    </Field>
                    <Field label="Model" htmlFor="settings-ai-model" hint="Edit if your provider retires or renames the default model.">
                      <input id="settings-ai-model" value={ai.model} onChange={event => setAi(current => ({ ...current, model: event.target.value }))} />
                    </Field>
                    <Field label="API key" htmlFor="settings-ai-key" hint={ai.hasKey ? 'A key is saved. Paste a new key only if you want to replace it.' : 'Paste the key from your provider account. It never goes into the repository or a backup.'} >
                      <input id="settings-ai-key" type="password" autoComplete="off" value={aiKeyDraft} onChange={event => setAiKeyDraft(event.target.value)} placeholder={ai.hasKey ? 'Saved key ••••••••' : 'Paste API key'} />
                    </Field>
                    <label className="checkbox-field ai-scan-toggle">
                      <input type="checkbox" checked={ai.enabled} disabled={!ai.hasKey && !aiKeyDraft.trim()} onChange={event => setAi(current => ({ ...current, enabled: event.target.checked }))} />
                      <span>Use AI reading first, fall back to on-device OCR{!ai.hasKey && !aiKeyDraft.trim() ? ' (add a key first)' : ''}</span>
                    </label>
                  </div>
                  <div className="ai-scan-actions">
                    <button type="button" className="button button-primary button-small" disabled={aiBusy} onClick={() => void saveAiOptions()}><Save size={15} /> {aiBusy ? 'Saving.' : 'Save AI options'}</button>
                    {ai.hasKey ? <button type="button" className="button button-ghost button-small" onClick={removeAiKey}><Trash2 size={15} /> Remove key</button> : null}
                    <span className="field-hint">{ai.enabled && ai.hasKey ? 'AI scanning is ready on the receipt page.' : 'On-device OCR stays active.'}</span>
                  </div>
                  <p className="field-hint">Provider usage may cost money. AI can still misread faint print — confirm every field against the photo.</p>
                </div>
              </SectionCard>

              <SectionCard title="Payment methods" subtitle="Choose which methods appear in expense, receipt and recurring forms">
                <div className="currency-chips" role="group" aria-label="Payment methods">
                  {Array.from(new Set([...PAYMENT_METHODS, ...settings.customPaymentMethods])).map(method => {
                    const hidden = settings.hiddenPaymentMethods.includes(method);
                    return <button key={method} type="button" className={`currency-chip ${hidden ? 'is-off' : 'active'}`} aria-pressed={!hidden} onClick={() => {
                      const next = hidden
                        ? settings.hiddenPaymentMethods.filter(entry => entry !== method)
                        : [...settings.hiddenPaymentMethods, method];
                      void update({ hiddenPaymentMethods: next });
                    }}>
                      {!hidden ? <Check size={13} /> : null} {method}
                    </button>;
                  })}
                </div>
                <div className="inline-actions payment-method-add">
                  <input aria-label="Custom payment method" value={customPaymentMethod} onChange={event => setCustomPaymentMethod(event.target.value)} placeholder="Add a custom method" />
                  <button type="button" className="button button-secondary button-small" onClick={() => {
                    const name = customPaymentMethod.trim();
                    if (!name || [...PAYMENT_METHODS, ...settings.customPaymentMethods].includes(name)) return;
                    void update({ customPaymentMethods: [...settings.customPaymentMethods, name] });
                    setCustomPaymentMethod('');
                  }}>
                    <Plus size={14} /> Add method
                  </button>
                </div>
                <p className="field-hint">Hidden methods stay on existing transactions but are no longer offered.</p>
              </SectionCard>

              <SectionCard title="Additional currencies" subtitle="For foreign currency transactions">
                <div className="currency-chips">
                  {CURRENCIES.filter(currency => currency.code !== 'EUR' && currency.code !== secondaryCurrency).map(currency => <button key={currency.code} type="button" className={`currency-chip ${extraCurrencies.includes(currency.code) ? 'active' : ''}`} onClick={() => toggleExtraCurrency(currency.code)}>
                  
                      {extraCurrencies.includes(currency.code) ? <Check size={13} /> : null}
                      {currency.code} <small>{currency.label}</small>
                    </button>)}
                </div>
                <p className="field-hint">Secondary currency: {secondaryCurrency}. Foreign currency transactions need a rate; see Exchange rates.</p>
              </SectionCard>

              <div className="settings-save-row">
                <span className={`autosave-status ${autoSaveStatus}`} role="status">
                  {autoSaveStatus === 'saving' ? <><RefreshCw size={14} className="spin" /> Saving…</> : autoSaveStatus === 'saved' ? <><Check size={14} /> Saved automatically</> : <><Save size={14} /> Changes save automatically</>}
                </span>
                <button type="button" className="text-button" onClick={() => void update({
              onboarded: false
            })}>
                  <RotateCcw size={14} /> Show introduction again
                </button>
              </div>
            </> : null}

          {tab === 'rates' ? <>
              <SectionCard title="Exchange rates" subtitle="Base: 1 euro. Rates are used for foreign currency transactions." action={<div className="inline-actions">
                    <button type="button" className="button button-secondary button-small" onClick={() => void fetchRates()} disabled={fetchingRates || !online}>
                      <CloudDownload size={15} className={fetchingRates ? 'spin' : ''} /> {fetchingRates ? "Loading…" : "Refresh online"}
                    </button>
                    <button type="button" className="button button-primary button-small" onClick={() => void saveRates()}><Save size={15} /> Save</button>
                  </div>}>
              
                {!online ? <p className="field-hint"><AlertTriangle size={13} /> Offline: manual rates still work.</p> : null}
                <div className="rate-grid">
                  {CURRENCIES.filter(currency => currency.code !== 'EUR').map(currency => {
                const row = rateRowsMap.get(currency.code);
                return <label className="rate-row" key={currency.code} htmlFor={`rate-${currency.code}`}>
                        <span className="rate-code">{currency.symbol} {currency.code}</span>
                        <span className="rate-equals">1 € =</span>
                        <input id={`rate-${currency.code}`} inputMode="decimal" value={rateDrafts[currency.code] ?? ''} onChange={event => {
                    setRateSource('manual');
                    setRateDrafts({
                      ...rateDrafts,
                      [currency.code]: event.target.value
                    });
                  }} placeholder="Rate" />
                      
                        <span className="rate-meta">
                          {row ? <>
                              <Badge tone={row.source === 'api' ? 'success' : 'neutral'}>{row.source === 'api' ? 'API' : "Manual"}</Badge>
                              <small>{formatDateTime(row.updatedAt)}</small>
                            </> : <small className="muted">No rate</small>}
                        </span>
                      </label>;
              })}
                </div>
                <p className="field-hint">
                  Online rates come from the European Central Bank via frankfurter.app (internet required). Missing rates do not block entry, but produce €0 conversions.
                </p>
              </SectionCard>

              <SectionCard title="Rate history" subtitle="The last saved changes">
                <RateHistory />
              </SectionCard>
            </> : null}

          {tab === 'categories' ? <>
              <SectionCard title="Categories" subtitle={`${expenseCount} Expense and ${incomeCount} Income categories`} action={<button type="button" className="button button-primary button-small" onClick={() => openCategoryCreate(categoryType)}><Plus size={15} /> Category</button>}>
              
                <div className="segmented">
                  <button type="button" className={categoryType === 'expense' ? 'active' : ''} onClick={() => setCategoryType('expense')}>Expenses</button>
                  <button type="button" className={categoryType === 'income' ? 'active' : ''} onClick={() => setCategoryType('income')}>Income</button>
                </div>
                <label className="checkbox-field">
                  <input type="checkbox" checked={showArchived} onChange={event => setShowArchived(event.target.checked)} />
                  <span>Show archived categories</span>
                </label>
                {filteredCategories.length === 0 ? <EmptyState title="No categories" text="Create a category to organize transactions." /> : <div className="category-manage-list">
                    {filteredCategories.map(category => <div className={`category-manage-row ${category.archived ? 'archived' : ''}`} key={category.id}>
                        <span className="category-manage-icon" style={{
                  background: `${category.color}20`,
                  color: category.color
                }}>
                          <DynamicIcon name={category.icon} size={17} />
                        </span>
                        <div className="category-manage-main">
                          <strong>{category.name} {category.archived ? <Badge tone="neutral">Archived</Badge> : null}</strong>
                          <small>{category.group} · {category.keywords.length} keyword(s){category.isSeed ? " · Default" : ''}</small>
                        </div>
                        <span className="category-color" style={{
                  background: category.color
                }} aria-hidden="true" />
                        <div className="row-actions">
                          <button type="button" className="icon-button icon-button-small" aria-label={`Edit ${category.name}`} onClick={() => openCategoryEdit(category)}><Pencil size={15} /></button>
                          <button type="button" className="icon-button icon-button-small" aria-label={category.archived ? `Reactivate ${category.name}` : `Archive ${category.name}`} onClick={() => void toggleCategoryArchive(category)}><Archive size={15} /></button>
                          <button type="button" className="icon-button icon-button-small danger" aria-label={`${category.name} delete`} onClick={() => void deleteCategory(category)}><Trash2 size={15} /></button>
                        </div>
                      </div>)}
                  </div>}
              </SectionCard>
              <p className="page-note">Archived categories stay on old transactions but no longer appear for new ones. Keywords improve automatic matching.</p>
            </> : null}

          {tab === 'backup' ? <>
              <SectionCard title="Create backup" subtitle={`Last backup: ${settings.lastBackupAt ? formatDateTime(settings.lastBackupAt) : "none yet"}`}>
                <div className="backup-actions">
                  <div className="backup-action-card">
                    <DatabaseBackup size={22} />
                    <div>
                      <strong>Unencrypted backup</strong>
                      <p>JSON file with all accounts, transactions, budgets, documents and settings.</p>
                    </div>
                    <div className="inline-actions">
                      <button type="button" className="button button-secondary" onClick={() => void exportBackup()} disabled={backupBusy}><Download size={16} /> Download</button>
                      <button type="button" className="button button-ghost" onClick={() => void shareBackup()} disabled={backupBusy}><Share2 size={16} /> Share</button>
                    </div>
                  </div>
                  <div className="backup-action-card">
                    <LockKeyhole size={22} />
                    <div>
                      <strong>Encrypted backup</strong>
                      <p>AES-GCM with PBKDF2. The password is never stored — keep it safe.</p>
                    </div>
                    <button type="button" className="button button-primary" onClick={() => setPasswordOpen(true)} disabled={backupBusy}><Download size={16} /> Encrypted</button>
                  </div>
                </div>
                <p className="field-hint">Without a backup, clearing browser data loses everything. Create backups regularly.</p>
              </SectionCard>

              <SectionCard title="Restore backup" subtitle="Read a DeAl JSON file">
                <div className="restore-form">
                  <Field label="Encrypted backup? Password" htmlFor="import-password">
                    <input id="import-password" type="password" value={importPassword} onChange={event => setImportPassword(event.target.value)} placeholder="Only for encrypted files" autoComplete="off" />
                  </Field>
                  <Field label="Restore mode" htmlFor="import-mode">
                    <select id="import-mode" value={importMode} onChange={event => setImportMode(event.target.value as RestoreMode)}>
                      <option value="merge">Merge (keep existing data)</option>
                      <option value="replace">Replace (delete current data)</option>
                    </select>
                  </Field>
                  <label className="button button-secondary file-button">
                    <Upload size={16} /> Choose backup file
                    <input type="file" accept="application/json,.json" hidden onChange={event => void pickBackup(event)} />
                  </label>
                </div>
                {pendingBackup ? <div className="backup-preview">
                    <div className="backup-preview-head">
                      <Badge tone="success">Backup valid</Badge>
                      <span>Exported on {formatDateTime(pendingBackup.exportedAt)}</span>
                    </div>
                    <div className="backup-preview-counts">
                      <div><span>Transactions</span><strong>{pendingBackup.data.transactions.length}</strong></div>
                      <div><span>Accounts</span><strong>{pendingBackup.data.accounts.length}</strong></div>
                      <div><span>Categories</span><strong>{pendingBackup.data.categories.length}</strong></div>
                      <div><span>Budgets</span><strong>{pendingBackup.data.budgets.length}</strong></div>
                      <div><span>Documents</span><strong>{pendingBackup.data.documents.length}</strong></div>
                      <div><span>Projects</span><strong>{pendingBackup.data.projects.length}</strong></div>
                    </div>
                    <button type="button" className="button button-primary" onClick={() => void restore()} disabled={importing}>
                      {importing ? "Restoring…" : importMode === 'replace' ? "Replace data" : "Merge data"}
                    </button>
                  </div> : null}
              </SectionCard>
            </> : null}

          {tab === 'account' ? <>
              {authStatus === 'signed-in' && session ? <>
                  <SectionCard title="Your account" subtitle={`Signed in as ${session.email}`}>
                    <div className="security-status">
                      <User size={22} />
                      <div>
                        <strong>{session.name}</strong>
                        <p>{session.provider === 'google' ? "Google sign-in. The identity token is checked in this browser only." : "Email and password account. The password is stored as a salted PBKDF2-SHA-256 hash."}</p>
                      </div>
                      <Badge tone={session.provider === 'google' ? 'info' : 'success'}>{session.provider === 'google' ? "Google" : "Password"}</Badge>
                    </div>
                    <div className="form-grid form-grid-2">
                      <Field label="Account name" htmlFor="account-name" hint="Shown on your dashboard and settings.">
                        <input id="account-name" value={accountName} onChange={event => setAccountName(event.target.value)} autoComplete="name" />
                      </Field>
                      <Field label="Email" htmlFor="account-email" hint="The email is fixed for this local account.">
                        <input id="account-email" value={session.email} readOnly />
                      </Field>
                    </div>
                    <div className="form-actions form-actions-start">
                      <button type="button" className="button button-primary" disabled={accountBusy || !accountName.trim() || accountName.trim() === session.name} onClick={() => void saveAccountProfile()}>
                        <Save size={16} /> Save name
                      </button>
                      <button type="button" className="button button-secondary" onClick={signOutNow}>
                        <LogOut size={16} /> Sign out
                      </button>
                    </div>
                  </SectionCard>

                  <SectionCard title="Password" subtitle={session.provider === 'google' ? "No password is set. Add one for this device." : "Change your password"}>
                    <div className="form-grid form-grid-2">
                      {session.provider !== 'google' ? <Field label="Current password" htmlFor="account-current" className="field-full">
                          <input id="account-current" type="password" autoComplete="current-password" value={accountCurrentPassword} onChange={event => setAccountCurrentPassword(event.target.value)} />
                        </Field> : null}
                      <Field label="New password" htmlFor="account-new" hint="At least 8 characters with one letter and one number.">
                        <input id="account-new" type="password" autoComplete="new-password" value={accountNewPassword} onChange={event => setAccountNewPassword(event.target.value)} />
                      </Field>
                      <Field label="Repeat new password" htmlFor="account-confirm">
                        <input id="account-confirm" type="password" autoComplete="new-password" value={accountConfirmPassword} onChange={event => setAccountConfirmPassword(event.target.value)} />
                      </Field>
                    </div>
                    {accountError ? <p className="field-error" role="alert">{accountError}</p> : null}
                    <div className="form-actions form-actions-start">
                      <button type="button" className="button button-primary" disabled={accountBusy || !accountNewPassword || !accountConfirmPassword} onClick={() => void saveAccountPassword()}>
                        <KeyRound size={16} /> {session.provider === 'google' ? "Set password" : "Change password"}
                      </button>
                    </div>
                  </SectionCard>

                  <SectionCard title="Recovery codes" subtitle="Set a new password when you forget the old one">
                    <p className="page-note">Codes are shown once and stored only as hashes. Generating new codes makes every old code invalid. Keep them somewhere safe — there is no server reset.</p>
                    <div className="form-actions form-actions-start">
                      {session.provider !== 'google' ? <Field label="Current password" htmlFor="recovery-current">
                          <input id="recovery-current" type="password" autoComplete="current-password" value={accountCurrentPassword} onChange={event => setAccountCurrentPassword(event.target.value)} />
                        </Field> : null}
                      <button type="button" className="button button-secondary" disabled={accountBusy || (session.provider !== 'google' && !accountCurrentPassword)} onClick={() => void generateNewRecoveryCodes()}>
                        <RefreshCw size={16} /> Generate new codes
                      </button>
                    </div>
                  </SectionCard>

                  <SectionCard title="Delete account" subtitle="This cannot be undone">
                    <p className="page-note">Deleting the account removes the local ledger, receipts and the account record from this device. Export a backup first if you need the data.</p>
                    <div className="form-actions form-actions-start">
                      <button type="button" className="button button-danger" onClick={() => setDeleteOpen(true)}>
                        <Trash2 size={16} /> Delete account
                      </button>
                    </div>
                  </SectionCard>
                </> : <SectionCard title="No account yet" subtitle="You are using DeAl without an account">
                  <p className="page-note">Guest data stays in a separate local database. Create a free account and DeAl copies the existing ledger into the new account on this device. Nothing is uploaded.</p>
                  <div className="inline-actions">
                    <Link to="/sign-up" className="button button-primary">Create free account</Link>
                    <Link to="/sign-in" className="button button-secondary">Sign in</Link>
                  </div>
                </SectionCard>}
            </> : null}

          {tab === 'security' ? <>
              <SectionCard title="PIN protection" subtitle={settings.pinHash ? "PIN is active" : "No PIN set up"}>
                <div className="security-status">
                  <ShieldCheck size={22} className={settings.pinHash ? 'text-positive' : 'muted'} />
                  <div>
                    <strong>{settings.pinHash ? "App is protected by PIN" : "App is not locked"}</strong>
                    <p>The PIN only protects the interface. IndexedDB data is not encrypted — use an encrypted backup for export.</p>
                  </div>
                  {settings.pinHash ? <button type="button" className="button button-secondary" onClick={lock}><LockKeyhole size={16} /> Lock now</button> : null}
                </div>
                <div className="form-grid form-grid-2">
                  {settings.pinHash ? <Field label="Current PIN" htmlFor="pin-current" className="field-full">
                      <input id="pin-current" type="password" inputMode="numeric" maxLength={12} value={currentPin} onChange={event => setCurrentPin(event.target.value.replace(/\D/g, ''))} autoComplete="current-password" />
                    </Field> : null}
                  <Field label={settings.pinHash ? "New PIN" : 'PIN'} htmlFor="pin-new" hint="4 to 12 digits.">
                    <input id="pin-new" type="password" inputMode="numeric" maxLength={12} value={newPin} onChange={event => setNewPin(event.target.value.replace(/\D/g, ''))} autoComplete="new-password" />
                  </Field>
                  <Field label="Repeat PIN" htmlFor="pin-confirm">
                    <input id="pin-confirm" type="password" inputMode="numeric" maxLength={12} value={confirmPin} onChange={event => setConfirmPin(event.target.value.replace(/\D/g, ''))} autoComplete="new-password" />
                  </Field>
                  {pinError ? <p className="field-error field-full" role="alert">{pinError}</p> : null}
                </div>
                <div className="form-actions form-actions-start">
                  <button type="button" className="button button-primary" onClick={() => void savePin()} disabled={pinSaving}>
                    <KeyRound size={16} /> {settings.pinHash ? "Change PIN" : "Set up PIN"}
                  </button>
                  {settings.pinHash ? <button type="button" className="button button-danger" onClick={() => void removePin()}>Remove PIN</button> : null}
                </div>
              </SectionCard>
              <p className="page-note">Forgot your PIN? Because there is no server, only clearing browser data helps — keep a backup ready.</p>
            </> : null}

          {tab === 'data' ? <>
              <SectionCard title="Storage & app" subtitle="Your local database and storage controls">
                <div className="storage-panel">
                  <HardDrive size={22} />
                  <div>
                    <strong>{storage ? `${bytesLabel(storage.usage)} used` : "Checking storage…"}</strong>
                    {storage && storage.quota > 0 ? <>
                        <div className="storage-track"><span style={{
                      width: `${Math.min(100, storage.usage / storage.quota * 100)}%`
                    }} /></div>
                        <small>of approx. {bytesLabel(storage.quota)} available</small>
                      </> : null}
                  </div>
                </div>
                <div className="backup-preview-counts">
                  <div><span>Transactions</span><strong>{transactions?.length ?? 0}</strong></div>
                  <div><span>Documents</span><strong>{documents?.length ?? 0} · {bytesLabel((documents ?? []).reduce((sum, doc) => sum + doc.size, 0))}</strong></div>
                  <div><span>Accounts</span><strong>{accounts?.length ?? 0}</strong></div>
                  <div><span>Budgets</span><strong>{budgets?.length ?? 0}</strong></div>
                </div>
                <div className="app-install-row">
                  <Smartphone size={18} />
                  <div>
                    <strong>Install as app</strong>
                    <p>{installed ? "DeAl is already running as an installed app." : canInstall ? "Install the app for faster offline access." : "Use the browser menu item “Install app” or “Add to home screen”."}</p>
                  </div>
                  {canInstall && !installed ? <button type="button" className="button button-secondary button-small" onClick={() => void install()}>Install</button> : null}
                </div>
              </SectionCard>

              <SectionCard title="About DeAl" subtitle="Version 1.0.0">
                <div className="about-list">
                  <div><Info size={16} /><span>100% frontend: React, TypeScript, IndexedDB and a service worker. Accounts are stored locally, with no tracking and no cloud sync.</span></div>
                  <div><ShieldCheck size={16} /><span>OCR and PDF processing run locally. Online exchange rates load only when you click.</span></div>
                  <div><Palette size={16} /><span>English interface, euro as base currency and secondary currencies for comparison.</span></div>
                </div>
                <div className="inline-actions">
                  <Link to="/reports" className="button button-secondary button-small">Open reports</Link>
                  <Link to="/documents" className="button button-secondary button-small">Open documents</Link>
                </div>
                <p className="field-hint">DeAl is not tax or financial advice. All figures are guidance only.</p>
              </SectionCard>

              <SectionCard title="Danger zone" subtitle="These actions cannot be undone">
                <div className="danger-zone">
                  <div>
                    <strong>Delete all transactions</strong>
                    <p>Accounts, categories, budgets and documents remain. All transactions are removed.</p>
                    <button type="button" className="button button-danger button-small" onClick={() => {
                  setDangerMode('transactions');
                  setDangerText('');
                }}>Delete transactions</button>
                  </div>
                  <hr />
                  <div>
                    <strong>Reset the entire app</strong>
                    <p>Deletes the local database with every account, transaction, document and setting. A backup will no longer be possible.</p>
                    <button type="button" className="button button-danger button-small" onClick={() => {
                  setDangerMode('all');
                  setDangerText('');
                }}>Delete all data</button>
                  </div>
                </div>
              </SectionCard>
            </> : null}
        </div>
      </div>

      <Modal open={categoryOpen} onClose={() => setCategoryOpen(false)} title={categoryForm.id ? "Edit category" : "New category"} size="md">
        <div className="form-grid form-grid-2">
          <Field label="Name" htmlFor="category-name" required>
            <input id="category-name" value={categoryForm.name} onChange={event => setCategoryForm({
            ...categoryForm,
            name: event.target.value
          })} />
          </Field>
          <Field label="Type" htmlFor="category-type">
            <select id="category-type" value={categoryForm.type} onChange={event => setCategoryForm({
            ...categoryForm,
            type: event.target.value as CategoryType,
            group: event.target.value === 'income' ? "Income" : categoryForm.group
          })}>
              <option value="expense">Expense</option>
              <option value="income">Income</option>
            </select>
          </Field>
          <Field label="Group" htmlFor="category-group">
            <input id="category-group" value={categoryForm.group} onChange={event => setCategoryForm({
            ...categoryForm,
            group: event.target.value
          })} placeholder="e.g. housing" />
          </Field>
          <Field label="Icon" htmlFor="category-icon">
            <select id="category-icon" value={categoryForm.icon} onChange={event => setCategoryForm({
            ...categoryForm,
            icon: event.target.value
          })}>
              {CATEGORY_ICON_OPTIONS.map(icon => <option key={icon} value={icon}>{icon}</option>)}
            </select>
          </Field>
          <Field label="Keywords" htmlFor="category-keywords" hint="Comma-separated for automatic suggestions." className="field-full">
            <input id="category-keywords" value={categoryForm.keywords} onChange={event => setCategoryForm({
            ...categoryForm,
            keywords: event.target.value
          })} placeholder="e.g. REWE, EDEKA, ALDI" />
          </Field>
          <Field label="Color" htmlFor="category-color" className="field-full">
            <div className="color-options" id="category-color">
              {CATEGORY_COLORS.map(color => <button key={color} type="button" className={`color-swatch ${categoryForm.color === color ? 'selected' : ''}`} style={{
              background: color
            }} aria-label={`Color ${color}`} aria-pressed={categoryForm.color === color} onClick={() => setCategoryForm({
              ...categoryForm,
              color
            })} />)}
            </div>
          </Field>
          <div className="category-preview field-full">
            <span className="category-manage-icon" style={{
            background: `${categoryForm.color}20`,
            color: categoryForm.color
          }}>
              <DynamicIcon name={categoryForm.icon} size={17} />
            </span>
            <strong>{categoryForm.name || "Preview"}</strong>
            <Badge tone="neutral">{categoryForm.group || "Group"}</Badge>
          </div>
          <label className="checkbox-field field-full">
            <input type="checkbox" checked={categoryForm.archived} onChange={event => setCategoryForm({
            ...categoryForm,
            archived: event.target.checked
          })} />
            <span>Archive category</span>
          </label>
          {categoryError ? <p className="field-error field-full" role="alert">{categoryError}</p> : null}
        </div>
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={() => setCategoryOpen(false)}>Cancel</button>
          <button type="button" className="button button-primary" onClick={() => void saveCategory()}>Save</button>
        </div>
      </Modal>

      <Modal open={passwordOpen} onClose={() => setPasswordOpen(false)} title="Encrypted backup" size="sm">
        <div className="form-grid">
          <Field label="Password" htmlFor="backup-password" hint="At least 6 characters. There is no recovery without the password.">
            <input id="backup-password" type="password" value={backupPassword} onChange={event => setBackupPassword(event.target.value)} autoComplete="new-password" />
          </Field>
          <Field label="Repeat password" htmlFor="backup-password-confirm">
            <input id="backup-password-confirm" type="password" value={backupPasswordConfirm} onChange={event => setBackupPasswordConfirm(event.target.value)} autoComplete="new-password" />
          </Field>
        </div>
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={() => setPasswordOpen(false)}>Cancel</button>
          <button type="button" className="button button-primary" onClick={startEncryptedBackup} disabled={backupBusy}>
            <LockKeyhole size={16} /> {backupBusy ? "Encrypted…" : "Create backup"}
          </button>
        </div>
      </Modal>

      <Modal open={recoveryModalOpen} onClose={() => setRecoveryModalOpen(false)} title="New recovery codes" size="md">
        <RecoveryCodes
          codes={newRecoveryCodes}
          email={session?.email}
          continueLabel="Done"
          onContinue={() => {
            setRecoveryModalOpen(false);
            setNewRecoveryCodes([]);
          }}
        />
      </Modal>

      <Modal open={deleteOpen} onClose={() => { setDeleteOpen(false); setDeleteText(''); }} title="Delete account" size="sm">
        <p className="page-note">This deletes the account record and its local database on this device. It cannot be undone.</p>
        <Field label="Type DELETE to confirm" htmlFor="delete-account-text">
          <input id="delete-account-text" value={deleteText} onChange={event => setDeleteText(event.target.value)} autoComplete="off" />
        </Field>
        <div className="form-actions">
          <button type="button" className="button button-secondary" onClick={() => { setDeleteOpen(false); setDeleteText(''); }}>Cancel</button>
          <button type="button" className="button button-danger" disabled={accountBusy || deleteText !== 'DELETE'} onClick={() => void removeAccount()}>
            <Trash2 size={16} /> Delete account
          </button>
        </div>
      </Modal>

      <Modal open={dangerMode !== null} onClose={() => {
      setDangerMode(null);
      setDangerText('');
    }} title={dangerMode === 'all' ? "Delete all data" : "Delete all transactions"} size="sm">
        <div className="danger-confirm">
          <AlertTriangle size={26} />
          <p>
            {dangerMode === 'all' ? "The entire local database will be deleted. Create a backup first." : "All transactions, transaction links and paid loan installments will be removed. Accounts, categories and documents remain."}
          </p>
          <p>Type <strong>{dangerMode === 'all' ? "DELETE" : 'TRANSACTIONS'}</strong> to confirm.</p>
          <input value={dangerText} onChange={event => setDangerText(event.target.value)} aria-label="Confirmation text" />
        </div>
        <div className="form-actions">
          <button type="button" className="button button-ghost" onClick={() => {
          setDangerMode(null);
          setDangerText('');
        }}>Cancel</button>
          <button type="button" className="button button-danger" onClick={() => void executeDanger()} disabled={dangerText !== (dangerMode === 'all' ? "DELETE" : 'TRANSACTIONS')}>
            <Trash2 size={16} /> Delete permanently
          </button>
        </div>
      </Modal>
    </div>;
}
function RateHistory() {
  const history = useLiveQuery(() => db.rateHistory.reverse().sortBy('createdAt'), []);
  if (!history) return <p className="inline-empty">Loading…</p>;
  if (history.length === 0) return <p className="inline-empty">No rate changes saved yet.</p>;
  return <div className="rate-history">
      {history.slice(0, 15).map(entry => <div className="rate-history-row" key={entry.id}>
          <Badge tone={entry.source === 'api' ? 'success' : 'neutral'}>{entry.source === 'api' ? 'API' : "Manual"}</Badge>
          <span>{entry.currency}</span>
          <strong>1 € = {entry.rate} {entry.currency}</strong>
          <small>{formatDate(entry.date)} · {formatDateTime(entry.createdAt)}</small>
        </div>)}
    </div>;
}
