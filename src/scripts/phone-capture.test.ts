import { describe, expect, it } from 'vitest';
import { captureStatus, type CaptureInput } from './phone-capture';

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
        .analysis.reasonKey,
    ).toBe('phone.cap.ai.no_transcript');
    expect(
      captureStatus({ ...base, ai_analysis_requested: true, ai_analysis_error: 'groq' }).analysis
        .reasonKey,
    ).toBe('phone.cap.ai.failed');
  });

  it('keeps a requested analysis in progress until the server says otherwise', () => {
    expect(captureStatus({ ...base, ai_analysis_requested: true }).analysis.state).toBe(
      'in_progress',
    );
  });

  it('falls back to an honest unknown for a call that predates the reasons', () => {
    expect(captureStatus(base).recording.reasonKey).toBe('phone.cap.reason.unknown');
  });
});
