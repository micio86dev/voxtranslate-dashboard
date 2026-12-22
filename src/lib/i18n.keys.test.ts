/**
 * No raw keys in production.
 *
 * `useTranslations` returns the KEY ITSELF when a lookup misses (`i18n.ts`), so a missing
 * or mis-shaped key reaches the user as `phone.callerShown`. `parity.test.ts` cannot see
 * that: it flattens nested and dotted keys to the same path string and only compares the
 * locales with each other. This test resolves every literal `t('…')` call in the source
 * through the REAL translator, for every locale.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOCALES, useTranslations } from './i18n';
import enDict from '../i18n/en.json';
import itDict from '../i18n/it.json';
import esDict from '../i18n/es.json';
import deDict from '../i18n/de.json';
import frDict from '../i18n/fr.json';

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(astro|ts)$/.test(name) && !/\.(test|spec)\.ts$/.test(name)) out.push(p);
  }
  return out;
}

const files = walk(join(process.cwd(), 'src'));
const LITERAL = /(?<![\w.$])t\(\s*(['"])([a-zA-Z][\w]*(?:\.[\w-]+)+)\1/g;
const DYNAMIC = /(?<![\w.$])t\(\s*`([a-zA-Z][\w]*(?:\.[\w-]+)*\.)\$\{/g;

function collect(re: RegExp): Map<string, string> {
  const found = new Map<string, string>();
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(re)) if (!found.has(m[2] ?? m[1]!)) found.set(m[2] ?? m[1]!, f);
  }
  return found;
}

describe('every key the UI asks for resolves to copy', () => {
  const literals = collect(LITERAL);

  it('finds the keys it is meant to check', () => {
    expect(literals.size).toBeGreaterThan(100);
    expect(literals.has('phone.callerShown')).toBe(true);
  });

  for (const lang of LOCALES) {
    it(`${lang}: no literal key falls back to itself`, () => {
      const t = useTranslations(lang);
      const raw = [...literals.entries()]
        .filter(([key]) => t(key) === key)
        .map(([key, file]) => `${key}  (${file.replace(process.cwd() + '/', '')})`);
      expect(raw, `raw keys would reach the user in ${lang}`).toEqual([]);
    });
  }

  it('dynamic key families exist and are non-empty in every locale', () => {
    const prefixes = [...collect(DYNAMIC).keys()];
    expect(prefixes.length).toBeGreaterThan(0);
    const dicts: Record<string, unknown> = {
      en: enDict,
      it: itDict,
      es: esDict,
      de: deDict,
      fr: frDict,
    };
    for (const lang of LOCALES) {
      for (const prefix of prefixes) {
        const node = prefix
          .slice(0, -1)
          .split('.')
          .reduce<unknown>(
            (acc, part) =>
              acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined,
            dicts[lang],
          );
        expect(
          node && typeof node === 'object' && Object.keys(node).length > 0,
          `${lang}: the "${prefix}*" family is missing or empty`,
        ).toBe(true);
      }
    }
  });
});

describe('phone copy', () => {
  /** A tier for meetings only. A phone customer cannot choose it, so nothing on a phone screen
   *  may name it — not as an option, a default, a warning or a notice. */
  it('never names the tier a phone call cannot use', () => {
    const named: string[] = [];
    const visit = (node: unknown, path: string) => {
      if (typeof node === 'string') {
        if (/enhanced|cartesia/i.test(node)) named.push(path);
      } else if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) visit(v, `${path}.${k}`);
      }
    };
    for (const [lang, dict] of Object.entries({ enDict, itDict, esDict, deDict, frDict })) {
      visit((dict as { phone: unknown }).phone, `${lang}.phone`);
    }
    expect(named).toEqual([]);
  });
});
