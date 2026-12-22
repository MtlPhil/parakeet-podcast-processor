// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { editionDays, firstState, loadRead, saveRead, splitEdition } from './readState';

afterEach(() => window.localStorage.clear());

const s = (id, day) => ({ id, digest_date: day });

describe('read state', () => {
  it('is remembered per user and starts empty', () => {
    expect(loadRead('ann')).toBeNull();
    saveRead('ann', { since: '2026-12-20', ids: [3] });
    expect(loadRead('ann')).toEqual({ since: '2026-12-20', ids: [3] });
    expect(loadRead('bob')).toBeNull();
    expect(firstState('2026-12-20')).toEqual({ since: '2026-12-20', ids: [] });
  });

  it('ignores a damaged entry', () => {
    window.localStorage.setItem('p3.read.ann', '{nope');
    expect(loadRead('ann')).toBeNull();
  });

  it('puts unread summaries in the edition and the rest under Earlier', () => {
    const fresh = [s(5, '2026-12-20'), s(4, '2026-12-20'), s(3, '2026-12-19')];
    const recent = [s(5, '2026-12-20'), s(4, '2026-12-20'), s(3, '2026-12-19'), s(2, '2026-12-18')];
    const { chapters, earlier } = splitEdition(fresh, recent, [4]);
    expect(chapters.map((c) => c.id)).toEqual([5, 3]);
    expect(earlier.map((c) => c.id)).toEqual([4, 2]);
  });

  it('spans the edition from its oldest day to its newest', () => {
    expect(editionDays([s(5, '2026-12-20'), s(3, '2026-12-18')])).toEqual({
      first: '2026-12-18',
      last: '2026-12-20',
    });
    expect(editionDays([])).toEqual({ first: null, last: null });
  });
});
