import { describe, expect, it } from 'vitest';
import {
  breakdownLines,
  callCharge,
  perMinute,
  startedMinuteNote,
  type PriceBreakdown,
} from './price-breakdown';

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

describe('callCharge', () => {
  it('charges the network per started minute and the rest by the second', () => {
    const c = callCharge('0.050463', '0.040563', 31);
    expect(c.minutes).toBe(1);
    expect(c.bySecond).toBeCloseTo(0.005115, 6);
    expect(c.exact).toBeCloseTo(0.045678, 6);
    expect(callCharge('0.050463', '0.040563', 61).minutes).toBe(2);
    expect(callCharge('0.050463', '0.040563', 120).exact).toBeCloseTo(0.100926, 6);
  });

  it('is entirely by the second for a call quoted before the rule', () => {
    expect(callCharge('0.138016', null, 31).exact).toBeCloseTo(0.071308, 6);
  });
});

describe('startedMinuteNote', () => {
  it('names the amount, and says nothing when nothing is charged that way', () => {
    const t = (k: string) => (k === 'phone.startedMinute' ? 'network {network}' : k);
    expect(startedMinuteNote('0.040563', t)).toBe('network $0.0406');
    expect(startedMinuteNote(null, t)).toBeNull();
    expect(startedMinuteNote('0', t)).toBeNull();
  });
});
