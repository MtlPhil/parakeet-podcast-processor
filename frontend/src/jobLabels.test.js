import { describe, expect, it } from 'vitest';
import { jobLabel } from './jobLabels';

describe('jobLabel', () => {
  it('names known job types in plain words', () => {
    expect(jobLabel('full_pipeline')).toBe('Transcribe and summarize');
    expect(jobLabel('write_linkedin')).toBe('LinkedIn post');
  });

  it('falls back to the type with spaces', () => {
    expect(jobLabel('new_kind')).toBe('new kind');
    expect(jobLabel(undefined)).toBe('');
  });
});
