import { describe, expect, it } from 'vitest';
import { micLevel, micProblem, micProblemKey } from './phone-mic';

describe('micProblem', () => {
  it('names what the person can do something about', () => {
    expect(micProblem({ name: 'NotAllowedError' })).toBe('blocked');
    expect(micProblem({ name: 'NotFoundError' })).toBe('missing');
    expect(micProblem({ name: 'NotReadableError' })).toBe('busy');
    expect(micProblem(new Error('unsupported'))).toBe('unsupported');
    expect(micProblem(null)).toBe('unsupported');
    expect(micProblemKey('blocked')).toBe('phone.mic.blocked');
  });
});

describe('micLevel', () => {
  const tone = (amplitude: number) =>
    Array.from({ length: 512 }, (_, i) => amplitude * Math.sin(i));
  it('is empty in silence, moves with a voice and never overflows', () => {
    expect(micLevel([])).toBe(0);
    expect(micLevel(tone(0))).toBe(0);
    const quiet = micLevel(tone(0.01));
    const voice = micLevel(tone(0.2));
    expect(quiet).toBeGreaterThan(0);
    expect(voice).toBeGreaterThan(quiet);
    expect(micLevel(tone(5))).toBe(100);
  });
});
