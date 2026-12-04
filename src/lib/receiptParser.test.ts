import { describe, expect, it } from 'vitest';
import { parseReceiptText } from './receiptParser';
import { validateReceipt } from './receiptValidator';

const REWE_GOLDEN_PRINTED = `REWE
REWE Regiemarkt GmbH
Wölckernstr. 9-11
90459 Nürnberg
UID Nr.: DE811274562
                         EUR
VOLLKORNTOAST           0,89 B
HIGH PROT. TORT.        1,69 B
JOGHURT MAGER           0,39 B
TORTILLA PAPRIKA        1,19 B
ERDNUSS-MAIS MIX        1,49 B
GESCHIRRTABS            3,75 A
SUMME             EUR   9,40
Geg. VISA         EUR   9,40
Steuer %   Netto  Steuer  Brutto
A= 19,0%    3,15    0,60    3,75
B=  7,0%    5,28    0,37    5,65
Gesamtbetrag 8,43   0,97    9,40
TSE-Start:  2026-11-16T16:01:28.000
TSE-Stop:   2026-11-16T16:01:54.000
16.11.2026   16:01   Bon-Nr.: 7123
Markt:4205   Kasse:1   Bed.: 282828`;

describe('REWE golden printed receipt (master prompt)', () => {
  const parsed = parseReceiptText(REWE_GOLDEN_PRINTED, { fallbackYear: 2026 });

  it('resolves the brand, legal name, address and store numbers', () => {
    expect(parsed.merchant).toBe('REWE');
    expect(parsed.merchant).not.toBe('Netto');
    expect(parsed.merchantLegalName).toMatch(/REWE Regiemarkt GmbH/);
    expect(parsed.address).toMatch(/Wölckernstr\. 9-11/);
    expect(parsed.postcode).toBe('90459');
    expect(parsed.city).toBe('Nürnberg');
    expect(parsed.vatId).toBe('DE811274562');
    expect(parsed.branch).toBe('4205');
    expect(parsed.till).toBe('1');
    expect(parsed.receiptNumber).toBe('7123');
  });

  it('uses the printed date and time', () => {
    expect(parsed.date).toBe('2026-11-16');
    expect(parsed.time).toBe('16:01');
  });

  it('extracts all six products with original uppercase text and tax class', () => {
    expect(parsed.items.map((item) => [item.description, item.amountMinor, item.taxClass])).toEqual([
      ['Vollkorntoast', 89, 'B'],
      ['High Prot. Tort.', 169, 'B'],
      ['Joghurt Mager', 39, 'B'],
      ['Tortilla Paprika', 119, 'B'],
      ['Erdnuss-Mais Mix', 149, 'B'],
      ['Geschirrtabs', 375, 'A'],
    ]);
    expect(parsed.items[0].originalDescription).toBe('VOLLKORNTOAST');
    expect(parsed.items[5].originalDescription).toBe('GESCHIRRTABS');
  });

  it('reads total, card payment and full VAT table', () => {
    expect(parsed.totalMinor).toBe(940);
    expect(parsed.itemSumMinor).toBe(940);
    expect(parsed.paymentMethod).toMatch(/visa|card|karte/i);
    expect(parsed.paymentMethod).not.toBe('Cash');
    expect(parsed.vatBreakdown).toEqual([
      { code: 'A', rate: 19, netMinor: 315, taxMinor: 60, grossMinor: 375 },
      { code: 'B', rate: 7, netMinor: 528, taxMinor: 37, grossMinor: 565 },
    ]);
    expect(parsed.vatAmountMinor).toBe(97);
    expect(validateReceipt(parsed).ok).toBe(true);
  });
});

describe('brand resolution', () => {
  it('fuzzy-matches REWF and spaced R E W E without picking the Netto tax header', () => {
    const fuzzy = parseReceiptText(`REWF
Markt 12
Netto Steuer Brutto
VOLLKORNTOAST 0,89 B
SUMME 0,89`, { fallbackYear: 2026 });
    expect(fuzzy.merchant).toBe('REWE');

    const spaced = parseReceiptText(`R E W E
Hauptstr. 1
MILCH 1,19 B
SUMME 1,19`, { fallbackYear: 2026 });
    expect(spaced.merchant).toBe('REWE');
  });

  it('keeps Netto Marken-Discount as a real merchant', () => {
    const parsed = parseReceiptText(`Netto Marken-Discount
Filiale 4711
MILCH 1,19 B
SUMME 1,19`, { fallbackYear: 2026 });
    expect(parsed.merchant).toBe('Netto');
  });

  it.each([
    ['ALDI', 'ALDI SUED\nMILCH 1,19\nSUMME 1,19'],
    ['Lidl', 'Lidl\nBROT 2,49\nSUMME 2,49'],
    ['Penny', 'Penny-Markt GmbH\nEIER 2,99\nSUMME 2,99'],
    ['Kaufland', 'Kaufland\nREIS 3,29\nSUMME 3,29'],
    ['Rossmann', 'Rossmann\nSHAMPOO 3,49\nSUMME 3,49'],
    ['EDEKA', 'EDEKA\nOBST 4,19\nSUMME 4,19'],
    ['dm-drogerie markt', 'dm-drogerie markt\nZAHNPASTA 1,95\nSUMME 1,95'],
  ])('recognizes %s', (expected, text) => {
    expect(parseReceiptText(text, { fallbackYear: 2026 }).merchant).toBe(expected);
  });
});

const REWE_RECEIPT = `REWE Regiemarkt GmbH
Wölckernstr. 9-11
90459 Nürnberg
UID: DE811274562
Markt 4205   Kasse 1
Bon-Nr. 7123
Datum: 16.11.2026 16:01

Vollkorntoast                 0,89 B
High Prot. Tort.              1,69 B
Joghurt Mager                 0,39 B
Tortilla Paprika              1,19 B
Erdnuss-Mais Mix              1,49 B
Geschirrtabs                  3,75 A
SUMME                         9,40

A 19%                         3,15    0,60    3,75
B  7%                         5,28    0,37    5,65
Geg. VISA                     9,40
TSE-Start: 16.11.2026 16:49
Beleg-Nr.: 7123`;

const REWE_ITEMS = [
  ['Vollkorntoast', 89, 'B'],
  ['High Prot. Tort.', 169, 'B'],
  ['Joghurt Mager', 39, 'B'],
  ['Tortilla Paprika', 119, 'B'],
  ['Erdnuss-Mais Mix', 149, 'B'],
  ['Geschirrtabs', 375, 'A'],
] as const;

describe('REWE receipt', () => {
  const parsed = parseReceiptText(REWE_RECEIPT, { fallbackYear: 2026 });

  it('reads the merchant and not a tax or payment line', () => {
    expect(parsed.merchant).toBe('REWE');
    expect(parsed.merchantRaw).toMatch(/REWE Regiemarkt/i);
    expect(parsed.merchant).not.toBe('Netto');
  });

  it('reads the printed date and time, not the TSE end time', () => {
    expect(parsed.date).toBe('2026-11-16');
    expect(parsed.time).toBe('16:01');
  });

  it('reads every item exactly once', () => {
    expect(parsed.items.map((item) => [item.description, item.amountMinor, item.vatCode])).toEqual(REWE_ITEMS);
  });

  it('reads the total and card payment', () => {
    expect(parsed.totalMinor).toBe(940);
    expect(parsed.paymentMethod).toMatch(/visa|card|karte/i);
    expect(parsed.paymentMethod).not.toBe('Cash');
  });

  it('reads the VAT table', () => {
    expect(parsed.vatBreakdown).toEqual([
      { code: 'A', rate: 19, netMinor: 315, taxMinor: 60, grossMinor: 375 },
      { code: 'B', rate: 7, netMinor: 528, taxMinor: 37, grossMinor: 565 },
    ]);
    expect(parsed.vatAmountMinor).toBe(97);
  });

  it('passes its own reconciliation checks', () => {
    expect(validateReceipt(parsed).ok).toBe(true);
  });
});

describe('noisy receipts', () => {
  it('keeps item names split over two lines and repeated names', () => {
    const parsed = parseReceiptText(`EDEKA
Datum 03.02.2026 09:15
BIO VOLLMILCH
1,29 B
BIO VOLLMILCH
1,29 B
BIO VOLLMILCH 2 Stk x 0,89
1,78 B
SUMME 4,36
Geg. Bar 4,36`);
    expect(parsed.merchant).toBe('EDEKA');
    expect(parsed.items).toHaveLength(3);
    expect(parsed.items[0].description).toBe('Bio Vollmilch');
    expect(parsed.items[1].description).toBe('Bio Vollmilch');
    expect(parsed.items[2].description).toMatch(/Bio Vollmilch|2 Stk/i);
    expect(parsed.items[0].originalDescription).toBe('BIO VOLLMILCH');
    expect(parsed.items[2].quantity).toBe(2);
    expect(parsed.items[2].unitPriceMinor).toBe(89);
  });

  it('keeps discounts, deposits and negative returns instead of dropping them', () => {
    const parsed = parseReceiptText(`Lidl
12.03.2026
Cola 1,49 B
Pfand 0,25 A
Rabatt -0,50 B
Leergut -0,25 A
SUMME 0,99`);
    expect(parsed.items.some((item) => item.kind === 'deposit' && item.amountMinor === 25)).toBe(true);
    expect(parsed.items.some((item) => item.kind === 'discount' && item.amountMinor === -50)).toBe(true);
    expect(parsed.items.some((item) => /Leergut/i.test(item.description) && item.amountMinor === -25)).toBe(true);
  });

  it('reads English invoices', () => {
    const parsed = parseReceiptText(`Fresh Market Ltd
123 High Street
London SW1A 1AA
VAT ID GB123456789
Invoice date: 14 October 2026
Organic apples 2.50
Sourdough bread 4.00
TOTAL £6.50
Paid by Visa 6.50`);
    expect(parsed.merchant).toMatch(/Fresh Market/i);
    expect(parsed.date).toBe('2026-10-14');
    expect(parsed.currency).toBe('GBP');
    expect(parsed.totalMinor).toBe(650);
    expect(parsed.items).toHaveLength(2);
    expect(parsed.paymentMethod).toMatch(/visa|card/i);
  });

  it('reads Hindi bills in Devanagari', () => {
    const parsed = parseReceiptText(`श्री गणेश किराना स्टोर
दिनांक: 12/03/2026
चावल 2 किलो    ₹120.00
दाल 1 किलो     ₹85.50
साबुन          ₹45.00
कुल योग        ₹250.50`, { fallbackYear: 2026 });
    expect(parsed.merchant).toBeTruthy();
    expect(parsed.date).toBe('2026-03-12');
    expect(parsed.currency).toBe('INR');
    expect(parsed.totalMinor).toBe(25050);
    expect(parsed.items).toHaveLength(3);
    expect(parsed.items.reduce((sum, item) => sum + item.amountMinor, 0)).toBe(25050);
  });

  it('handles a tax letter printed before the price', () => {
    const parsed = parseReceiptText(`REWE
VOLLKORNTOAST B 0,89
SUMME 0,89`, { fallbackYear: 2026 });
    expect(parsed.items[0].description).toBe('Vollkorntoast');
    expect(parsed.items[0].taxClass).toBe('B');
    expect(parsed.items[0].amountMinor).toBe(89);
  });
});

describe('column and OCR-order layouts', () => {
  it('strips quantity and rate columns from English item names', () => {
    const parsed = parseReceiptText(`FRESH MART
Bill No: FM-88421
18/11/2026 14:32
ITEM QTY RATE AMOUNT
Whole Milk 1L 2 1.89 3.78
Brown Bread 1 2.49 2.49
Reusable Bag 1 0.25 @.25
VAT 7% 1.07
Total Due 7.59`, { fallbackYear: 2026 });
    expect(parsed.items.map((item) => [item.description, item.quantity, item.unitPriceMinor, item.amountMinor])).toEqual([
      ['Whole Milk 1L', 2, 189, 378],
      ['Brown Bread', 1, 249, 249],
      ['Reusable Bag', 1, 25, 25],
    ]);
  });

  it('reads Indian MRP/RATE/AMOUNT tables and GST totals', () => {
    const parsed = parseReceiptText(`SHREE SUPER MARKET
GSTIN: 29ABCDE1234F1Z5
Bill No: 1024
18-11-2026 14:35
ITEM QTY MRP RATE AMOUNT
Basmati Rice 5kg 1 550 520 520.00
Toor Dal 1kg 2 180 170 340.00
Biscuits 3 40 35 105.00
Sub Total 965.00
CGST 2.5%
24.13
SGST 2.5%
24.13
Round Off 0.26
Grand Total 1,013.00
Paid by UP! 1,013.00`, { fallbackYear: 2026 });
    expect(parsed.currency).toBe('INR');
    expect(parsed.vatId).toBe('29ABCDE1234F1Z5');
    expect(parsed.vatRate).toBe(5);
    expect(parsed.vatAmountMinor).toBe(4826);
    expect(parsed.items.map((item) => [item.description, item.quantity, item.unitPriceMinor, item.amountMinor])).toEqual([
      ['Basmati Rice 5kg', 1, 52000, 52000],
      ['Toor Dal 1kg', 2, 17000, 34000],
      ['Biscuits', 3, 3500, 10500],
      ['Round Off', undefined, undefined, -26],
    ]);
    expect(parsed.paymentMethod).toBe('UPI');
  });

  it('re-attaches a name printed after its price during OCR', () => {
    const parsed = parseReceiptText(`FRESH MART
18/11/2026
Whole Milk 1L 2 1.89 3.78
1 2.49 2.49
Brown Bread
4008 3 1.10 3.30
Tomato Soup
-@.50
Discount coupon
Total Due 9.57`, { fallbackYear: 2026 });
    expect(parsed.items.map((item) => [item.description, item.quantity, item.amountMinor])).toEqual([
      ['Whole Milk 1L', 2, 378],
      ['Brown Bread', 1, 249],
      ['Tomato Soup', 3, 330],
      ['Discount coupon', undefined, -50],
    ]);
  });

  it('skips MRP and rate metadata lines instead of turning them into items', () => {
    const parsed = parseReceiptText(`SHREE SUPER MARKET
AASHIRVAAD ATTA 5KG
MRP 550.00
Rate 520.00
1 520.00 520.00
TATA SALT 1KG
MRP 30.00
2 28.00 56.00
Grand Total 576.00`, { fallbackYear: 2026 });
    expect(parsed.items.map((item) => [item.description, item.quantity, item.amountMinor])).toEqual([
      ['Aashirvaad Atta 5kg', 1, 52000],
      ['Tata Salt 1kg', 2, 5600],
    ]);
  });

  it('ignores HSN codes printed between the product name and its price columns', () => {
    const parsed = parseReceiptText(`DMART
AASHIRVAAD ATTA 5KG HSN 1101 1 245.00 245.00
TATA SALT 1KG HSN 2501 2 28.00 56.00
Grand Total Rs. 301.00`, { fallbackYear: 2026 });
    expect(parsed.currency).toBe('INR');
    expect(parsed.items.map((item) => [item.description, item.quantity, item.unitPriceMinor, item.amountMinor])).toEqual([
      ['Aashirvaad Atta 5kg', 1, 24500, 24500],
      ['Tata Salt 1kg', 2, 2800, 5600],
    ]);
  });

  it('joins a wrapped product name with its size line', () => {
    const parsed = parseReceiptText(`DMART
AASHIRVAAD ATTA
5KG 1 245.00 245.00
1. TATA SALT 1KG 2 x 28.00 56.00
Grand Total 301.00`, { fallbackYear: 2026 });
    expect(parsed.items.map((item) => [item.description, item.quantity, item.unitPriceMinor, item.amountMinor])).toEqual([
      ['Aashirvaad Atta 5kg', 1, 24500, 24500],
      ['Tata Salt 1kg', 2, 2800, 5600],
    ]);
  });
});
