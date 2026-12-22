/**
 * The operator's side of a phone call: their microphone in, the translated voice out.
 *
 * It used to live in the consumer app, on another origin with its own sign-in — so the person
 * who had just placed the call landed on a page asking whether to continue as a guest, never
 * reached a microphone, and the recipient spoke to nobody. A phone call is a room with a
 * telephone in it (`/ws`), so the dashboard joins that room itself, as the member who dialled.
 *
 * Wire: JSON text frames, PCM16 @ 24 kHz binary frames up, base64 PCM16 down. The capture and
 * playback modules and their worklets are the consumer app's, copied unchanged.
 */
import { PcmCapture } from './pcm-capture';
import { PcmPlayback } from './pcm-playback';

export type RoomStatus =
  | 'connecting'
  | 'live'
  | 'reconnecting'
  /** The call is over; nothing will reconnect. */
  | 'ended'
  /** Not allowed in, or given up. `reason` says which. */
  | 'failed';

export interface Caption {
  /** `you` is the operator, `them` the person on the telephone. */
  who: 'you' | 'them';
  /** The line in the operator's own language. */
  text: string;
  /** The same line in the other language, when there is one. */
  other: string | null;
  final: boolean;
}

export type RoomEvent =
  | { kind: 'joined' }
  | { kind: 'audio'; speaker: string; seq: number; pcm: string }
  | { kind: 'caption'; caption: Caption }
  | { kind: 'ended' }
  | { kind: 'refused'; code: string }
  | { kind: 'ignored' };

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** What one server frame means to the operator. Pure; anything unknown is ignored. */
export function readRoomFrame(raw: string, myId: string, myLang: string): RoomEvent {
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { kind: 'ignored' };
  }
  switch (m.type) {
    case 'room_joined':
      return { kind: 'joined' };
    case 'phone_call_ended':
      return { kind: 'ended' };
    case 'room_full':
      return { kind: 'refused', code: 'room_full' };
    case 'error':
      return { kind: 'refused', code: str(m.code) || 'unknown' };
    case 'translated_audio':
      // Our own words translated for the telephone are not for these speakers.
      return str(m.speaker_id) !== myId && str(m.lang) === myLang && typeof m.seq === 'number'
        ? { kind: 'audio', speaker: str(m.speaker_id), seq: m.seq, pcm: str(m.pcm16_b64) }
        : { kind: 'ignored' };
    case 'subtitle_interim': {
      const text = str(m.text).trim();
      if (!text) return { kind: 'ignored' };
      const who = str(m.speaker_id) === myId ? 'you' : 'them';
      const other = str(m.original).trim() || null;
      return { kind: 'caption', caption: { who, text, other, final: false } };
    }
    case 'subtitle_final': {
      const who = str(m.speaker_id) === myId ? 'you' : 'them';
      const original = str(m.original).trim();
      const all = (m.translations ?? {}) as Record<string, unknown>;
      const mine = str(all[myLang]).trim();
      const foreign = Object.entries(all).find(([lang, v]) => lang !== myLang && str(v).trim());
      const text = who === 'you' ? original : mine || original;
      const other = who === 'you' ? str(foreign?.[1]).trim() : original;
      return text
        ? {
            kind: 'caption',
            caption: { who, text, other: other && other !== text ? other : null, final: true },
          }
        : { kind: 'ignored' };
    }
    default:
      return { kind: 'ignored' };
  }
}

/** Refusals that trying again cannot change. */
const PERMANENT = new Set([
  'not_a_member',
  'call_ended',
  'consent_required',
  'invalid_token',
  'banned',
  'room_full',
]);

/** Copy for a refusal. Every code has some; none is ever shown raw. */
export function roomRefusalKey(code: string | null | undefined): string {
  switch (code) {
    case 'not_a_member':
      return 'phone.room.notMember';
    case 'consent_required':
      return 'phone.room.consentRequired';
    case 'invalid_token':
      return 'phone.room.signInAgain';
    default:
      return 'phone.room.lost';
  }
}

/**
 * How long to wait before attempt `n` (from 0), or `null` to stop.
 *
 * The server keeps the telephone on the line for eight seconds after the last browser leaves
 * its room, so the first tries have to be quick; after about half a minute there is no call
 * left to come back to.
 */
export function reconnectDelay(attempt: number): number | null {
  const steps = [300, 700, 1500, 3000, 5000, 8000, 8000];
  return steps[attempt] ?? null;
}

export function roomSocketUrl(
  apiBase: string,
  q: { room: string; lang: string; id: string; engine: string; name: string; token: string },
): string {
  const ws = apiBase.replace(/\/+$/, '').replace(/^http/, 'ws');
  const params = new URLSearchParams({ ...q, public: 'false' });
  return `${ws}/ws?${params.toString()}`;
}

export interface PhoneRoomOptions {
  apiBase: string;
  token: string;
  room: string;
  /** What the operator speaks. */
  lang: string;
  engine: string;
  name: string;
  /** Already granted: the permission is asked for before the call is placed. */
  stream: MediaStream;
}

export interface PhoneRoomCallbacks {
  onStatus: (status: RoomStatus, reason: string | null) => void;
  onCaption: (caption: Caption) => void;
}

export class PhoneRoom {
  private ws: WebSocket | null = null;
  private capture: PcmCapture | null = null;
  private readonly playback = new PcmPlayback();
  private readonly id = `op-${crypto.randomUUID()}`;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private done = false;
  private muted = false;

  constructor(
    private readonly opts: PhoneRoomOptions,
    private readonly cb: PhoneRoomCallbacks,
  ) {}

  /** Call from a click: it is also what lets the browser play sound. */
  start(): void {
    this.playback.unlock();
    this.open();
  }

  private open(): void {
    if (this.done) return;
    this.cb.onStatus(this.attempt === 0 ? 'connecting' : 'reconnecting', null);
    const { apiBase, room, lang, engine, name, token } = this.opts;
    const ws = new WebSocket(
      roomSocketUrl(apiBase, { room, lang, engine, name, token, id: this.id }),
    );
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.addEventListener('message', (ev) => {
      if (ws === this.ws && typeof ev.data === 'string') this.onFrame(ev.data, ws);
    });
    // `error` is always followed by `close`, which is where the retry lives.
    ws.addEventListener('close', () => {
      if (ws === this.ws) this.onClose();
    });
  }

  private onFrame(raw: string, ws: WebSocket): void {
    const ev = readRoomFrame(raw, this.id, this.opts.lang);
    switch (ev.kind) {
      case 'joined':
        this.attempt = 0;
        this.capture = new PcmCapture(this.opts.stream, ws);
        this.capture.setGated(this.muted);
        this.capture.start();
        this.cb.onStatus('live', null);
        break;
      case 'audio':
        this.playback.enqueue(ev.speaker, ev.seq, ev.pcm);
        break;
      case 'caption':
        this.cb.onCaption(ev.caption);
        break;
      case 'ended':
        this.finish('ended', null);
        break;
      case 'refused':
        if (ev.code === 'call_ended') this.finish('ended', null);
        else if (PERMANENT.has(ev.code)) this.finish('failed', ev.code);
        break;
      case 'ignored':
        break;
    }
  }

  private onClose(): void {
    this.capture?.stop();
    this.capture = null;
    if (this.done) return;
    const wait = reconnectDelay(this.attempt);
    if (wait === null) {
      this.finish('failed', 'lost');
      return;
    }
    this.attempt += 1;
    this.cb.onStatus('reconnecting', null);
    this.timer = setTimeout(() => this.open(), wait);
  }

  /** No audio leaves the browser while muted; the line stays open, so unmuting is instant. */
  setMuted(muted: boolean): void {
    this.muted = muted;
    this.capture?.setGated(muted);
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'mute_audio', muted }));
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Leave quietly. Safe to call twice. */
  stop(): void {
    this.done = true;
    clearTimeout(this.timer);
    this.capture?.stop();
    this.capture = null;
    this.playback.stop();
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close();
  }

  private finish(status: 'ended' | 'failed', reason: string | null): void {
    if (this.done) return;
    this.stop();
    this.cb.onStatus(status, reason);
  }
}
