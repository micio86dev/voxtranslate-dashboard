/**
 * How a per-minute price is made up, for every screen that shows one.
 *
 * The dialer, the admin check and the finished call used to describe the same price with
 * different numbers: one showed what the customer pays for a line, another what the carrier
 * charges us, under the same word. This is the one place that turns the server's lines into
 * what is printed, and printed lines always add up to the printed total.
 */

export interface PriceBreakdown {
  translation: string | number;
  destination: string | number;
  stale_margin: string | number;
  /** Absent on a server older than the split; it was part of `other`. */
  recording?: string | number;
  other: string | number;
  total: string | number;
}

export interface BreakdownLine {
  /** Key under `phone.breakdown`. */
  key: 'translation' | 'destination' | 'staleMargin' | 'recording' | 'other' | 'total';
  amount: string;
}

/** Ten-thousandths of a dollar: the precision every per-minute price is shown at. */
const UNITS = 10_000;
const units = (v: string | number | undefined): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.round(n * UNITS) : 0;
};

export function perMinute(v: string | number | null | undefined): string {
  return v == null || !Number.isFinite(Number(v)) ? '—' : `$${Number(v).toFixed(4)}`;
}

export interface CallCharge {
  /** Minutes started: what the network part is charged for. */
  minutes: number;
  /** Network price per started minute. Zero on a call charged entirely by the second. */
  network: number;
  /** What the rest came to, by the second. */
  bySecond: number;
  /** Before rounding up to a whole credit. */
  exact: number;
}

/** What a finished call owed, by the server's rule (`pricing::owed_with_started_minutes`). */
export function callCharge(
  price: string | number,
  perStartedMinute: string | number | null | undefined,
  seconds: number,
): CallCharge {
  const total = Number(price) || 0;
  const network = Math.min(Math.max(Number(perStartedMinute ?? 0) || 0, 0), total);
  const minutes = Math.ceil(seconds / 60);
  const bySecond = ((total - network) * seconds) / 60;
  return { minutes, network, bySecond, exact: network * minutes + bySecond };
}

/** What part of the price is charged per started minute, in words; null if none is. */
export function startedMinuteNote(
  perStartedMinute: string | number | null | undefined,
  t: (key: string) => string,
): string | null {
  return Number(perStartedMinute ?? 0) > 0
    ? t('phone.startedMinute').replace('{network}', perMinute(perStartedMinute))
    : null;
}

/**
 * The lines to print. Each is rounded on its own, so the printed sum could miss the printed
 * total by the last digit; the difference goes on the largest line, where it is least.
 * Lines that are zero and have nothing to say (no safety margin, no recording) are left out.
 */
export function breakdownLines(b: PriceBreakdown): BreakdownLine[] {
  const total = units(b.total);
  const lines: { key: BreakdownLine['key']; n: number; always: boolean }[] = [
    { key: 'translation', n: units(b.translation), always: true },
    { key: 'destination', n: units(b.destination), always: true },
    { key: 'staleMargin', n: units(b.stale_margin), always: false },
    { key: 'recording', n: units(b.recording), always: false },
    { key: 'other', n: units(b.other), always: true },
  ];
  const drift = total - lines.reduce((sum, l) => sum + l.n, 0);
  if (drift !== 0) {
    lines.reduce((big, l) => (l.n > big.n ? l : big)).n += drift;
  }
  const print = (n: number) => `$${(n / UNITS).toFixed(4)}`;
  return [
    ...lines.filter((l) => l.always || l.n !== 0).map((l) => ({ key: l.key, amount: print(l.n) })),
    { key: 'total' as const, amount: print(total) },
  ];
}

/** Draw the lines into a `<dl>`, the total set apart. Same markup on every screen. */
export function renderBreakdownInto(
  dl: HTMLElement,
  b: PriceBreakdown,
  t: (key: string) => string,
): void {
  dl.replaceChildren(
    ...breakdownLines(b).map((line) => {
      const row = document.createElement('div');
      row.className =
        line.key === 'total'
          ? 'flex justify-between gap-2 border-t border-border pt-1 font-semibold'
          : 'flex justify-between gap-2';
      row.dataset.line = line.key;
      const dt = document.createElement('dt');
      if (line.key !== 'total') dt.className = 'text-muted';
      dt.textContent = t(`phone.breakdown.${line.key}`);
      const dd = document.createElement('dd');
      dd.textContent = line.amount;
      row.append(dt, dd);
      return row;
    }),
  );
}
