import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PhoneRoom,
  readRoomFrame,
  reconnectDelay,
  roomRefusalKey,
  roomSocketUrl,
  type RoomStatus,
} from './phone-room';

const ME = 'op-1';
const read = (m: unknown) => readRoomFrame(JSON.stringify(m), ME, 'es');

describe('readRoomFrame', () => {
  it('plays the telephone in my language, and nothing meant for somebody else', () => {
    const audio = { type: 'translated_audio', speaker_id: 'phone-1', seq: 4, pcm16_b64: 'AAAA' };
    expect(read({ ...audio, lang: 'es' })).toEqual({
      kind: 'audio',
      speaker: 'phone-1',
      seq: 4,
      pcm: 'AAAA',
    });
    // My own words, translated for the telephone.
    expect(read({ ...audio, speaker_id: ME, lang: 'it' }).kind).toBe('ignored');
    expect(read({ ...audio, lang: 'it' }).kind).toBe('ignored');
  });

  it('shows what was said in my language with the original beneath', () => {
    const line = {
      type: 'subtitle_final',
      speaker_id: 'phone-1',
      original: 'Arrivederci',
      lang: 'it',
      translations: { es: 'Adiós' },
    };
    expect(read(line)).toEqual({
      kind: 'caption',
      caption: { who: 'them', text: 'Adiós', other: 'Arrivederci', final: true },
    });
    // My own line reads as I said it, with what they heard beneath.
    expect(
      read({ ...line, speaker_id: ME, original: 'Hola', lang: 'es', translations: { it: 'Ciao' } }),
    ).toEqual({
      kind: 'caption',
      caption: { who: 'you', text: 'Hola', other: 'Ciao', final: true },
    });
    // No translation came: the words themselves, once.
    expect(read({ ...line, translations: {} })).toEqual({
      kind: 'caption',
      caption: { who: 'them', text: 'Arrivederci', other: null, final: true },
    });
  });

  it('tells the end of the call from a refusal, and survives anything else', () => {
    expect(read({ type: 'phone_call_ended' }).kind).toBe('ended');
    expect(read({ type: 'error', code: 'not_a_member' })).toEqual({
      kind: 'refused',
      code: 'not_a_member',
    });
    expect(read({ type: 'whiteboard_snapshot' }).kind).toBe('ignored');
    expect(readRoomFrame('not json', ME, 'es').kind).toBe('ignored');
  });
});

describe('reconnectDelay', () => {
  it('is quick while the telephone is still held, and gives up', () => {
    // The server hangs the phone up eight seconds after the last browser leaves.
    const firstThree = [0, 1, 2].reduce((sum, n) => sum + (reconnectDelay(n) ?? 0), 0);
    expect(firstThree).toBeLessThan(8000);
    expect(reconnectDelay(50)).toBeNull();
  });
});

describe('roomSocketUrl', () => {
  it('joins privately, on the call engine and language', () => {
    const url = new URL(
      roomSocketUrl('https://api.example.com/', {
        room: 'ph-1',
        lang: 'es',
        id: 'op-1',
        engine: 'standard',
        name: 'A & B',
        token: 't',
      }),
    );
    expect(url.protocol).toBe('wss:');
    expect(url.pathname).toBe('/ws');
    expect(url.searchParams.get('public')).toBe('false');
    expect(url.searchParams.get('name')).toBe('A & B');
  });
});

describe('roomRefusalKey', () => {
  it('has words for every code, known or not', () => {
    expect(roomRefusalKey('not_a_member')).toBe('phone.room.notMember');
    expect(roomRefusalKey('something_new')).toBe('phone.room.lost');
  });
});

describe('PhoneRoom', () => {
  class FakeSocket extends EventTarget {
    static OPEN = 1;
    static all: FakeSocket[] = [];
    readyState = 1;
    binaryType = '';
    sent: string[] = [];
    constructor(readonly url: string) {
      super();
      FakeSocket.all.push(this);
    }
    send(x: string) {
      this.sent.push(x);
    }
    close() {
      this.readyState = 3;
    }
    say(m: unknown) {
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(m) }));
    }
    drop() {
      this.readyState = 3;
      this.dispatchEvent(new Event('close'));
    }
  }
  const statuses: [RoomStatus, string | null][] = [];
  const room = () =>
    new PhoneRoom(
      {
        apiBase: 'https://api.example.com',
        token: 't',
        room: 'ph-1',
        lang: 'es',
        engine: 'standard',
        name: 'Op',
        stream: { getAudioTracks: () => [] } as unknown as MediaStream,
      },
      { onStatus: (s, r) => statuses.push([s, r]), onCaption: () => {} },
    );

  beforeEach(() => {
    vi.useFakeTimers();
    statuses.length = 0;
    FakeSocket.all.length = 0;
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('window', globalThis);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('comes back after a drop as the same person, and says so meanwhile', () => {
    const r = room();
    r.start();
    FakeSocket.all[0].say({ type: 'room_joined' });
    FakeSocket.all[0].drop();
    expect(statuses.at(-1)).toEqual(['reconnecting', null]);
    vi.advanceTimersByTime(400);
    expect(FakeSocket.all).toHaveLength(2);
    const id = (s: FakeSocket) => new URL(s.url).searchParams.get('id');
    expect(id(FakeSocket.all[1])).toBe(id(FakeSocket.all[0]));
    FakeSocket.all[1].say({ type: 'room_joined' });
    expect(statuses.at(-1)).toEqual(['live', null]);
    r.stop();
  });

  it('does not knock again on a door that is shut, or on a call that is over', () => {
    for (const [frame, want] of [
      [{ type: 'error', code: 'not_a_member' }, ['failed', 'not_a_member']],
      [{ type: 'error', code: 'call_ended' }, ['ended', null]],
      [{ type: 'phone_call_ended' }, ['ended', null]],
    ] as const) {
      FakeSocket.all.length = 0;
      room().start();
      FakeSocket.all[0].say(frame);
      FakeSocket.all[0].drop();
      vi.advanceTimersByTime(60_000);
      expect(statuses.at(-1)).toEqual(want);
      expect(FakeSocket.all).toHaveLength(1);
    }
  });

  it('gives up in words when the line cannot be had back', () => {
    room().start();
    for (let i = 0; i < 20 && statuses.at(-1)?.[0] !== 'failed'; i++) {
      FakeSocket.all.at(-1)?.drop();
      vi.advanceTimersByTime(10_000);
    }
    expect(statuses.at(-1)).toEqual(['failed', 'lost']);
  });
});
