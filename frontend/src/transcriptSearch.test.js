import { describe, expect, it } from 'vitest';
import { findMatches, findQuote, fold, indexTranscript } from './transcriptSearch';

const transcript = [
  { id: 1, text: 'Welcome back to the show.' },
  { id: 2, text: 'The thing about déjà vu is that' },
  { id: 3, text: 'it never feels like the first time, honestly.' },
];

describe('transcript search', () => {
  it('folds case, accents and punctuation', () => {
    expect(fold('Café, déjà!')).toBe('cafe deja');
  });

  it('finds where a quote begins, across segments, despite punctuation', () => {
    const index = indexTranscript(transcript);
    expect(findQuote(transcript, index, '"The thing about déjà vu is that it never feels..."').id).toBe(2);
    expect(findQuote(transcript, index, 'It never feels like the first time')).toEqual(transcript[2]);
    expect(findQuote(transcript, index, 'Something nobody said at all')).toBeNull();
    expect(findQuote(transcript, index, 'Too short')).toBeNull();
  });

  it('lists the segments holding the words searched for', () => {
    expect(findMatches(transcript, 'DEJA')).toEqual([2]);
    expect(findMatches(transcript, 'the')).toEqual([1, 2, 3]);
    expect(findMatches(transcript, '  ')).toEqual([]);
  });
});
