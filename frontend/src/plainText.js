// LLM text without its Markdown marks: for excerpts, and for copying a post
// to paste where Markdown would show as asterisks.

const HEADING_LINE = /^(?:#{1,6}\s+.+|\*\*[^*]+\*\*:?)$/;

export function plainText(text) {
  if (!text) return '';
  return text
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s*#{1,6}\s+/, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1$2')
        .replace(/^(\s*)[*•]\s+/, '$1- ')
    )
    .join('\n')
    .trim();
}

// The first paragraph of prose, skipping title lines; for a short excerpt.
export function excerpt(text) {
  if (!text) return '';
  for (const para of text.split(/\n\s*\n/)) {
    const lines = para
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !HEADING_LINE.test(l) && !/^[-*•]\s/.test(l));
    if (lines.length) return plainText(lines.join(' '));
  }
  return plainText(text);
}
