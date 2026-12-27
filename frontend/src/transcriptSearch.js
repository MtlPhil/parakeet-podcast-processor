// Finding words in a transcript: for the episode page's Find, and to lead a
// summary's quote back to the moment it was said.

// Lower case, no accents, punctuation as spaces: "Café, déjà!" -> "cafe deja".
export const fold = (text) =>
  String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// The transcript as one folded string, with where each segment starts in it.
export function indexTranscript(transcript) {
  let text = '';
  const starts = [];
  for (const seg of transcript) {
    starts.push(text.length);
    text += `${fold(seg.text)} `;
  }
  return { text, starts };
}

const segmentAt = (starts, offset) => {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};

// The segment where a quote begins, or null. The quote's first eight words
// are enough, and survive the summary trimming or rewording its end; a quote
// spoken across segments is still found.
export function findQuote(transcript, index, quote) {
  const words = fold(quote).split(' ').filter(Boolean);
  if (words.length < 3 || !transcript.length) return null;
  const probe = words.slice(0, 8).join(' ');
  const at = index.text.indexOf(probe);
  if (at < 0) return null;
  return transcript[segmentAt(index.starts, at)];
}

// The ids of the segments holding the words searched for, in order. The
// words are matched folded, so "deja" finds "déjà".
export function findMatches(transcript, query) {
  const probe = fold(query);
  if (!probe) return [];
  return transcript.filter((seg) => fold(seg.text).includes(probe)).map((seg) => seg.id);
}
