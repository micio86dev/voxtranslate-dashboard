/**
 * The microphone, settled BEFORE the phone rings.
 *
 * A call placed with a blocked microphone rings a real person and then says nothing to them.
 */

export type MicProblem = 'blocked' | 'missing' | 'busy' | 'unsupported';

/** What a failed `getUserMedia` means, as something the person can act on. */
export function micProblem(err: unknown): MicProblem {
  switch ((err as { name?: unknown } | null)?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'blocked';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'missing';
    case 'NotReadableError':
    case 'AbortError':
      return 'busy';
    default:
      return 'unsupported';
  }
}

export const micProblemKey = (p: MicProblem): string => `phone.mic.${p}`;

/** Loudness of a block of samples as 0–100, on a scale where speech fills the bar. */
export function micLevel(samples: ArrayLike<number>): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const db = 20 * Math.log10(Math.sqrt(sum / samples.length) || 1e-6);
  // -60 dB is a quiet room, -10 dB a raised voice close to the microphone.
  return Math.round(Math.min(100, Math.max(0, ((db + 60) / 50) * 100)));
}

/** Holds the granted stream between the check and the call, so nobody is asked twice. */
export class PhoneMic {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private raf = 0;

  /** The live stream for `deviceId`, asking for permission if needed. Throws on refusal. */
  async open(deviceId: string | null): Promise<MediaStream> {
    const live = this.stream?.getAudioTracks()[0];
    const wanted = deviceId || null;
    if (live?.readyState === 'live' && (!wanted || live.getSettings().deviceId === wanted)) {
      return this.stream as MediaStream;
    }
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
    const next = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(wanted ? { deviceId: { exact: wanted } } : {}),
        // The translated voice comes out of the same machine's speakers.
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
    this.close();
    this.stream = next;
    return next;
  }

  /** Names are only revealed once permission has been given. */
  async devices(): Promise<{ id: string; label: string }[]> {
    const all = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
    return all
      .filter((d) => d.kind === 'audioinput' && d.deviceId)
      .map((d) => ({ id: d.deviceId, label: d.label }));
  }

  /** Report the level several times a second until {@link close}. */
  meter(onLevel: (level: number) => void): void {
    if (!this.stream) return;
    this.stopMeter();
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(this.stream).connect(analyser);
    this.ctx = ctx;
    const block = new Float32Array(analyser.fftSize);
    const tick = () => {
      analyser.getFloatTimeDomainData(block);
      onLevel(micLevel(block));
      this.raf = requestAnimationFrame(tick);
    };
    tick();
  }

  private stopMeter(): void {
    cancelAnimationFrame(this.raf);
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  /** Release the microphone: the browser's recording light goes off. */
  close(): void {
    this.stopMeter();
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }
}
