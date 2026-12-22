/**
 * What happened to each capture of a phone call — recording, transcript, AI analysis —
 * as one explicit state plus the reason, never an absent section.
 *
 * Before this, a call with no recording and a call whose recording FAILED rendered the
 * same thing: nothing. The server now stores why a capture is off (`*_reason`) and how a
 * failure ended (`*_error`), and this maps both onto the i18n keys the detail page shows.
 */

export type CaptureState = 'available' | 'in_progress' | 'off' | 'failed' | 'deleted';

export interface CaptureLine {
  state: CaptureState;
  /** i18n key explaining a non-available state; null when there is nothing to explain. */
  reasonKey: string | null;
}

/** One half of the AI analysis as the server tracks it. `waiting`/`running` always end. */
export interface AiTask {
  status: 'waiting' | 'running' | 'ready' | 'failed';
  error: string | null;
}
export type AiTasks = Partial<Record<'report' | 'sentiment', AiTask>>;

export interface CaptureInput {
  recording_status: string;
  recording_available?: boolean;
  recording_reason?: string | null;
  recording_error?: string | null;
  transcription_status: string;
  transcription_reason?: string | null;
  ai_analysis_requested?: boolean | null;
  ai_analysis_reason?: string | null;
  ai_analysis_error?: string | null;
  /** Absent on a server older than migration 078. */
  ai_tasks?: AiTasks;
}

const OFF_REASONS = new Set([
  'not_requested',
  'org_disabled',
  'deployment_disabled',
  'consent_declined',
  'consent_timeout',
  'announcement_failed',
  'not_answered',
  'not_started',
]);
const RECORDING_ERRORS: Record<string, string> = {
  start_failed: 'phone.cap.recordingFailed',
  provider_error: 'phone.cap.recordingFailed',
  not_delivered: 'phone.cap.recordingNotDelivered',
};

/** What the deployment can capture, from the settings endpoint. Absent on an older server. */
export interface CaptureAvailable {
  recording: boolean;
  transcription: boolean;
}

/**
 * Why a capture cannot be asked for on the next call, or `null` when it can.
 *
 * Asked BEFORE the call. A box that could be ticked, was consented to by the person on the
 * other end, and then did nothing is the failure this replaces.
 */
export function captureBlock(
  orgOn: boolean | undefined,
  deploymentOn: boolean | undefined,
): string | null {
  if (deploymentOn === false) return 'phone.cap.reason.deployment_disabled';
  if (orgOn === false) return 'phone.cap.reason.org_disabled';
  return null;
}

/** Whether a failed transcript can be rebuilt: there is a recording of the call to use. */
export function canRebuildTranscript(c: CaptureInput): boolean {
  return c.transcription_status === 'failed' && c.recording_available === true;
}
const AI_ERRORS = new Set(['no_transcript', 'insufficient_credits']);

function offReason(reason: string | null | undefined): string {
  return OFF_REASONS.has(reason ?? '') ? `phone.cap.reason.${reason}` : 'phone.cap.reason.unknown';
}

/** Why a half failed, as a key that always has copy. */
export function aiErrorKey(error: string | null | undefined): string {
  return AI_ERRORS.has(error ?? '') ? `phone.cap.ai.${error}` : 'phone.cap.ai.failed';
}

/** Whether asking again could work: not when there is nothing to analyse. */
export function canRetryAi(tasks: AiTasks | undefined): boolean {
  const never = ['no_transcript', 'no_owner', 'result_not_saved'];
  return Object.values(tasks ?? {}).some(
    (task) => task?.status === 'failed' && !never.includes(task.error ?? ''),
  );
}

function aiLine(c: CaptureInput, feature: 'report' | 'sentiment'): CaptureLine {
  const task = c.ai_tasks?.[feature];
  if (task) {
    if (task.status === 'ready') return { state: 'available', reasonKey: null };
    if (task.status === 'failed') return { state: 'failed', reasonKey: aiErrorKey(task.error) };
    return { state: 'in_progress', reasonKey: null };
  }
  if (c.ai_analysis_error) return { state: 'failed', reasonKey: aiErrorKey(c.ai_analysis_error) };
  if (c.ai_analysis_requested === false || c.ai_analysis_reason) {
    return {
      state: 'off',
      reasonKey:
        c.ai_analysis_reason === 'needs_transcript'
          ? 'phone.cap.ai.needs_transcript'
          : offReason(c.ai_analysis_reason ?? 'not_requested'),
    };
  }
  // The other half has a task and this one does not: it was not asked for.
  if (c.ai_tasks && Object.keys(c.ai_tasks).length > 0) {
    return { state: 'off', reasonKey: 'phone.cap.reason.not_requested' };
  }
  return c.ai_analysis_requested
    ? { state: 'in_progress', reasonKey: null }
    : { state: 'off', reasonKey: 'phone.cap.reason.unknown' };
}

export function captureStatus(c: CaptureInput): {
  recording: CaptureLine;
  transcript: CaptureLine;
  summary: CaptureLine;
  sentiment: CaptureLine;
} {
  let recording: CaptureLine;
  if (c.recording_available || c.recording_status === 'saved') {
    recording = { state: 'available', reasonKey: null };
  } else if (c.recording_status === 'failed') {
    recording = {
      state: 'failed',
      reasonKey: RECORDING_ERRORS[c.recording_error ?? ''] ?? 'phone.cap.recordingFailed',
    };
  } else if (c.recording_status === 'deleted') {
    recording = { state: 'deleted', reasonKey: 'phone.cap.recordingDeleted' };
  } else if (c.recording_status === 'pending' || c.recording_status === 'recording') {
    recording = { state: 'in_progress', reasonKey: null };
  } else {
    recording = { state: 'off', reasonKey: offReason(c.recording_reason) };
  }

  let transcript: CaptureLine;
  if (c.transcription_status === 'ready') {
    transcript = { state: 'available', reasonKey: null };
  } else if (c.transcription_status === 'live' || c.transcription_status === 'processing') {
    transcript = { state: 'in_progress', reasonKey: null };
  } else if (c.transcription_status === 'failed') {
    transcript = {
      state: 'failed',
      reasonKey:
        c.transcription_reason === 'no_speech_captured'
          ? 'phone.cap.noSpeech'
          : 'phone.cap.transcriptFailed',
    };
  } else {
    transcript = { state: 'off', reasonKey: offReason(c.transcription_reason) };
  }

  return {
    recording,
    transcript,
    summary: aiLine(c, 'report'),
    sentiment: aiLine(c, 'sentiment'),
  };
}
