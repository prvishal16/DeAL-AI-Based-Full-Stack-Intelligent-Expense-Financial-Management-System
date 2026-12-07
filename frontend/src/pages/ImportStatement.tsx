import { useMemo, useRef, useState, type DragEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, CheckCircle2, FileSpreadsheet, FileText, LoaderCircle, RotateCcw, ShieldCheck, Upload } from 'lucide-react';
import { db } from '../db/db';
import type { ImportProfile } from '../types';
import type { ParsedStatement, StatementRow } from '../lib/pdfStatement';
import { reconciliationDifference } from '../lib/pdfStatement';
import { parseCsvStatement } from '../lib/csvStatement';
import { parseBankStatement } from '../lib/bankFormats';
import { importStatementPdf } from '../lib/pdf';
import { findDuplicatesForImport } from '../lib/duplicates';
import { extractMerchant, suggestCategoryFromMerchant } from '../lib/categorize';
import { buildTransaction, uid } from '../lib/actions';
import { currentMonth, formatDate, nowTimestamp } from '../lib/dates';
import { formatMoney } from '../lib/money';
import { useSettings } from '../hooks/useSettings';
import { useToast } from '../hooks/useToast';
import { Badge, EmptyState, PageHeader, SectionCard } from '../components/ui';
interface LoadedStatement extends ParsedStatement {
  fileName: string;
  fileType: 'pdf' | 'csv';
  ambiguousAmountCount?: number;
}
export default function ImportStatement() {
  const {
    settings
  } = useSettings();
  const {
    notify
  } = useToast();
  const accounts = useLiveQuery(() => db.accounts.filter(account => !account.archived).toArray(), []);
  const categories = useLiveQuery(() => db.categories.filter(category => !category.archived).toArray(), []);
  const rules = useLiveQuery(() => db.merchantRules.toArray(), []);
  const transactions = useLiveQuery(() => db.transactions.toArray(), []);
  const profiles = useLiveQuery(() => db.importProfiles.orderBy('name').toArray(), []);
  const inputRef = useRef<HTMLInputElement>(null);
  const [statement, setStatement] = useState<LoadedStatement | null>(null);
  const [error, setError] = useState('');
  const [processing, setProcessing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [amountFormat, setAmountFormat] = useState<'auto' | 'decimal' | 'grouping'>('auto');
  const [dateFormat, setDateFormat] = useState<'auto' | 'dmy' | 'mdy' | 'ymd'>('auto');
  const [csvSource, setCsvSource] = useState<{ text: string; fileName: string } | null>(null);
  const [profileId, setProfileId] = useState('');
  const [profileName, setProfileName] = useState('');
  const [accountId, setAccountId] = useState(settings.defaultAccountId ?? '');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [rowCategories, setRowCategories] = useState<Record<number, string>>({});
  const [useOpening, setUseOpening] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importedCount, setImportedCount] = useState<number | null>(null);
  const effectiveAccount = accountId || accounts?.[0]?.id || '';
  const duplicateMatches = useMemo(() => {
    if (!statement || !transactions || !effectiveAccount) return [];
    return findDuplicatesForImport(statement.rows.map(row => ({
      date: row.date,
      amountMinor: row.amountMinor,
      description: row.description,
      direction: row.direction,
      accountId: effectiveAccount
    })), transactions);
  }, [statement, transactions, effectiveAccount]);
  const duplicateCount = duplicateMatches.filter(Boolean).length;
  const needsAmountChoice = Boolean(
    statement
    && statement.fileType === 'csv'
    && (statement.ambiguousAmountCount ?? 0) > 0
    && amountFormat === 'auto'
  );
  const selectedRows = useMemo(() => statement ? statement.rows.filter((_row, index) => selected.has(index)) : [], [statement, selected]);
  const selectedDebits = selectedRows.filter(row => row.direction === 'debit').reduce((sum, row) => sum + row.amountMinor, 0);
  const selectedCredits = selectedRows.filter(row => row.direction === 'credit').reduce((sum, row) => sum + row.amountMinor, 0);
  const difference = statement ? reconciliationDifference(statement.openingBalanceMinor, statement.closingBalanceMinor, statement.rows) : null;
  function categoryOptions(type: 'expense' | 'income') {
    return (categories ?? []).filter(category => category.type === type);
  }
  function suggestionFor(row: StatementRow): string {
    const suggestion = suggestCategoryFromMerchant(extractMerchant(row.description), row.description, categories ?? [], rules ?? [], row.direction === 'debit' ? 'expense' : 'income');
    return suggestion.categoryId ?? '';
  }
  async function saveCurrentProfile() {
    const name = profileName.trim();
    if (!name) return;
    const now = nowTimestamp();
    const profile: ImportProfile = {
      id: uid(),
      name,
      format: 'csv',
      delimiter: 'auto',
      dateFormat,
      amountFormat,
      accountId: accountId || undefined,
      fallbackYear: Number(year) || new Date().getFullYear(),
      createdAt: now,
      updatedAt: now
    };
    await db.importProfiles.put(profile);
    setProfileId(profile.id);
    setProfileName('');
    notify(`Import profile “${name}” saved.`, 'success');
  }
  async function deleteProfile() {
    if (!profileId) return;
    await db.importProfiles.delete(profileId);
    setProfileId('');
    notify('Import profile deleted.', 'success');
  }
  function applyParsed(parsed: ParsedStatement & { ambiguousAmountCount?: number }, fileName: string, fileType: 'pdf' | 'csv') {
    const next: LoadedStatement = {
      ...parsed,
      fileName,
      fileType
    };
    setStatement(next);
    const matches = findDuplicatesForImport(next.rows.map(row => ({
      date: row.date,
      amountMinor: row.amountMinor,
      description: row.description,
      direction: row.direction,
      accountId: effectiveAccount || 'pending'
    })), transactions ?? []);
    const initialSelection = new Set<number>();
    const categoriesByRow: Record<number, string> = {};
    next.rows.forEach((row, index) => {
      if (!matches[index]) initialSelection.add(index);
      categoriesByRow[index] = row.transferLikely ? '' : suggestionFor(row);
    });
    setSelected(initialSelection);
    setRowCategories(categoriesByRow);
    notify(`${next.rows.length} transaction(s) in ${fileName} detected.`);
  }
  async function loadFile(file: File | undefined) {
    if (!file) return;
    setError('');
    setStatement(null);
    setImportedCount(null);
    setCsvSource(null);
    const lower = file.name.toLowerCase();
    const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
    const isCsv = lower.endsWith('.csv') || lower.endsWith('.txt') || file.type.includes('csv') || file.type.includes('text') || lower.endsWith('.sta') || lower.endsWith('.mt940') || lower.endsWith('.xml') || lower.endsWith('.camt');
    if (!isPdf && !isCsv) {
      setError("Choose a PDF, CSV, MT940 or CAMT file.");
      return;
    }
    setProcessing(true);
    try {
      let parsed: ParsedStatement & { ambiguousAmountCount?: number };
      const fileName = file.name;
      let fileType: 'pdf' | 'csv';
      if (isPdf) {
        fileType = 'pdf';
        parsed = await importStatementPdf(file, Number(year) || new Date().getFullYear());
      } else {
        fileType = 'csv';
        const text = await file.text();
        if (lower.endsWith('.sta') || lower.endsWith('.mt940') || lower.endsWith('.xml') || lower.endsWith('.camt')) {
          parsed = parseBankStatement(text, fileName, Number(year) || new Date().getFullYear());
        } else {
          setCsvSource({ text, fileName });
          parsed = parseCsvStatement(text, {
            fallbackYear: Number(year) || new Date().getFullYear(),
            amountFormat,
            dateFormat
          });
        }
      }
      if (parsed.rows.length === 0) {
        setError(parsed.warnings[0] ?? "No transactions could be detected.");
        setProcessing(false);
        return;
      }
      applyParsed(parsed, fileName, fileType);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "The file could not be read.");
    } finally {
      setProcessing(false);
      if (inputRef.current) inputRef.current.value = '';
      setDragging(false);
    }
  }
  function resolveCsvAmounts(format: 'decimal' | 'grouping') {
    if (!csvSource) return;
    setAmountFormat(format);
    const parsed = parseCsvStatement(csvSource.text, {
      fallbackYear: Number(year) || new Date().getFullYear(),
      amountFormat: format,
      dateFormat
    });
    applyParsed(parsed, csvSource.fileName, 'csv');
  }
  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (!processing) void loadFile(event.dataTransfer.files?.[0]);
  }
  function toggleRow(index: number) {
    setSelected(current => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);else next.add(index);
      return next;
    });
  }
  function selectAll() {
    if (!statement) return;
    setSelected(new Set(statement.rows.map((_row, index) => index)));
  }
  function selectNone() {
    setSelected(new Set());
  }
  function selectNewOnly() {
    if (!statement) return;
    setSelected(new Set(statement.rows.map((_row, index) => index).filter(index => !duplicateMatches[index])));
  }
  function reset() {
    setStatement(null);
    setError('');
    setSelected(new Set());
    setRowCategories({});
    setImportedCount(null);
    setCsvSource(null);
    setAmountFormat('auto');
  }
  async function importSelected() {
    if (!statement || selectedRows.length === 0 || !effectiveAccount || !transactions || needsAmountChoice) return;
    setImporting(true);
    setError('');
    try {
      const now = Date.now();
      const prepared = selectedRows.map((row, offset) => {
        const index = [...selected].filter(rowIndex => statement.rows[rowIndex] === row)[0];
        const isTransfer = row.transferLikely;
        const type = isTransfer ? row.direction === 'credit' ? 'income' : 'transfer' : row.direction === 'debit' ? 'expense' : 'income';
        const categoryId = isTransfer ? undefined : rowCategories[index] || suggestionFor(row) || undefined;
        const merchant = extractMerchant(row.description);
        return buildTransaction({
          type,
          date: row.date,
          time: `${String(9 + offset % 9).padStart(2, '0')}:${String(Math.floor((now / 1000 + offset * 7) % 60)).padStart(2, '0')}`,
          amountMinor: row.amountMinor,
          currency: 'EUR',
          exchangeRate: 1,
          accountId: effectiveAccount,
          categoryId,
          merchant: merchant || undefined,
          description: row.description.slice(0, 240) || "Account import",
          notes: `Account import from ${statement.fileName}`,
          paymentMethod: "Account import",
          excludedFromReports: isTransfer,
          source: 'import'
        });
      });
      const finalBatch = prepared;
      await db.transaction('rw', db.transactions, db.accounts, async () => {
        await db.transactions.bulkAdd(finalBatch);
        if (useOpening && statement.openingBalanceMinor !== undefined) {
          await db.accounts.update(effectiveAccount, {
            openingBalanceMinor: statement.openingBalanceMinor
          });
        }
      });
      setImportedCount(finalBatch.length);
      setSelected(new Set());
      notify(`${finalBatch.length} transaction(s) imported.`, 'success');
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : "The import failed.");
    } finally {
      setImporting(false);
    }
  }
  const currentMonthLabel = currentMonth();
  const fileAccept = '.pdf,.csv,.txt,.sta,.mt940,.xml,.camt,application/pdf,text/csv,application/xml,text/xml';
  return <div className="page">
      <PageHeader title="Import statement" subtitle="Choose a PDF or CSV, review transactions and avoid duplicates. The file is read locally only." actions={statement ? <button type="button" className="button button-secondary" onClick={reset}><RotateCcw size={16} /> Choose another file</button> : null} />
      

      {error ? <div className="alert alert-danger" role="alert">
          <AlertTriangle size={17} />
          <span>{error}</span>
          <button type="button" className="text-button" onClick={() => setError('')}>Close</button>
        </div> : null}

      {importedCount !== null ? <div className="alert alert-success" role="status">
          <CheckCircle2 size={18} />
          <span>{importedCount} transaction(s) were imported{useOpening ? " and the opening balance applied" : ''}.</span>
          <Link to="/transactions" className="text-button">View transactions</Link>
        </div> : null}

      {!statement ? <>
          <div className="form-grid form-grid-2 import-settings">
            <div className="field">
              <label htmlFor="import-account">Destination account</label>
              <select id="import-account" value={effectiveAccount} onChange={event => setAccountId(event.target.value)}>
                {accounts?.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="import-year">Year for dates without a year</label>
              <input id="import-year" inputMode="numeric" value={year} onChange={event => setYear(event.target.value.replace(/\D/g, '').slice(0, 4))} />
            </div>
            <div className="field">
              <label htmlFor="import-amount-format">CSV number format</label>
              <select id="import-amount-format" value={amountFormat} onChange={event => setAmountFormat(event.target.value as 'auto' | 'decimal' | 'grouping')} disabled={Boolean(statement)}>
                <option value="auto">Automatic — ask when ambiguous</option>
                <option value="decimal">1.234 = one point two three four</option>
                <option value="grouping">1.234 = one thousand two hundred thirty-four</option>
              </select>
              <p className="field-hint">Used for CSV values with a single three-digit separator.</p>
            </div>
            <div className="field">
              <label htmlFor="import-date-format">CSV date format</label>
              <select id="import-date-format" value={dateFormat} onChange={event => setDateFormat(event.target.value as 'auto' | 'dmy' | 'mdy' | 'ymd')} disabled={Boolean(statement)}>
                <option value="auto">Automatic detection</option>
                <option value="dmy">Day / month / year</option>
                <option value="mdy">Month / day / year</option>
                <option value="ymd">Year / month / day</option>
              </select>
              <p className="field-hint">Year is used when a date has no year.</p>
            </div>
          </div>

          <div className="import-profile-bar">
            <label className="field-inline">
              <span>Saved profile</span>
              <select value={profileId} onChange={event => {
                const profile = profiles?.find(entry => entry.id === event.target.value);
                setProfileId(event.target.value);
                if (!profile) return;
                setAmountFormat(profile.amountFormat);
                setDateFormat(profile.dateFormat);
                setYear(String(profile.fallbackYear));
                if (profile.accountId) setAccountId(profile.accountId);
              }}>
                <option value="">No profile</option>
                {(profiles ?? []).map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
              </select>
            </label>
            <input aria-label="New profile name" value={profileName} onChange={event => setProfileName(event.target.value)} placeholder="Profile name" />
            <button type="button" className="button button-secondary button-small" disabled={!profileName.trim()} onClick={() => void saveCurrentProfile()}>
              Save current
            </button>
            <button type="button" className="text-button" disabled={!profileId} onClick={() => void deleteProfile()}>
              Delete
            </button>
          </div>
          <div className={`import-drop ${dragging ? 'dragging' : ''}`} onDragOver={event => {
        event.preventDefault();
        setDragging(true);
      }} onDragLeave={() => setDragging(false)} onDrop={handleDrop}>
          
            {processing ? <>
                <LoaderCircle size={36} className="spin" />
                <h2>Reading file</h2>
                <p>PDF, CSV, MT940 and CAMT contents are processed locally.</p>
              </> : <>
                <div className="import-drop-icons">
                  <FileText size={30} />
                  <FileSpreadsheet size={30} />
                </div>
                <h2>Drag a bank statement here</h2>
                <p>Supports text PDFs, CSV exports, MT940 (.sta) and CAMT XML files with date, amount and description.</p>
                <button type="button" className="button button-primary" onClick={() => inputRef.current?.click()}>
                  <Upload size={17} /> Choose file
                </button>
                <input ref={inputRef} type="file" accept={fileAccept} hidden onChange={event => void loadFile(event.target.files?.[0])} />
              </>}
          </div>
          <div className="info-grid">
            <div className="info-tile">
              <ShieldCheck size={19} />
              <div><strong>Local & private</strong><p>The statement is not uploaded or stored permanently.</p></div>
            </div>
            <div className="info-tile">
              <FileText size={19} />
              <div><strong>Text PDFs only</strong><p>Scanned PDFs without a text layer cannot be imported — use the receipt scanner instead.</p></div>
            </div>
            <div className="info-tile">
              <CheckCircle2 size={19} />
              <div><strong>Duplicate protection</strong><p>Existing transactions are detected and left unselected by default.</p></div>
            </div>
          </div>
        </> : <>
          <section className="import-summary">
            <div className="import-file">
              {statement.fileType === 'pdf' ? <FileText size={20} /> : <FileSpreadsheet size={20} />}
              <div>
                <strong>{statement.fileName}</strong>
                <small>
                  {statement.rows.length} Transactions
                  {statement.iban ? ` · IBAN ${statement.iban}` : ''}
                  {' · '}
                  {statement.fromDate ? `${formatDate(statement.fromDate)} to ${formatDate(statement.toDate ?? statement.fromDate)}` : "Period unknown"}
                </small>
              </div>
            </div>
            <div className="import-kpis">
              <div><span>Expenses</span><strong>{formatMoney(statement.debitTotalMinor)}</strong></div>
              <div><span>Income</span><strong className="text-positive">{formatMoney(statement.creditTotalMinor)}</strong></div>
              <div><span>Duplicates</span><strong>{duplicateCount}</strong></div>
            </div>
          </section>

          {needsAmountChoice ? <div className="alert alert-warning amount-choice" role="alert">
              <AlertTriangle size={18} />
              <div>
                <strong>Choose how amounts are written</strong>
                <p>{statement.ambiguousAmountCount} value(s) such as “1.234” are ambiguous. Importing with the wrong format changes the amount by a factor of 1,000.</p>
                <div className="inline-actions">
                  <button type="button" className="button button-secondary button-small" onClick={() => resolveCsvAmounts('decimal')}>
                    1.234 = 1.23 (decimal)
                  </button>
                  <button type="button" className="button button-secondary button-small" onClick={() => resolveCsvAmounts('grouping')}>
                    1.234 = 1,234.00 (thousands)
                  </button>
                </div>
              </div>
            </div> : null}

          {statement.warnings.length > 0 || difference !== null ? <details className="import-warnings" open={statement.warnings.length > 0}>
              <summary>
                <AlertTriangle size={15} /> Detection notes ({statement.warnings.length + (difference !== null && Math.abs(difference) > 2 ? 1 : 0)})
              </summary>
              <ul>
                {statement.warnings.map(warning => <li key={warning}>{warning}</li>)}
                {difference !== null ? <li className={Math.abs(difference) > 2 ? 'text-negative' : 'text-positive'}>
                    Reconciliation: opening balance + income − expenses leaves a difference of {formatMoney(difference)} to the closing balance.
                    {Math.abs(difference) <= 2 ? " The statement reconciles correctly." : " Check that every row was detected."}
                  </li> : null}
              </ul>
            </details> : null}

          <div className="import-toolbar">
            <div className="import-toolbar-actions">
              <button type="button" className="text-button" onClick={selectAll}>Select all</button>
              <button type="button" className="text-button" onClick={selectNewOnly}>New only</button>
              <button type="button" className="text-button" onClick={selectNone}>None</button>
              <span className="muted">{selectedRows.length} selected</span>
            </div>
            <div className="field field-inline">
              <label htmlFor="import-target-account">Destination account</label>
              <select id="import-target-account" value={effectiveAccount} onChange={event => setAccountId(event.target.value)}>
                {accounts?.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
              </select>
            </div>
          </div>

          <section className="table-card">
            <div className="table-scroll table-tall" tabIndex={0}>
              <table className="data-table import-table">
                <caption className="sr-only">Detected statement transactions</caption>
                <thead>
                  <tr>
                    <th scope="col" className="checkbox-cell">
                      <input type="checkbox" aria-label="Select all transactions" checked={statement.rows.length > 0 && selected.size === statement.rows.length} onChange={event => event.target.checked ? selectAll() : selectNone()} />
                    
                    </th>
                    <th scope="col">Date</th>
                    <th scope="col">Description</th>
                    <th scope="col">Category</th>
                    <th scope="col" className="align-right">Amount</th>
                    <th scope="col" className="align-right">Balance</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {statement.rows.map((row, index) => {
                const duplicate = duplicateMatches[index];
                const isTransfer = row.transferLikely;
                const type = isTransfer ? 'transfer' : row.direction === 'debit' ? 'expense' : 'income';
                return <tr key={`${row.date}-${index}`} className={selected.has(index) ? '' : 'row-muted'}>
                        <td className="checkbox-cell">
                          <input type="checkbox" aria-label={`Transaction ${row.description} select`} checked={selected.has(index)} onChange={() => toggleRow(index)} />
                        
                        </td>
                        <td data-label="Date"><span className="table-date">{formatDate(row.date)}</span></td>
                        <td data-label="Description">
                          <strong className="import-description">{row.description || "Without description"}</strong>
                          {isTransfer ? <small className="table-sub">Detected as a transfer — excluded from spending and income</small> : null}
                        </td>
                        <td data-label="Category">
                          {isTransfer ? <span className="muted">—</span> : <select aria-label={`Category for ${row.description}`} value={rowCategories[index] ?? ''} onChange={event => setRowCategories({
                      ...rowCategories,
                      [index]: event.target.value
                    })}>
                          
                              <option value="">Uncategorized</option>
                              {categoryOptions(row.direction === 'debit' ? 'expense' : 'income').map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
                            </select>}
                        </td>
                        <td data-label="Amount" className="align-right">
                          <span className={`amount ${row.direction === 'credit' ? 'positive' : ''}`}>
                            {row.direction === 'credit' ? '+' : '−'}{formatMoney(row.amountMinor)}
                          </span>
                          <small className="table-sub">{type === 'transfer' ? "Transfer" : row.direction === 'credit' ? "Income" : "Expense"}</small>
                        </td>
                        <td data-label="Balance" className="align-right">
                          <span className="muted">{row.balanceMinor !== undefined ? formatMoney(row.balanceMinor) : '—'}</span>
                        </td>
                        <td data-label="Status">
                          {duplicate ? <Badge tone="warning">Possible duplicate</Badge> : <Badge tone="success">New</Badge>}
                        </td>
                      </tr>;
              })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="import-footer">
            <div>
              <div className="import-selected-total">
                <span>Selected: {selectedRows.length}</span>
                <strong>− {formatMoney(selectedDebits)}</strong>
                <strong className="text-positive">+ {formatMoney(selectedCredits)}</strong>
              </div>
              <label className="checkbox-field">
                <input type="checkbox" checked={useOpening} onChange={event => setUseOpening(event.target.checked)} disabled={statement.openingBalanceMinor === undefined} />
                <span>Opening balance ({statement.openingBalanceMinor !== undefined ? formatMoney(statement.openingBalanceMinor) : "not detected"}) as balance</span>
              </label>
              <p className="field-hint">Recommended only for a fresh account. Existing account balances would otherwise be overwritten.</p>
              <p className="field-hint">Imported period contains months up to {currentMonthLabel}. Duplicates are detected from date, amount and description.</p>
            </div>
            <button type="button" className="button button-primary button-large" onClick={() => void importSelected()} disabled={importing || selectedRows.length === 0 || !effectiveAccount || needsAmountChoice}>
              {importing ? <LoaderCircle size={18} className="spin" /> : <ArrowDownLeft size={18} />}
              {importing ? "Importing…" : `${selectedRows.length} Import transaction(s)`}
            </button>
          </section>
        </>}

      {!statement && accounts && accounts.length === 0 ? <SectionCard title="No account available" subtitle="Create an account first.">
          <EmptyState icon={<ArrowUpRight size={22} />} title="Destination account missing" text="A statement cannot be imported without an account." action={<Link to="/accounts" className="button button-primary">Create account</Link>} />
        </SectionCard> : null}
    </div>;
}