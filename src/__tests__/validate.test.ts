import { describe, it, expect } from 'vitest';
import {
  parseMoney, isOneOf, str, optStr, strList, imageList, priceRangeFor,
  escapeLike, clampInt, CONDITIONS,
} from '@/lib/validate';

describe('parseMoney', () => {
  it.each([
    [5, 5], [19.99, 19.99], ['25', 25], [' 12.5 ', 12.5], ['1e1', 10], [50_000, 50_000], [1, 1],
  ])('accepts %j -> %j', (input, out) => {
    expect(parseMoney(input)).toBe(out);
  });

  it('rounds to 2 decimal places (cents)', () => {
    expect(parseMoney(10.994)).toBe(10.99);
    expect(parseMoney('10.999')).toBe(11);
    expect(parseMoney(10.006)).toBe(10.01);
  });

  it.each([0, -5, -0.01, NaN, Infinity, -Infinity, 50_000.01, 1e9, Number.MAX_VALUE])(
    'rejects out-of-range or non-finite number %j',
    v => expect(parseMoney(v)).toBeNull(),
  );

  it.each(['', '   ', 'abc', '12abc', 'NaN', 'Infinity', null, undefined, {}, [], [5], true])(
    'rejects non-numeric input %j',
    v => expect(parseMoney(v)).toBeNull(),
  );

  it('enforces custom min/max inclusively', () => {
    expect(parseMoney(0, { min: 0 })).toBe(0);
    expect(parseMoney(0.99, { min: 1 })).toBeNull();
    expect(parseMoney(1, { min: 1 })).toBe(1);
    expect(parseMoney(100, { max: 100 })).toBe(100);
    expect(parseMoney(100.01, { max: 100 })).toBeNull();
  });

  it('applies min/max after rounding to cents', () => {
    expect(parseMoney(0.999)).toBe(1); // rounds up to the minimum
    expect(parseMoney(0.994)).toBeNull(); // rounds to 99 cents, below min
  });
});

describe('isOneOf', () => {
  it('accepts members and rejects everything else', () => {
    expect(isOneOf('new', CONDITIONS)).toBe(true);
    expect(isOneOf('broken', CONDITIONS)).toBe(false);
    expect(isOneOf('NEW', CONDITIONS)).toBe(false);
    expect(isOneOf(undefined, CONDITIONS)).toBe(false);
    expect(isOneOf(1, ['1'] as const)).toBe(false);
  });
  it('does not match inherited object keys', () => {
    expect(isOneOf('toString', ['a'] as const)).toBe(false);
  });
});

describe('str / optStr', () => {
  it('str trims and bounds length after trimming', () => {
    expect(str('  hi  ', 5)).toBe('hi');
    expect(str('  abcde  ', 5)).toBe('abcde');
    expect(str('abcdef', 5)).toBeNull();
  });
  it('str rejects empty, whitespace and non-strings', () => {
    expect(str('', 5)).toBeNull();
    expect(str('   ', 5)).toBeNull();
    expect(str(42, 5)).toBeNull();
    expect(str(null, 5)).toBeNull();
  });
  it('optStr maps undefined/null/empty to empty string', () => {
    expect(optStr(undefined, 5)).toBe('');
    expect(optStr(null, 5)).toBe('');
    expect(optStr('', 5)).toBe('');
  });
  it('optStr rejects over-long and non-string values', () => {
    expect(optStr('abcdef', 5)).toBeNull();
    expect(optStr(5, 5)).toBeNull();
  });
});

describe('strList / imageList', () => {
  it('strList bounds item count and length', () => {
    expect(strList(['a', 'b'], 2, 3)).toEqual(['a', 'b']);
    expect(strList(['a', 'b', 'c'], 2, 3)).toBeNull();
    expect(strList(['abcd'], 2, 3)).toBeNull();
    expect(strList([''], 2, 3)).toBeNull();
    expect(strList([1], 2, 3)).toBeNull();
    expect(strList('a', 2, 3)).toBeNull();
  });
  const blob = 'https://abc123.public.blob.vercel-storage.com/x.jpg';
  it('imageList accepts blob and unsplash https images only', () => {
    expect(imageList([blob])).toEqual([blob]);
    expect(imageList(['https://images.unsplash.com/photo-1'])).toHaveLength(1);
    expect(imageList(['https://evil.example/x.jpg'])).toBeNull();
    expect(imageList(['http://images.unsplash.com/photo-1'])).toBeNull();
    expect(imageList(['javascript:alert(1)'])).toBeNull();
    expect(imageList(['not a url'])).toBeNull();
  });
  it('imageList requires 1..max images', () => {
    expect(imageList([])).toBeNull();
    expect(imageList(Array(11).fill(blob))).toBeNull();
    expect(imageList(Array(10).fill(blob))).toHaveLength(10);
    expect(imageList(blob)).toBeNull();
  });
});

describe('priceRangeFor', () => {
  it.each([
    [0, 0], [24.99, 0], [25, 1], [74.99, 1], [75, 2], [199.99, 2], [200, 3], [499.99, 3], [500, 4], [10_000, 4],
  ])('price %d -> tier %d', (p, tier) => expect(priceRangeFor(p)).toBe(tier));
});

describe('escapeLike / clampInt', () => {
  it('escapes LIKE wildcards and backslashes', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
    expect(escapeLike('plain')).toBe('plain');
  });
  it('clamps and defaults', () => {
    expect(clampInt('5', 10, 1, 20)).toBe(5);
    expect(clampInt('500', 10, 1, 20)).toBe(20);
    expect(clampInt('-3', 10, 1, 20)).toBe(1);
    expect(clampInt('abc', 10, 1, 20)).toBe(10);
    expect(clampInt(null, 10, 1, 20)).toBe(10);
    expect(clampInt(undefined, 10, 1, 20)).toBe(10);
  });
});
