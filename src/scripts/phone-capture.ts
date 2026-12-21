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
}

const OFF_REASONS = new Set(['not_requested', 'org_disabled', 'deployment_disabled']);
const AI_ERRORS = new Set(['no_transcript', 'insufficient_credits']);

function offReason(reason: string | null | undefined): string {
  return OFF_REASONS.has(reason ?? '') ? `phone.cap.reason.${reason}` : 'phone.cap.reason.unknown';
}

export function captureStatus(c: CaptureInput): {
  recording: CaptureLine;
  transcript: CaptureLine;
  analysis: CaptureLine;
} {
  let recording: CaptureLine;
  if (c.recording_available || c.recording_status === 'saved') {
    recording = { state: 'available', reasonKey: null };
  } else if (c.recording_status === 'failed') {
    recording = { state: 'failed', reasonKey: 'phone.cap.recordingFailed' };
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

  let analysis: CaptureLine;
  if (c.ai_analysis_error) {
    analysis = {
      state: 'failed',
      reasonKey: AI_ERRORS.has(c.ai_analysis_error)
        ? `phone.cap.ai.${c.ai_analysis_error}`
        : 'phone.cap.ai.failed',
    };
  } else if (c.ai_analysis_requested === false || c.ai_analysis_reason) {
    analysis = {
      state: 'off',
      reasonKey:
        c.ai_analysis_reason === 'needs_transcript'
          ? 'phone.cap.ai.needs_transcript'
          : offReason(c.ai_analysis_reason ?? 'not_requested'),
    };
  } else if (c.ai_analysis_requested) {
    analysis = { state: 'in_progress', reasonKey: null };
  } else {
    analysis = { state: 'off', reasonKey: 'phone.cap.reason.unknown' };
  }

  return { recording, transcript, analysis };
}
