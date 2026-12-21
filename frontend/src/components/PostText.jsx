import { useState } from 'react';
import MarkdownText from './MarkdownText';
import { plainText } from '../plainText';

// A generated post. A blog post is Markdown and is shown as such; a LinkedIn
// post is shown as it will paste (LinkedIn has no Markdown), and Copy puts
// exactly that text on the clipboard.
export default function PostText({ kind, text }) {
  const [copied, setCopied] = useState(null);
  const shown = kind === 'blog' ? text || '' : plainText(text);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shown);
      setCopied('Copied.');
    } catch {
      setCopied("Couldn't copy here: select the text and copy it instead.");
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <button
          type="button"
          onClick={copy}
          className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
        >
          {kind === 'blog' ? 'Copy Markdown' : 'Copy for LinkedIn'}
        </button>
        <span role="status" className="text-sm text-gray-600">{copied}</span>
      </div>
      {kind === 'blog' ? (
        <MarkdownText text={shown} className="space-y-3 text-[15px] leading-relaxed text-gray-800 max-w-prose" />
      ) : (
        <div className="whitespace-pre-wrap text-[15px] leading-relaxed text-gray-800 max-w-prose">{shown}</div>
      )}
    </div>
  );
}
