/**
 * What a transcript page says and shows, as pure functions so both halves are testable.
 *
 * The call page and the transcript page used to answer the same question from two different
 * columns and disagree: one said "available", the other "no transcript for this call".
 */

/** Position in the call as `m:ss` (or `h:mm:ss`), for the time beside each line. */
export function lineTime(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Translation key for a transcript that has nothing to show, or `null` when it has. */
export function transcriptMessageKey(
  status: string | null | undefined,
  reason?: string | null,
): string | null {
  switch (status) {
    case 'ready':
      return null;
    case 'processing':
    case 'live':
      return 'transcript.processing';
    case 'failed':
      return reason === 'no_speech_captured' ? 'transcript.noSpeech' : 'transcript.failed';
    case 'none':
      return reason && ['not_requested', 'org_disabled', 'deployment_disabled'].includes(reason)
        ? `phone.cap.reason.${reason}`
        : 'transcript.none';
    default:
      return 'transcript.none';
  }
}
