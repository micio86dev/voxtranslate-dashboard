import { describe, expect, it } from 'vitest';
import { LEDGER_TYPES, ledgerTypeKey } from './ledger';

describe('ledgerTypeKey', () => {
  it('labels every type the server writes', () => {
    for (const t of LEDGER_TYPES) expect(ledgerTypeKey(t)).toBe(`credits.ledgerType.${t}`);
  });
  it('reads an unknown type as "other", never as a raw key', () => {
    expect(ledgerTypeKey('something_new')).toBe('credits.ledgerType.other');
    expect(ledgerTypeKey('')).toBe('credits.ledgerType.other');
  });
});
