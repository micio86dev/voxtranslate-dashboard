/**
 * Dialer logic for translated phone calls (spec 0111, R30).
 *
 * Everything here is pure and framework-free, so the parts that decide what a user is
 * told — the call phase, the price, the refusal reason, the screen-reader announcement —
 * are unit-tested rather than eyeballed in a browser.
 *
 * The accessibility rule this module exists to enforce: **a call's state must be
 * announced, not merely coloured**. A dialer where "connected" is a green dot is unusable
 * without sight, and a phone call is exactly the feature where that matters most.
 */

/** What the UI shows. Derived from the server's status, never invented client-side. */
export type CallPhase =
  | 'idle'
  | 'preparing'
  | 'dialing'
  | 'ringing'
  | 'connected'
  | 'reconnecting'
  | 'ending'
  | 'completed'
  | 'failed';

/**
 * Map a persisted server status onto a display phase.
 *
 * An unrecognised status becomes `failed`, not `connected`: a UI that cannot read the
 * state must not draw a live call, because a live call is one the user believes they are
 * being charged for and can speak into.
 */
export function phaseFromStatus(status: string | null | undefined): CallPhase {
  switch (status) {
    case 'created':
      return 'preparing';
    case 'dialing':
      return 'dialing';
    case 'ringing':
      return 'ringing';
    case 'answered':
    case 'bridged':
      return 'connected';
    case 'ending':
      return 'ending';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    default:
      return 'failed';
  }
}

export function isTerminal(phase: CallPhase): boolean {
  return phase === 'completed' || phase === 'failed';
}

/** Whether the hang-up control should be offered. */
export function canHangUp(phase: CallPhase): boolean {
  return (
    phase === 'dialing' || phase === 'ringing' || phase === 'connected' || phase === 'reconnecting'
  );
}

/**
 * Whether a press of "Call" may leave the browser.
 *
 * Not while a request is already on its way, and not while a call is already in progress:
 * the shipped dialer left the button enabled during `preparing`, so a double click or an
 * Enter key sent two POSTs and placed two calls.
 */
export function canSubmitDial(phase: CallPhase, inFlight: boolean): boolean {
  if (inFlight) return false;
  return phase === 'idle' || phase === 'failed' || phase === 'completed';
}

/** One key per click of "Call". Printable, 8-100 characters, as the server requires. */
export function newAttemptKey(): string {
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `dial-${id}`;
}

/**
 * The key to send for the next press.
 *
 * Kept when the last request got NO answer (network drop, timeout): the call may exist, and
 * re-sending the same key returns it instead of dialling a second time. Dropped as soon as
 * the server has answered either way, so the next deliberate press is a new call.
 */
export function nextAttemptKey(current: string | null, lastAnswered: boolean | null): string {
  if (current && lastAnswered === false) return current;
  return newAttemptKey();
}

/** Whether the microphone is live, i.e. whether the far end can hear the user. */
export function isMicLive(phase: CallPhase): boolean {
  return phase === 'connected' || phase === 'reconnecting';
}

/**
 * Strip the punctuation people type, keeping a single leading `+`.
 *
 * A convenience only — the SERVER validates. Duplicating the full E.164 rules here would
 * guarantee the two drift apart, and the one that matters is the one that spends money.
 */
export function normaliseDestination(raw: string): string {
  const trimmed = (raw ?? '').trim();
  const plus = trimmed.startsWith('+');
  const digits = trimmed.replace(/[^0-9]/g, '');
  return digits ? `${plus ? '+' : ''}${digits}` : '';
}

/**
 * Why a typed number cannot be dialled, named with the **server's own reason code**.
 *
 * The server already ships localised copy for each of these under `phone.reason.number_*`
 * (see `KNOWN_REASONS`), so reporting which rule was broken costs no new translation in
 * any of the five locales and tells the user what to change. "Invalid number" does not.
 *
 * This stays a convenience: `E164::parse` on the server is authoritative, and it is the
 * server that spends the money. Duplicating the full E.164 rules here would guarantee the
 * two drift.
 */
export type NumberProblem =
  | 'number_empty'
  | 'number_non_numeric'
  | 'number_leading_zero'
  | 'number_too_short'
  | 'number_too_long';

export function numberProblem(raw: string | null | undefined): NumberProblem | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return 'number_empty';
  const digits = normaliseDestination(trimmed).replace(/^\+/, '');
  // Something was typed, and none of it was a digit.
  if (!digits) return 'number_non_numeric';
  // A national trunk prefix, not an international number: `+0…` is never dialable.
  if (digits.startsWith('0')) return 'number_leading_zero';
  if (digits.length < 8) return 'number_too_short';
  if (digits.length > 15) return 'number_too_long';
  return null;
}

/**
 * A cheap "is this worth asking the server about" check, so the dialer does not fire a
 * quote on every keystroke of a half-typed number.
 *
 * The same rule as [`numberProblem`], asked as a yes/no question — one set of thresholds,
 * so the number the dialer quotes and the number it will let you send cannot disagree.
 */
export function looksDialable(raw: string): boolean {
  return numberProblem(raw) === null;
}

/** Credits (integers, 1 = $0.01) as a currency amount. */
export function formatCredits(credits: number): string {
  if (!Number.isFinite(credits)) return '0.00';
  return (Math.trunc(credits) / 100).toFixed(2);
}

/**
 * Cost of `minutes` at `pricePerMinute`, for display.
 *
 * Rounded UP to the cent, matching how the server settles: showing a number lower than
 * what will be charged is the one direction a price estimate must never be wrong in.
 */
export function estimateCost(pricePerMinute: string | number, minutes: number): string {
  const rate = typeof pricePerMinute === 'number' ? pricePerMinute : Number(pricePerMinute);
  if (!Number.isFinite(rate) || rate < 0 || !Number.isFinite(minutes) || minutes <= 0) {
    return '0.00';
  }
  // Work in cents and ceil, so the displayed figure is never under the settled one.
  //
  // `toFixed(6)` first, because ceiling a binary float is not the same as ceiling the
  // price it stands for: `0.005 * 14 * 100` evaluates to 7.000000000000001, and the ceil
  // turns that hair into a whole extra cent. Snapping to a hundredth of a cent — the
  // precision the server's `MONEY_DP` works to — removes the tail without touching any
  // real fraction of a cent, which must still round up. 167 rate/minute pairs under
  // $0.05 were affected, every one of them against the customer.
  const cents = Math.ceil(Number((rate * minutes * 100).toFixed(6)));
  return (cents / 100).toFixed(2);
}

/** `95` → `1:35`. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/**
 * Translation key for a server refusal code.
 *
 * The server sends stable machine-readable codes precisely so the UI can localise them.
 * An unknown code falls back to a generic message rather than printing the raw code at a
 * customer — but it is still distinguishable in `hasReasonCopy`, so a new server reason
 * shows up as missing copy rather than as silence.
 *
 * `fallback` exists because this function is shared by surfaces that are not placing a
 * call. The default sentence is "the call could not be placed", which on the settings
 * form, the address book and the numbers page is not merely vague — it is false, and it
 * describes an event that never happened. The worst case is the one with no code at all:
 * a transport failure (a CORS preflight the API refused, the network dropping) gives the
 * client an empty body, so every one of those surfaces reported a failed telephone call
 * when a form had failed to save.
 *
 * A named code always wins over the fallback: only the last resort moves.
 */
export function refusalKey(
  code: string | null | undefined,
  fallback: string = 'phone.reason.generic',
): string {
  return hasReasonCopy(code) ? `phone.reason.${code}` : fallback;
}

const KNOWN_REFUSAL_DETAILS = new Set([
  'subscription_inactive',
  'org_disabled',
  'rollout_disabled',
  'not_in_rollout_list',
  'country_blocked_globally',
  'country_blocked_by_org',
  'country_not_in_global_allowlist',
  'country_not_in_org_allowlist',
  'international_disabled',
  'china_disabled',
  'china_route_unvalidated',
  'rate_missing',
  'rate_expired',
]);

/**
 * Translation key for the specific cause behind a refusal (`reason_detail` on the quote and
 * dial error body), or `null` when the server named none or named one this build has no
 * copy for. The `error` code stays the headline; this explains it — an expired
 * subscription used to read as "this destination is not permitted".
 */
export function refusalDetailKey(detail: string | null | undefined): string | null {
  return detail && KNOWN_REFUSAL_DETAILS.has(detail) ? `phone.refusalDetail.${detail}` : null;
}

/**
 * The credits to show next to a refused quote. The server sends `balance_credits` on a
 * refusal too; a dash is only right when it really did not.
 */
export function refusedBalance(
  body: { balance_credits?: unknown } | null | undefined,
): number | null {
  const b = body?.balance_credits;
  return typeof b === 'number' && Number.isFinite(b) ? b : null;
}

const KNOWN_REASONS = new Set([
  'busy',
  'rejected',
  'no_answer',
  'unallocated_number',
  'destination_not_allowed',
  'destination_too_expensive',
  'rate_unavailable',
  'insufficient_credits',
  'credits_exhausted',
  'eu_processing_unavailable',
  'concurrency_limit',
  'max_duration_reached',
  'media_lost',
  'provider_unavailable',
  'consent_declined',
  'unmapped',
  'number_empty',
  'number_non_numeric',
  'number_too_short',
  'number_too_long',
  'number_leading_zero',
  'number_unknown_country',
  'voip_misconfigured',
  'storage_error',
  // Spec 0112: these refusals used to cross the boundary as raw English in a `text/plain`
  // body, which this client cannot parse — so every one of them surfaced as the generic
  // message. They are stable codes now, and a code without copy still degrades to generic
  // rather than printing itself at a customer.
  'project_required',
  'project_not_in_org',
  'caller_id_unverified',
  'caller_id_missing',
  'invalid_country_code',
  'consent_required_for_capture',
  // Spec 0114, the address book.
  'number_already_known',
  'name_required',
  'number_not_e164',
  // Spec 0115, buying numbers.
  'numbers_unsupported',
  'number_unavailable',
  'provider_unavailable',
  // Spec 0116, inbound.
  'invalid_ring_mode',
  'invalid_no_answer_action',
  'forward_to_required',
  'already_answered',
  // Spec 0118, office hours.
  'invalid_timezone',
  // Hotfix 0.16.1: the VoIP-specific call recording, distinct from a room recording.
  'recording_unavailable',
  // Tier integrity: a phone call runs the tier it names or is refused.
  'engine_not_available',
  'engine_not_available_on_phone',
  'bad_attempt_key',
  // Spec 0119, number-order regulatory requirements (dashboard self-service panel).
  'regulatory_not_required',
  'regulatory_unlinked',
  'requirements_busy',
  'requirements_not_editable',
  'requirements_incomplete',
  'submission_already_pending',
  'requirement_unknown',
  'requirement_kind_mismatch',
  'value_too_long',
  'malformed_upload',
  'provider_rejected_value',
  'document_too_large',
  'document_type_unsupported',
  'document_link_failed',
  'requirements_unsupported',
  'provider_rate_limited',
  'refresh_too_soon',
  'too_many_requests',
  // Operator room, inbound and recording deletion.
  'answer_failed',
  'bad_dtmf',
  'call_not_connected',
  'dtmf_unsupported',
  'dtmf_failed',
  'recording_delete_failed',
  'forward_not_supported',
  'outside_business_hours',
  'bad_retention',
  'recording_unavailable_organization',
  'recording_unavailable_deployment',
]);

export function hasReasonCopy(code: string | null | undefined): boolean {
  return !!code && KNOWN_REASONS.has(code);
}

/**
 * What an assistive technology should say when the phase changes.
 *
 * Returns `null` when nothing changed, so an `aria-live` region is not re-announced on
 * every poll — a screen reader repeating "ringing" four times a second is worse than
 * saying nothing.
 */
export function announcement(
  previous: CallPhase | null,
  next: CallPhase,
  t: (key: string) => string,
): string | null {
  if (previous === next) return null;
  return t(`phase.${next}`);
}

/** Phases in the order they normally occur, for a progress indicator. */
export const PHASE_ORDER: CallPhase[] = [
  'preparing',
  'dialing',
  'ringing',
  'connected',
  'ending',
  'completed',
];

/**
 * How far through the call we are, 0..1, for a progress indicator that is **also**
 * labelled — never colour alone.
 */
export function phaseProgress(phase: CallPhase): number {
  if (phase === 'failed') return 1;
  if (phase === 'reconnecting') return phaseProgress('connected');
  const i = PHASE_ORDER.indexOf(phase);
  if (i < 0) return 0;
  return (i + 1) / PHASE_ORDER.length;
}

/**
 * Whether the recipient will hear a disclosure announcement, and what it will say — the
 * dialer shows this **before** the call so the user is not surprised by three seconds of
 * speech at the far end.
 */
export function disclosureSummaryKey(quote: {
  recording: boolean;
  transcription: boolean;
  consent_policy: string;
}): string {
  if (quote.recording && quote.transcription) return 'phone.disclosure.both';
  if (quote.recording) return 'phone.disclosure.recording';
  if (quote.transcription) return 'phone.disclosure.transcription';
  return 'phone.disclosure.translationOnly';
}

/** Whether the recipient will be asked to press a key before capture starts. */
export function willAskConsent(quote: {
  recording: boolean;
  transcription: boolean;
  consent_policy: string;
}): boolean {
  if (!quote.recording && !quote.transcription) return false;
  return quote.consent_policy === 'press_key' || quote.consent_policy === 'verbal';
}

/**
 * The URL the caller opens to actually be *in* the call.
 *
 * A translated phone call is a room with a telephone in it. The dashboard places the call
 * and shows what it costs; it does not carry audio — microphone capture, the translated
 * playback and the subtitle stream all live in the app, which has done this for every
 * other kind of call since the beginning. Duplicating that stack here to save one tab
 * would mean two implementations of the hardest part of the product.
 *
 * Without this link the call is a telephone talking to an empty room: the engine
 * translates a speaker into the room's *other* languages, and a room containing only the
 * phone has none — so nothing is translated in either direction and both parties hear
 * silence.
 *
 * Returns `null` when there is no room to join (a call that has already ended, or a server
 * that did not return one), so a caller is never handed a link into an empty room.
 */
export function joinUrl(appBase: string, room: string | null | undefined): string | null {
  const code = (room ?? '').trim().toLowerCase();
  // The app's own `parseRoomParam` charset. Validating here too means a malformed value
  // produces no link rather than a link that silently fails to join.
  if (!/^[a-z0-9_-]{1,64}$/.test(code)) return null;
  const base = appBase.trim().replace(/\/+$/, '');
  if (!base) return null;
  return `${base}/?room=${encodeURIComponent(code)}`;
}

/**
 * Whether the "join the call" action should be offered.
 *
 * Only while the call is not over: offering it afterwards sends someone into a room
 * nobody is in.
 *
 * It deliberately does NOT wait for the recipient to answer. The caller wants to be in
 * the room before the call connects, not after — and in practice the question does not
 * arise before dialling, because `activeRoom` is null until the server returns one.
 */
export function canJoin(phase: CallPhase, room: string | null | undefined): boolean {
  if (isTerminal(phase)) return false;
  return joinUrl('https://x', room) !== null;
}

/**
 * The link into the app for a call this operator placed. Carries the org and call ids, not
 * the room: the app reads the room back from the server (members only), enters with the
 * microphone alone and skips the guest terms, because the person clicking is the signed-in
 * member who dialled. Null unless both ids look like ids.
 */
export function operatorJoinUrl(
  appBase: string,
  orgId: string | null | undefined,
  callId: string | null | undefined,
): string | null {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const o = (orgId ?? '').trim();
  const c = (callId ?? '').trim();
  const base = appBase.trim().replace(/\/+$/, '');
  if (!base || !uuid.test(o) || !uuid.test(c)) return null;
  return `${base}/?phone_org=${encodeURIComponent(o)}&phone_call=${encodeURIComponent(c)}`;
}
