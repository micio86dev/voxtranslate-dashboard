import { describe, expect, it } from 'vitest';
import {
  canRebuildTranscript,
  canRetryAi,
  captureBlock,
  captureStatus,
  type CaptureInput,
} from './phone-capture';

const base: CaptureInput = { recording_status: 'none', transcription_status: 'none' };

describe('captureStatus', () => {
  it('says why a capture is off instead of leaving it blank', () => {
    const s = captureStatus({ ...base, recording_reason: 'org_disabled' });
    expect(s.recording).toEqual({ state: 'off', reasonKey: 'phone.cap.reason.org_disabled' });
  });

  it('tells a failed recording apart from one that was never made', () => {
    const failed = captureStatus({ ...base, recording_status: 'failed' }).recording;
    const never = captureStatus({ ...base, recording_reason: 'not_requested' }).recording;
    expect(failed.state).toBe('failed');
    expect(never.state).toBe('off');
  });

  it('names an empty transcript for what it is', () => {
    const t = captureStatus({
      ...base,
      transcription_status: 'failed',
      transcription_reason: 'no_speech_captured',
    }).transcript;
    expect(t).toEqual({ state: 'failed', reasonKey: 'phone.cap.noSpeech' });
  });

  it('reports a dead-lettered analysis with its reason, and unknown ones generically', () => {
    expect(
      captureStatus({ ...base, ai_analysis_requested: true, ai_analysis_error: 'no_transcript' })
        .summary.reasonKey,
    ).toBe('phone.cap.ai.no_transcript');
    expect(
      captureStatus({ ...base, ai_analysis_requested: true, ai_analysis_error: 'groq' }).summary
        .reasonKey,
    ).toBe('phone.cap.ai.failed');
  });

  it('keeps a requested analysis in progress until the server says otherwise', () => {
    expect(captureStatus({ ...base, ai_analysis_requested: true }).summary.state).toBe(
      'in_progress',
    );
  });

  it('falls back to an honest unknown for a call that predates the reasons', () => {
    expect(captureStatus(base).recording.reasonKey).toBe('phone.cap.reason.unknown');
  });
});

describe('the two halves of the analysis', () => {
  const asked = { ...base, ai_analysis_requested: true };

  it('each have their own ending, and neither stays in progress once it has one', () => {
    const st = captureStatus({
      ...asked,
      ai_tasks: {
        report: { status: 'ready', error: null },
        sentiment: { status: 'failed', error: 'no_transcript' },
      },
    });
    expect(st.summary.state).toBe('available');
    expect(st.sentiment).toEqual({ state: 'failed', reasonKey: 'phone.cap.ai.no_transcript' });
  });

  it('say a half nobody asked for is off, not pending', () => {
    const st = captureStatus({
      ...asked,
      ai_tasks: { report: { status: 'running', error: null } },
    });
    expect(st.summary.state).toBe('in_progress');
    expect(st.sentiment).toEqual({ state: 'off', reasonKey: 'phone.cap.reason.not_requested' });
  });

  it('offer a retry only when asking again could work', () => {
    expect(canRetryAi({ report: { status: 'failed', error: 'timeout' } })).toBe(true);
    expect(canRetryAi({ report: { status: 'failed', error: 'no_transcript' } })).toBe(false);
    expect(canRetryAi({ report: { status: 'running', error: null } })).toBe(false);
    expect(canRetryAi(undefined)).toBe(false);
  });
});

describe('a capture that cannot be made', () => {
  it('is blocked before the call, naming the deployment before the organisation', () => {
    expect(captureBlock(true, true)).toBeNull();
    expect(captureBlock(false, true)).toBe('phone.cap.reason.org_disabled');
    expect(captureBlock(true, false)).toBe('phone.cap.reason.deployment_disabled');
    expect(captureBlock(true, undefined)).toBeNull(); // older server: do not guess
  });

  it('says a recording never arrived rather than that it could not be made', () => {
    const st = captureStatus({
      ...base,
      recording_status: 'failed',
      recording_error: 'not_delivered',
    });
    expect(st.recording.reasonKey).toBe('phone.cap.recordingNotDelivered');
  });

  it('can be rebuilt only when the call was recorded', () => {
    const failed = { ...base, transcription_status: 'failed' };
    expect(canRebuildTranscript({ ...failed, recording_available: true })).toBe(true);
    expect(canRebuildTranscript({ ...failed, recording_available: false })).toBe(false);
  });
});
