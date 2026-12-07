import { describe, expect, it } from 'vitest';
import {
  convertMinor,
  fromBaseMinor,
  parseAmountDetailed,
  parseAmountToMinor,
  toBaseMinor,
} from './money';

describe('amount parsing', () => {
  it('reads German and international decimal formats', () => {
    expect(parseAmountToMinor('1.234,56')).toBe(123_456);
    expect(parseAmountToMinor('1,234.56')).toBe(123_456);
    expect(parseAmountToMinor('1234,56')).toBe(123_456);
    expect(parseAmountToMinor('1234.56')).toBe(123_456);
    expect(parseAmountToMinor('€ 1.234,56')).toBe(123_456);
    expect(parseAmountToMinor('12,5')).toBe(1_250);
  });

  it('handles grouping, signs, and rounding', () => {
    expect(parseAmountToMinor('1.234.567')).toBe(123_456_700);
    expect(parseAmountToMinor('1,234,567.89')).toBe(123_456_789);
    expect(parseAmountToMinor('-1.234,56')).toBe(-123_456);
    expect(parseAmountToMinor('12,50-')).toBe(-1_250);
    expect(parseAmountToMinor('(12,50)')).toBe(1_250);
    expect(parseAmountToMinor('1,005')).toBe(101);
    expect(parseAmountToMinor('1.999')).toBe(200);
  });

  it('reports three-digit ambiguity instead of guessing silently', () => {
    const parsed = parseAmountDetailed('1.234');
    expect(parsed).toEqual({
      minor: 123,
      ambiguous: true,
      alternatives: [123, 123_400],
    });
    expect(parseAmountToMinor('1.234', 'grouping')).toBe(123_400);
  });

  it('returns null for invalid or empty input', () => {
    expect(parseAmountToMinor('')).toBeNull();
    expect(parseAmountToMinor('not an amount')).toBeNull();
    expect(parseAmountToMinor('1,2,3')).toBeNull();
  });
});

describe('minor-unit conversion', () => {
  it('converts through EUR without floating-point drift', () => {
    expect(convertMinor(10_000, 'EUR', 'INR', { EUR: 1, INR: 90 })).toBe(900_000);
    expect(convertMinor(900_000, 'INR', 'EUR', { EUR: 1, INR: 90 })).toBe(10_000);
    expect(convertMinor(123_456, 'EUR', 'USD', { EUR: 1, USD: 1.1 })).toBe(135_802);
    expect(fromBaseMinor(10_000, 'INR', 90)).toBe(900_000);
    expect(toBaseMinor(900_000, 'INR', 90)).toBe(10_000);
  });

  it('returns zero for invalid rates or unsafe input', () => {
    expect(toBaseMinor(100, 'INR', 0)).toBe(0);
    expect(fromBaseMinor(100, 'USD', Number.NaN)).toBe(0);
    expect(convertMinor(1.5, 'EUR', 'USD', { EUR: 1, USD: 1.1 })).toBe(0);
  });
});
