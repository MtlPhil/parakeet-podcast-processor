import { describe, expect, it } from 'vitest';
import { excerpt, plainText } from './plainText';

describe('plainText', () => {
  it('drops emphasis and heading marks, keeps the words', () => {
    expect(plainText('## Title\n**Bold** and *italic* text')).toBe('Title\nBold and italic text');
  });

  it('turns star bullets into dashes and leaves arithmetic alone', () => {
    expect(plainText('* one\n* two')).toBe('- one\n- two');
    expect(plainText('2 * 3 = 6')).toBe('2 * 3 = 6');
  });
});

describe('excerpt', () => {
  it('skips title lines and lists to the first prose paragraph', () => {
    expect(excerpt('**Overview**\nThe hosts *debate* AI.\n\n- a list')).toBe('The hosts debate AI.');
  });

  it('is empty for no text', () => {
    expect(excerpt(null)).toBe('');
  });
});
