import { describe, expect, it } from 'vitest';
import { lineTime, transcriptMessageKey } from './transcript-view';

describe('lineTime', () => {
  it('reads as a position in the call', () => {
    expect(lineTime(0)).toBe('0:00');
    expect(lineTime(16_400)).toBe('0:16');
    expect(lineTime(3_725_000)).toBe('1:02:05');
    expect(lineTime(Number.NaN)).toBe('0:00');
  });
});

describe('transcriptMessageKey', () => {
  it('never calls a missing transcript available, and says why it is missing', () => {
    expect(transcriptMessageKey('ready')).toBeNull();
    expect(transcriptMessageKey('processing')).toBe('transcript.processing');
    expect(transcriptMessageKey('failed', 'no_speech_captured')).toBe('transcript.noSpeech');
    expect(transcriptMessageKey('failed', 'media_start_failed')).toBe('transcript.failed');
    expect(transcriptMessageKey('none', 'org_disabled')).toBe('phone.cap.reason.org_disabled');
    expect(transcriptMessageKey('none', 'something_new')).toBe('transcript.none');
    expect(transcriptMessageKey(undefined)).toBe('transcript.none');
  });
});
