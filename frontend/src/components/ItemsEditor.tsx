import { useEffect, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Plus, Trash2, TriangleAlert, Undo2 } from 'lucide-react';
import type { Category, ReceiptItem } from '../types';
import { VAT_RATES } from '../lib/constants';
import { formatMoney, minorToInput, parseAmountToMinor } from '../lib/money';

export type EditableReceiptItem = Omit<ReceiptItem, 'id'> & { id?: string };

export function itemsTotalMinor(items: readonly EditableReceiptItem[]): number {
  return items.reduce((sum, item) => sum + item.amountMinor, 0);
}

export function autoTitleFromItems(items: readonly EditableReceiptItem[]): string {
  return items
    .filter((item) => item.description.trim() && (item.kind ?? 'product') === 'product')
    .slice(0, 4)
    .map((item) => item.description.trim())
    .join(' · ');
}

function ItemRow({
  item,
  index,
  count,
  currency,
  categories,
  showCategory,
  onChange,
  onMove,
  onRemove,
}: {
  item: EditableReceiptItem;
  index: number;
  count: number;
  currency: string;
  categories?: Category[];
  showCategory: boolean;
  onChange: (index: number, patch: Partial<EditableReceiptItem>) => void;
  onMove: (index: number, direction: -1 | 1) => void;
  onRemove: (index: number) => void;
}) {
  const [quantity, setQuantity] = useState(item.quantity !== undefined ? String(item.quantity) : '');
  const [unitPrice, setUnitPrice] = useState(item.unitPriceMinor !== undefined ? minorToInput(item.unitPriceMinor) : '');
  const [amount, setAmount] = useState(minorToInput(item.amountMinor));

  useEffect(() => setQuantity(item.quantity !== undefined ? String(item.quantity) : ''), [item.quantity]);
  useEffect(() => setUnitPrice(item.unitPriceMinor !== undefined ? minorToInput(item.unitPriceMinor) : ''), [item.unitPriceMinor]);
  useEffect(() => setAmount(minorToInput(item.amountMinor)), [item.amountMinor]);

  function commitQuantity() {
    const parsed = quantity.trim() ? Number(quantity.replace(',', '.')) : undefined;
    const nextQuantity = parsed !== undefined && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
    const patch: Partial<EditableReceiptItem> = { quantity: nextQuantity };
    const unit = parseAmountToMinor(unitPrice);
    if (nextQuantity && unit !== null) patch.amountMinor = Math.round(nextQuantity * unit);
    onChange(index, patch);
  }

  function commitUnitPrice() {
    const parsed = parseAmountToMinor(unitPrice);
    const patch: Partial<EditableReceiptItem> = { unitPriceMinor: parsed !== null ? Math.abs(parsed) : undefined };
    if (parsed !== null && item.quantity) patch.amountMinor = Math.round(item.quantity * Math.abs(parsed));
    onChange(index, patch);
  }

  function commitAmount() {
    const parsed = parseAmountToMinor(amount);
    if (parsed === null) {
      setAmount(minorToInput(item.amountMinor));
      return;
    }
    onChange(index, {
      amountMinor: parsed,
      kind: parsed < 0 ? 'discount' : item.kind === 'discount' ? 'product' : item.kind,
    });
  }

  return (
    <li className={`receipt-item-editor kind-${item.kind ?? 'product'}`}>
      <div className="receipt-item-main">
        <label className="receipt-item-description">
          <span>Item {index + 1}</span>
          <input
            value={item.description}
            onChange={(event) => onChange(index, {
              description: event.target.value,
              ...(item.originalDescription === undefined && item.originalText ? { originalDescription: item.originalText } : {}),
            })}
            placeholder="Product name"
            aria-label={`Item ${index + 1} description`}
          />
        </label>
        <div className="receipt-item-controls">
          <label><span>Qty</span><input inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value)} onBlur={commitQuantity} aria-label="Quantity" /></label>
          <label><span>Unit price</span><input inputMode="decimal" value={unitPrice} onChange={(event) => setUnitPrice(event.target.value)} onBlur={commitUnitPrice} placeholder="0,00" aria-label="Unit price" /></label>
          <label><span>Total</span><input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} onBlur={commitAmount} placeholder="0,00" aria-label="Line total" /></label>
          <label>
            <span>Type</span>
            <select value={item.kind ?? 'product'} onChange={(event) => onChange(index, { kind: event.target.value as ReceiptItem['kind'] })} aria-label="Line type">
              <option value="product">Product</option>
              <option value="discount">Discount</option>
              <option value="deposit">Deposit</option>
              <option value="fee">Fee</option>
            </select>
          </label>
          <label>
            <span>VAT</span>
            <select
              value={item.vatRate ?? ''}
              onChange={(event) => onChange(index, { vatRate: event.target.value ? Number(event.target.value) : undefined, taxClass: event.target.value ? item.taxClass : undefined })}
              aria-label="VAT rate"
            >
              <option value="">-</option>
              {VAT_RATES.map((rate) => <option key={rate} value={rate}>{rate} %</option>)}
            </select>
          </label>
          {showCategory ? (
            <label>
              <span>Category</span>
              <select value={item.categoryId ?? ''} onChange={(event) => onChange(index, { categoryId: event.target.value || undefined })} aria-label="Item category">
                <option value="">Use expense category</option>
                {(categories ?? []).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select>
            </label>
          ) : null}
        </div>
      </div>
      <div className="receipt-item-actions">
        <span className="item-line-total">{formatMoney(item.amountMinor, currency)}</span>
        <button type="button" className="icon-button icon-button-small" disabled={index === 0} onClick={() => onMove(index, -1)} aria-label="Move item up"><ChevronUp size={14} /></button>
        <button type="button" className="icon-button icon-button-small" disabled={index === count - 1} onClick={() => onMove(index, 1)} aria-label="Move item down"><ChevronDown size={14} /></button>
        <button type="button" className="icon-button icon-button-small danger" onClick={() => onRemove(index)} aria-label="Remove item"><Trash2 size={14} /></button>
      </div>
    </li>
  );
}

export function ItemsEditor({
  items,
  onChange,
  currency,
  categories,
  targetTotalMinor,
  targetLabel,
  onUseItemsTotal,
  onAddOtherLine,
  emptyText = 'No items yet. Add them to keep a product-level record.',
}: {
  items: EditableReceiptItem[];
  onChange: (items: EditableReceiptItem[]) => void;
  currency: string;
  categories?: Category[];
  targetTotalMinor?: number;
  targetLabel?: string;
  onUseItemsTotal?: () => void;
  onAddOtherLine?: (differenceMinor: number) => void;
  emptyText?: string;
}) {
  const [lastRemoved, setLastRemoved] = useState<{ item: EditableReceiptItem; index: number } | null>(null);
  const total = itemsTotalMinor(items);
  const difference = targetTotalMinor === undefined ? 0 : targetTotalMinor - total;
  const tolerance = targetTotalMinor === undefined ? 0 : Math.max(5, Math.round(Math.abs(targetTotalMinor) * 0.01));
  const mismatched = targetTotalMinor !== undefined && Math.abs(difference) > tolerance;
  const showCategory = Boolean(categories?.length);

  function update(index: number, patch: Partial<EditableReceiptItem>) {
    onChange(items.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));
  }

  function add() {
    onChange([...items, {
      description: '',
      amountMinor: 0,
      confidence: 1,
      kind: 'product',
      originalText: '',
      sortOrder: items.length,
      categoryId: undefined,
    }]);
  }

  function remove(index: number) {
    const removed = items[index];
    setLastRemoved({ item: removed, index });
    onChange(items.filter((_item, itemIndex) => itemIndex !== index).map((item, itemIndex) => ({ ...item, sortOrder: itemIndex })));
  }

  function undoRemove() {
    if (!lastRemoved) return;
    const next = [...items];
    next.splice(Math.min(lastRemoved.index, next.length), 0, lastRemoved.item);
    onChange(next.map((item, index) => ({ ...item, sortOrder: index })));
    setLastRemoved(null);
  }

  function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next.map((item, itemIndex) => ({ ...item, sortOrder: itemIndex })));
  }

  return (
    <div className="items-editor">
      <div className="section-mini-head">
        <div>
          <strong>Items ({items.length})</strong>
          <p className="field-hint">Product names stay exactly as printed on the receipt. Edit anything the scanner read incorrectly.</p>
        </div>
        <button type="button" className="button button-secondary button-small" onClick={add}><Plus size={14} /> Add item</button>
      </div>
      {items.length === 0 ? <p className="inline-empty">{emptyText}</p> : (
        <ul className="receipt-items receipt-item-list">
          {items.map((item, index) => (
            <ItemRow
              key={item.id ?? `${item.originalText ?? ''}-${index}`}
              item={item}
              index={index}
              count={items.length}
              currency={currency}
              categories={categories}
              showCategory={showCategory}
              onChange={update}
              onMove={move}
              onRemove={remove}
            />
          ))}
        </ul>
      )}
      {lastRemoved ? (
        <div className="items-undo" role="status">
          <span>Item removed.</span>
          <button type="button" className="text-button" onClick={undoRemove}><Undo2 size={14} /> Undo</button>
        </div>
      ) : null}
      <div className={`receipt-items-summary ${mismatched ? 'is-mismatched' : ''}`}>
        <span>Items total <strong>{formatMoney(total, currency)}</strong>{targetTotalMinor !== undefined ? <> · {targetLabel ?? 'Receipt'} {formatMoney(targetTotalMinor, currency)}</> : null}</span>
        {targetTotalMinor !== undefined ? (
          mismatched
            ? <span className="items-reconcile"><TriangleAlert size={14} /> Difference {formatMoney(Math.abs(difference), currency)}</span>
            : <span className="items-reconcile is-ok"><CheckCircle2 size={14} /> Matches</span>
        ) : null}
      </div>
      {mismatched ? (
        <div className="items-quick-fixes">
          {onUseItemsTotal ? <button type="button" className="text-button" onClick={onUseItemsTotal}>Set total to items total</button> : null}
          {onAddOtherLine ? <button type="button" className="text-button" onClick={() => onAddOtherLine(difference)}>Add an “Other” line for {formatMoney(Math.abs(difference), currency)}</button> : null}
          {onUseItemsTotal && !onAddOtherLine ? <button type="button" className="text-button" onClick={onUseItemsTotal}>Edit items</button> : null}
        </div>
      ) : null}
    </div>
  );
}
