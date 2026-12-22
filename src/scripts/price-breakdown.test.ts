import { describe, expect, it } from 'vitest';
import { breakdownLines, perMinute, type PriceBreakdown } from './price-breakdown';

/** The Premium quote of 22 Dec 2026, as the server sends it. */
const premium: PriceBreakdown = {
  translation: '0.101750',
  destination: '0.029013',
  stale_margin: '0.007253',
  recording: '0',
  other: '0.000000',
  total: '0.138016',
};
const printedSum = (b: PriceBreakdown) => {
  const lines = breakdownLines(b);
  const cents = (s: string) => Math.round(Number(s.slice(1)) * 10_000);
  const total = cents(lines[lines.length - 1].amount);
  const sum = lines.slice(0, -1).reduce((n, l) => n + cents(l.amount), 0);
  return { sum, total };
};

describe('breakdownLines', () => {
  it('prints lines that add up to the printed total', () => {
    const { sum, total } = printedSum(premium);
    expect(total).toBe(1380);
    expect(sum).toBe(total);
  });

  it('still adds up when every line rounds the same way', () => {
    const awkward = {
      translation: '0.00005',
      destination: '0.00005',
      stale_margin: '0.00005',
      recording: '0.00005',
      other: '0.00005',
      total: '0.00025',
    };
    const { sum, total } = printedSum(awkward);
    expect(sum).toBe(total);
  });

  it('leaves out a safety margin or a recording that is not there', () => {
    const keys = breakdownLines({ ...premium, stale_margin: '0' }).map((l) => l.key);
    expect(keys).toEqual(['translation', 'destination', 'other', 'total']);
    expect(breakdownLines({ ...premium, recording: '0.00275' }).map((l) => l.key)).toContain(
      'recording',
    );
  });

  it('reads an older server that has no recording line', () => {
    const { recording: _, ...old } = premium;
    expect(printedSum(old).sum).toBe(1380);
  });
});

describe('perMinute', () => {
  it('never prints a number it was not given', () => {
    expect(perMinute(null)).toBe('—');
    expect(perMinute('x')).toBe('—');
    expect(perMinute('0.0211')).toBe('$0.0211');
  });
});
