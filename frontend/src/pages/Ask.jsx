import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  askStream,
  deleteAskThread,
  getPodcasts,
  getAskStatus,
  getAskThread,
  getAskThreads,
  indexLibrary,
  rateAskAnswer,
  flagAskCitation,
  stopAsk,
} from '../api/client';
import MarkdownText from '../components/MarkdownText';
import { useMe } from '../hooks/useMe';
import { plainText } from '../plainText';
import { ArrowUpRight, Close } from '../components/Icons';
import { formatDate } from '../dates';

const formatTime = (seconds) => {
  if (seconds == null) return '';
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

const STAGES = {
  understanding: 'Reading the question…',
  searching: 'Searching your library…',
  searching_web: 'Searching the web…',
  researching: 'Looking further…',
  answering: 'Writing the answer…',
};

// What a broad question's research is doing (the model's tool calls).
const TOOL_STAGES = {
  search_passages: (d) => (d ? `Searching again: “${d}”…` : 'Searching again…'),
  list_episodes: (d) => (d ? `Listing the episodes of ${d}…` : 'Listing episodes…'),
  get_summary: () => 'Reading an episode summary…',
  count_mentions: (d) => (d ? `Counting mentions of ${d}…` : 'Counting mentions…'),
};
const stageLabel = (stage, tool) =>
  (stage === 'researching' && tool && TOOL_STAGES[tool.name]?.(tool.detail)) || STAGES[stage] || 'Working…';

const KIND_LABELS = { summary: 'Episode summary', topics: 'Episode topics', quote: 'Quote', notes: 'Show notes' };
// Passages written by the digest model, not said in the episode.
const AI_WRITTEN = new Set(['summary', 'topics']);

// Where a source opens: the transcript at its moment (the whole passage
// highlighted), the summary tab, or the episode.
const sourceLink = (s) => {
  if (s.start_s != null) {
    const end = s.end_s != null ? `&end=${Math.ceil(s.end_s)}` : '';
    return `/episodes/${s.episode_id}?t=${Math.floor(s.start_s)}${end}`;
  }
  return AI_WRITTEN.has(s.kind) ? `/episodes/${s.episode_id}?tab=summary` : `/episodes/${s.episode_id}`;
};

// Who speaks in a transcript passage, most talk first, without ads and
// the show's intro.
const passageSpeakers = (s) =>
  (s.speakers || '')
    .split(', ')
    .filter((name) => name && name !== 'Ad' && name !== 'Intro')
    .slice(0, 2)
    .join(' and ');

const sourceLine = (s) =>
  [
    s.podcast_title,
    s.episode_title,
    s.date ? formatDate(s.date) : null,
    s.start_s != null
      ? [passageSpeakers(s), formatTime(s.start_s)].filter(Boolean).join(', ')
      : KIND_LABELS[s.kind],
  ]
    .filter(Boolean)
    .join(' · ');

// One [n] citation: a tap or click opens a popover with the passage's
// start, a link to it in the episode, and a flag for a citation that
// doesn't support its sentence (hover alone fails on touch screens).
function Citation({ source, weak, flagged, onFlag }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  // A footnote number: underlined in the highlighter when its passage backs
  // the sentence, grey and dotted when it may not, red once flagged.
  const tone = flagged
    ? 'text-red-700 underline decoration-red-300 hover:bg-red-100'
    : weak
      ? 'text-gray-600 underline decoration-dotted decoration-gray-400 hover:bg-gray-100'
      : 'text-ink underline decoration-cover-deep decoration-2 hover:bg-cover';
  return (
    <span ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={`Source ${source.n}: ${sourceLine(source)}`}
        className={`relative align-[0.5em] font-sans text-[0.8em] leading-none font-semibold not-italic underline-offset-2 rounded-sm px-0.5 after:absolute after:-inset-x-1 after:-inset-y-3 after:content-[''] ${tone}`}
      >
        {source.n}
      </button>
      {open && (
        <span
          role="dialog"
          className="absolute z-20 left-0 top-full mt-2 w-80 max-w-[85vw] bg-white border-2 border-ink rounded p-3 font-sans text-sm leading-normal text-gray-700 not-italic font-normal block"
        >
          <Link to={sourceLink(source)} className="font-medium title-link block break-words">
            {sourceLine(source)}
          </Link>
          {weak && <span className="block text-ink mt-1">This passage may not support the sentence.</span>}
          <span className="block mt-1 whitespace-pre-line break-words">
            {source.text.length > 240 ? `${source.text.slice(0, 240)}…` : source.text}
          </span>
          {onFlag && (
            <button
              type="button"
              onClick={() => onFlag(source.n, !flagged)}
              className={`mt-2 py-1 ${flagged ? 'text-red-700 font-semibold' : 'text-gray-600 hover:text-gray-900'}`}
            >
              {flagged ? 'Flagged: doesn\'t support this (undo)' : 'Doesn\'t support this sentence'}
            </button>
          )}
        </span>
      )}
    </span>
  );
}

// A [Wn] citation: a web page, kept apart from the podcasts' passages.
function WebCitation({ source }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <span ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={`Web source ${source.n}: ${source.site}`}
        className="relative align-[0.5em] font-sans text-[0.8em] leading-none font-semibold not-italic rounded-sm px-0.5 text-ink underline decoration-gray-400 underline-offset-2 hover:bg-gray-100 after:absolute after:-inset-x-1 after:-inset-y-3 after:content-['']"
      >
        W{source.n}
      </button>
      {open && (
        <span
          role="dialog"
          className="absolute z-20 left-0 top-full mt-2 w-80 max-w-[85vw] bg-white border-2 border-ink rounded p-3 font-sans text-sm leading-normal text-gray-700 not-italic font-normal block"
        >
          <a href={source.url} target="_blank" rel="noopener noreferrer" className="font-medium title-link block break-words">
            {source.site}: {source.title} <ArrowUpRight />
          </a>
          <span className="block text-gray-500 mt-1">From the web, not your podcasts.</span>
          <span className="block mt-1 break-words">
            {source.text.length > 240 ? `${source.text.slice(0, 240)}…` : source.text}
          </span>
        </span>
      )}
    </span>
  );
}

// Answer text (Markdown, see MarkdownText) with [n] citations turned into
// popovers of their sources, and [Wn] into popovers of web pages.
function AnswerText({ text, sources, webSources, weak, flagged, onFlag }) {
  const byWeb = Object.fromEntries((webSources || []).map((s) => [s.n, s]));
  const byNumber = Object.fromEntries((sources || []).map((s) => [s.n, s]));
  const weakNumbers = new Set((weak || []).map((w) => w.n));
  const flags = new Set(flagged || []);
  const isCitation = (part) => /^\[W?\d+\]$/.test(part || '');
  const withCitations = (run) =>
    run.split(/(\[W?\d+\])/g).map((part, i, parts) => {
      // "[1][3]" reads as footnotes 1,3.
      if (part === '' && isCitation(parts[i - 1]) && isCitation(parts[i + 1])) {
        return (
          <span key={i} aria-hidden="true" className="align-[0.5em] font-sans text-[0.8em] leading-none">
            ,
          </span>
        );
      }
      const web = /^\[W(\d+)\]$/.exec(part);
      if (web) {
        const page = byWeb[Number(web[1])];
        return page ? <WebCitation key={i} source={page} /> : part;
      }
      const match = /^\[(\d+)\]$/.exec(part);
      const source = match && byNumber[Number(match[1])];
      if (!source) return part;
      return (
        <Citation
          key={i}
          source={source}
          weak={weakNumbers.has(source.n)}
          flagged={flags.has(source.n)}
          onFlag={onFlag}
        />
      );
    });
  return (
    <MarkdownText
      text={text}
      renderText={withCitations}
      headingLevel={3}
      className="space-y-3 font-read text-[17px] leading-[1.7] text-ink max-w-[65ch]"
      headingClassName="font-display text-xl font-bold leading-tight pt-3"
    />
  );
}

// A summary passage as a reader should see it: older digests kept the
// model's opening line ("Here's a summary...") and its Markdown marks.
const passageText = (source) =>
  AI_WRITTEN.has(source.kind)
    ? plainText(source.text.replace(/^\s*here(?:'s| is)\b[^\n]*:\s*/i, ''))
    : source.text;

// One source, on one line; its passage opens on demand, so a long answer's
// sources don't bury the answer.
function SourceCard({ source }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="py-2">
      <div className="flex items-baseline gap-2">
        <span className="text-xs font-semibold text-ink border border-gray-400 rounded px-1.5 py-0.5 shrink-0 tabular-nums">
          {source.n}
        </span>
        <div className="min-w-0 flex-1">
          <Link to={sourceLink(source)} className="text-sm link hover:underline break-words">
            {sourceLine(source)}
          </Link>
          {AI_WRITTEN.has(source.kind) && (
            <span
              className="ml-2 text-xs text-ink bg-gray-100 border border-gray-400 rounded px-1"
              title="Written by the summarizing model from the transcript, not said in the episode. Check the transcript before quoting it."
            >
              AI summary
            </span>
          )}
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            className="ml-2 text-xs text-gray-600 hover:text-gray-900 py-1"
          >
            {open ? 'Hide passage' : 'Passage'}
          </button>
          {open && (
            <p className="text-sm text-gray-700 mt-1 whitespace-pre-line break-words max-w-prose">
              {passageText(source)}
            </p>
          )}
        </div>
      </div>
    </li>
  );
}

// Web pages the answer drew on, listed apart from the podcasts' passages.
function WebSources({ sources, mode }) {
  const shown = mode === 'answer' ? (sources || []).filter((s) => s.cited) : sources || [];
  if (!shown.length) return null;
  return (
    <div className="mt-4">
      <h3 className="font-display text-lg font-bold uppercase tracking-tight mb-1">From the web</h3>
      <ul className="divide-y border-y">
        {shown.map((s) => (
          <li key={s.n} className="py-2 flex gap-2">
            <span className="text-xs font-semibold text-ink border border-gray-400 rounded px-1.5 py-0.5 shrink-0 h-fit">W{s.n}</span>
            <div className="min-w-0">
              <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium title-link break-words">
                {s.site}: {s.title} <ArrowUpRight />
              </a>
              <p className="text-xs text-gray-600 mt-1 break-words">{s.text}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Sources({ sources, mode }) {
  const [showOthers, setShowOthers] = useState(false);
  if (!sources?.length) return null;
  // With a written answer the cited passages come first and the rest stay
  // folded; when nothing matched they are only the nearest misses, folded;
  // otherwise (keyword results, waiting) every passage is a result.
  const cited =
    mode === 'answer' ? sources.filter((s) => s.cited) : mode === 'not_covered' ? [] : sources;
  const others =
    mode === 'answer' ? sources.filter((s) => !s.cited) : mode === 'not_covered' ? sources : [];
  const othersLabel = mode === 'not_covered' ? 'nearest passage' : 'other passage';
  return (
    <div className="mt-4">
      {cited.length > 0 && (
        <>
          <h3 className="text-sm font-semibold text-gray-900 mb-1">
            {mode === 'answer' ? 'Sources' : 'Passages found'}
          </h3>
          <ul className="divide-y border-y">
            {cited.map((s) => <SourceCard key={s.chunk_id} source={s} />)}
          </ul>
        </>
      )}
      {others.length > 0 && (
        <div className="mt-2">
          <button onClick={() => setShowOthers(!showOthers)} aria-expanded={showOthers} className="text-xs text-gray-600 hover:text-gray-900 py-1">
            {showOthers ? 'Hide' : 'Show'} {others.length} {othersLabel}{others.length === 1 ? '' : 's'}
          </button>
          {showOthers && (
            <ul className="divide-y border-y mt-1">
              {others.map((s) => <SourceCard key={s.chunk_id} source={s} />)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// Feed text (titles, passages) is escaped for Markdown, so pasting the notes
// into Obsidian or Notion can't create links or load images from a feed;
// the answer keeps its [n] citations but loses any link or image syntax.
const escapeMd = (text) => text.replace(/([\\`*_[\]()!<>#|])/g, '\\$1');
const neutralizeLinks = (text) => text.replace(/!\[/g, '!\\[').replace(/\]\(/g, ']\\(');

// The answer with its cited sources as Markdown, for notes: the question as
// the search understood it, when it was asked, and each source quoted.
const asMarkdown = (question, message) => {
  const cited = (message.sources || []).filter((s) => s.cited || message.mode !== 'answer');
  const sources = cited.map((s) => {
    const badge = AI_WRITTEN.has(s.kind) ? ' (AI summary, not said in the episode)' : '';
    const quote = s.text.split('\n').map((line) => `> ${escapeMd(line)}`).join('\n');
    return `[${s.n}] ${escapeMd(sourceLine(s))}${badge} — <${window.location.origin}${sourceLink(s)}>\n${quote}`;
  });
  const web = (message.webSources || [])
    .filter((s) => s.cited)
    .map((s) => `[W${s.n}] ${escapeMd(`${s.site}: ${s.title}`)} (web) — <${s.url}>\n> ${escapeMd(s.text)}`);
  sources.push(...web);
  const asked = new Date().toISOString().slice(0, 10);
  const warning = message.uncited ? '\n\n*This answer cites no passage.*' : '';
  return `## ${escapeMd(message.standalone || question)}\n\n*Asked ${asked}, from my podcast library.*\n\n${neutralizeLinks(message.answer)}${warning}\n\n${sources.join('\n\n')}\n`;
};

// "Searched: …" under an answer, so a narrowed search is never invisible.
function ScopeLine({ scope }) {
  if (!scope) return null;
  const shows = scope.podcasts?.length ? `${scope.podcasts.join(', ')} only` : 'all shows';
  const dates =
    scope.after || scope.before
      ? [scope.after && `from ${scope.after}`, scope.before && `to ${scope.before}`].filter(Boolean).join(' ')
      : 'all dates';
  const coverage =
    scope.episodes_indexed < scope.episodes_processed
      ? ` · ${scope.episodes_indexed} of ${scope.episodes_processed} episodes indexed`
      : ` · ${scope.episodes_indexed} episodes`;
  return (
    <p className="text-xs text-gray-500 mt-3">
      Searched: {shows}, {dates}
      {scope.speakers?.length > 0 && `, what ${scope.speakers.join(' or ')} said`}
      {scope.inferred && ' (read from your question)'}
      {scope.chosen && ' (your filters)'}
      {coverage}
    </p>
  );
}

// Every episode whose transcript mentions what a counting question counts,
// not just the ones the answer's passages come from.
function MentionList({ mentions }) {
  if (!mentions) return null;
  const terms = mentions.terms.join(', ');
  const shown = mentions.list.length;
  return (
    <details className="text-xs text-gray-600 mt-3">
      <summary className="cursor-pointer">
        {mentions.episodes === 1 ? '1 episode mentions' : `${mentions.episodes} episodes mention`} {terms} (
        {mentions.passages} transcript {mentions.passages === 1 ? 'passage' : 'passages'})
      </summary>
      <ul className="mt-2 space-y-1">
        {mentions.list.map((e) => (
          <li key={e.episode_id}>
            <Link to={`/episodes/${e.episode_id}`} className="hover:underline">
              {e.date ? formatDate(e.date) : 'undated'} · {e.podcast_title}: {e.episode_title}
            </Link>{' '}
            <span className="text-gray-500">({e.passages})</span>
          </li>
        ))}
      </ul>
      {mentions.episodes > shown && <p className="mt-1 text-gray-500">and {mentions.episodes - shown} more</p>}
      <RelatedList related={mentions.related} />
    </details>
  );
}

// Episodes found by meaning, not by the counted words: listed apart, never
// added to the count.
function RelatedList({ related }) {
  if (!related?.length) return null;
  return (
    <div className="mt-3">
      <p className="text-gray-600">
        {related.length === 1 ? '1 more episode discusses' : `${related.length} more episodes discuss`} it without those
        words (found by meaning, so check them):
      </p>
      <ul className="mt-1 space-y-1">
        {related.map((e) => (
          <li key={e.episode_id}>
            <Link
              to={`/episodes/${e.episode_id}${e.start_s != null ? `?t=${Math.floor(e.start_s)}${e.end_s != null ? `&end=${Math.ceil(e.end_s)}` : ''}` : ''}`}
              className="hover:underline"
              title={e.text}
            >
              {e.date ? formatDate(e.date) : 'undated'} · {e.podcast_title}: {e.episode_title}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Example questions from your own topics, each a different kind of question.
const EXAMPLE_FORMS = [
  (topic) => `What have my podcasts said about ${topic}?`,
  (topic) => `How often has ${topic} come up, and in which episodes?`,
  (topic) => `Do the guests agree about ${topic}?`,
];

// A conversation's title without the opening most questions share, so a
// list of them reads as their subjects.
const threadSubject = (title) =>
  (title || '').replace(/^(what (have|did) (my )?(podcasts|guests|hosts) (said|say) (about|on)\s+)/i, '') || title;

const NOTICES = {
  paused: 'An episode is being transcribed: these are keyword matches only.',
  low_memory: 'Not enough free memory for the answer model: these are the passages found.',
  llm_failed: 'The answer model failed; the passages it would have used are below.',
  no_llm: 'No answer model is configured; these are the passages found.',
};

function AssistantMessage({ message, question }) {
  const [rating, setRating] = useState(message.rating || 0);
  const [flagged, setFlagged] = useState(message.flagged || []);
  const flag = async (n, on) => {
    const before = flagged;
    setFlagged(on ? [...before, n] : before.filter((x) => x !== n));
    try {
      setFlagged((await flagAskCitation(message.id, n, on)).flagged);
    } catch {
      setFlagged(before);
    }
  };
  const [copied, setCopied] = useState(false);
  const rate = async (value) => {
    const next = rating === value ? 0 : value;
    setRating(next);
    await rateAskAnswer(message.id, next).catch(() => setRating(rating));
  };
  const copy = async () => {
    try {
      if (!navigator.clipboard) throw new Error('no clipboard');
      await navigator.clipboard.writeText(asMarkdown(question, message));
      setCopied('Copied');
    } catch {
      setCopied('Copy failed: your browser blocked the clipboard');
    }
    setTimeout(() => setCopied(false), 2500);
  };
  return (
    <div className="border-t-2 border-ink pt-4">
      {NOTICES[message.mode] && (
        <p className="text-xs text-ink bg-gray-100 border border-gray-400 rounded px-2 py-1 mb-3">
          {NOTICES[message.mode]}
        </p>
      )}
      {message.answer && (
        <AnswerText
          text={message.answer}
          sources={message.sources}
          webSources={message.webSources}
          weak={message.weak}
          flagged={flagged}
          onFlag={message.id ? flag : null}
        />
      )}
      {message.weak?.length > 0 && (
        <p className="text-xs text-ink mt-2">
          {message.weak.length === 1 ? 'One citation (grey, dotted) points' : `${message.weak.length} citations (grey, dotted) point`} to a
          passage that may not support its sentence: check it before relying on it.
        </p>
      )}
      {message.webError && (
        <p className="text-xs text-ink mt-2">The web search failed ({message.webError}); this answer uses your podcasts only.</p>
      )}
      {message.uncited && (
        <p className="text-xs text-ink mt-2">
          This answer cites no passage: check it against the sources before relying on it.
        </p>
      )}
      <Sources sources={message.sources} mode={message.mode} />
      <WebSources sources={message.webSources} mode={message.mode} />
      <ScopeLine scope={message.scope} />
      <MentionList mentions={message.scope?.mentions} />
      {message.id && (
        <div className="flex items-center gap-3 mt-3 text-xs text-gray-500">
          <button onClick={() => rate(1)} className={rating === 1 ? 'text-green-700 font-semibold' : 'hover:text-gray-800'} aria-label="Helpful">
            ▲ Helpful
          </button>
          <button onClick={() => rate(-1)} className={rating === -1 ? 'text-red-700 font-semibold' : 'hover:text-gray-800'} aria-label="Not helpful">
            ▼ Not helpful
          </button>
          <button onClick={copy} className="hover:text-gray-800 ml-auto">
            {copied || 'Copy with sources'}
          </button>
        </div>
      )}
    </div>
  );
}

// Seconds on reading the question after which the page says why it waits.
const SLOW_SECONDS = 30;

// While an answer is written: the stage, the time so far, and the passages
// as soon as the search has found them, so there is something to read.
function Pending({ stage, tool, sources, startedAt }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.round((now - (startedAt || now)) / 1000);
  return (
    <div className="border-t-2 border-ink pt-4">
      <p className="text-sm text-gray-600" role="status">
        <span className="animate-pulse">{stageLabel(stage, tool)}</span>{' '}
        <span className="tabular-nums">{seconds} s</span>
      </p>
      {stage === 'understanding' && seconds >= SLOW_SECONDS && (
        <p className="text-xs text-gray-500 mt-1">
          The model is slow to answer. If its provider is overloaded, P3 retries, then switches
          to a backup model. The answer is saved even if you leave this page.
        </p>
      )}
      {sources?.length > 0 && (
        <>
          <p className="text-xs text-gray-500 mt-1">
            With a local model an answer can take a few minutes. The passages it will use are ready to read now.
          </p>
          <Sources sources={sources} mode="passages" />
        </>
      )}
    </div>
  );
}

// A stored assistant message in the shape the page uses.
const fromStored = (m) => ({
  id: m.id,
  role: m.role,
  answer: m.content,
  content: m.content,
  sources: m.citations || [],
  mode: m.mode || 'answer',
  scope: m.scope,
  standalone: m.standalone,
  weak: m.weak_citations,
  uncited: (m.mode || 'answer') === 'answer' && m.role === 'assistant' && !m.citations?.some((c) => c.cited),
  rating: m.rating,
  flagged: m.flagged || [],
  webSources: m.web_sources || [],
});

const LOST = 'The connection was lost; the answer is still being written and will appear here.';

export default function Ask() {
  const { me } = useMe();
  const [params, setParams] = useSearchParams();
  const threadId = params.get('thread');
  const [threads, setThreads] = useState([]);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(null);
  const [tool, setTool] = useState(null);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState(null);
  const [showThreads, setShowThreads] = useState(false);
  // Bumped when the stream drops mid-answer: loads the thread again, which
  // checks back until the answer is stored.
  const [reload, setReload] = useState(0);
  // Optional limits the user sets; empty means the question decides.
  const [podcasts, setPodcasts] = useState([]);
  const [filters, setFilters] = useState({ podcast: '', after: '', before: '' });
  const [showFilters, setShowFilters] = useState(false);
  // "Also search the web": per viewer, off by default (it sends the question
  // to the web search the admin set up).
  const [webOn, setWebOn] = useState(() => {
    try {
      return localStorage.getItem('p3.ask.web') === '1';
    } catch {
      return false;
    }
  });
  const toggleWeb = () => {
    setWebOn(!webOn);
    try {
      localStorage.setItem('p3.ask.web', webOn ? '0' : '1');
    } catch {
      // Private window: the choice lasts for this page only.
    }
  };
  const activeFilters = Boolean(filters.podcast || filters.after || filters.before);
  const lastRef = useRef(null);
  const inputRef = useRef(null);
  const abortRef = useRef(null);

  const loadThreads = useCallback(() => getAskThreads().then(setThreads).catch(() => {}), []);
  useEffect(() => { loadThreads(); }, [loadThreads]);
  useEffect(() => { getAskStatus().then(setStatus).catch(() => {}); }, []);
  useEffect(() => { getPodcasts().then(setPodcasts).catch(() => {}); }, []);

  useEffect(() => {
    if (busy) return;
    if (!threadId) {
      setMessages([]);
      return;
    }
    // An answer still being written (the page was closed meanwhile): show it
    // as pending and check back until it's stored.
    let timer;
    let cancelled = false;
    const load = () =>
      getAskThread(threadId)
        .then((t) => {
          if (cancelled) return;
          const stored = t.messages.map(fromStored);
          setMessages(
            t.answering
              ? [...stored, { role: 'assistant', answer: '', sources: [], streaming: true, startedAt: Date.now() }]
              : stored
          );
          if (t.answering) timer = setTimeout(load, 4000);
          else setError((e) => (e === LOST ? null : e)); // it has arrived
        })
        .catch((e) => setError(e.message));
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // Only when the thread changes (or a dropped stream asks again); a
    // running answer updates messages itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId, reload]);

  // To the start of the latest message, so a long answer opens at its
  // first line rather than at the end of its sources.
  useEffect(() => {
    lastRef.current?.scrollIntoView({ block: 'start' });
  }, [messages.length]);

  const submit = async (e, text) => {
    e?.preventDefault();
    const question = (text ?? input).trim();
    if (!question || busy) return;
    setInput('');
    setError(null);
    setBusy(true);
    setStage('understanding');
    const pending = {
      role: 'assistant',
      answer: '',
      sources: [],
      mode: 'answer',
      streaming: true,
      startedAt: Date.now(),
    };
    setMessages((prev) => [...prev, { role: 'user', content: question }, pending]);
    const update = (patch) =>
      setMessages((prev) => [...prev.slice(0, -1), { ...prev[prev.length - 1], ...patch }]);
    const controller = new AbortController();
    abortRef.current = controller;
    let streamed = '';
    let finished = false;
    let stored = false;
    try {
      await askStream(
        question,
        threadId,
        (event) => {
          if (event.event === 'thread') {
            stored = true;
            // Stored already: from here the page can be left and come back.
            if (event.thread_id !== threadId) setParams({ thread: event.thread_id }, { replace: !threadId });
          } else if (event.event === 'status') {
            setStage(event.stage);
            setTool(event.tool ? { name: event.tool, detail: event.detail } : null);
          }
          else if (event.event === 'sources') update({ sources: event.sources, webSources: event.web_sources });
          else if (event.event === 'token') {
            streamed += event.text;
            update({ answer: streamed });
          } else if (event.event === 'done') {
            finished = true;
            update({
              id: event.message_id,
              answer: event.answer,
              sources: event.sources,
              webSources: event.web_sources,
              webError: event.web_error,
              mode: event.mode,
              scope: event.scope,
              standalone: event.understanding?.question,
              weak: event.weak_citations,
              uncited: event.uncited_answer,
              streaming: false,
            });
            if (event.thread_id !== threadId) setParams({ thread: event.thread_id }, { replace: !threadId });
          } else if (event.event === 'error') {
            finished = true;
            // The question and this failure are stored in the thread: stay in it.
            if (event.thread_id !== threadId) setParams({ thread: event.thread_id }, { replace: !threadId });
            throw new Error(event.detail);
          }
        },
        controller.signal,
        {
          podcast_ids: filters.podcast ? [Number(filters.podcast)] : undefined,
          after: filters.after || undefined,
          before: filters.before || undefined,
          web: webOn || undefined,
        }
      );
      // The stream ended before the answer did.
      if (!finished) throw new Error(LOST);
    } catch (err) {
      // The question is stored and the server reported no failure: the
      // connection dropped (Safari says only "Load failed"). The answer is
      // still being written server-side: load the thread again, which checks
      // back until it's stored.
      const dropped = stored && !finished && err.name !== 'AbortError';
      if (err.name !== 'AbortError') setError(dropped ? LOST : err.message);
      if (dropped) setReload((n) => n + 1);
      if (!stored) {
        // Refused (e.g. another answer is being written): take it back off.
        setMessages((prev) => prev.slice(0, -2));
        setInput(question);
      } else {
        update({ streaming: false });
      }
    } finally {
      setBusy(false);
      setStage(null);
      loadThreads();
    }
  };

  const removeThread = async (id, title) => {
    if (!window.confirm(`Delete the conversation "${title}"? This can't be undone.`)) return;
    await deleteAskThread(id).catch((e) => setError(e.message));
    if (id === threadId) setParams({});
    loadThreads();
  };

  const index = status?.index;
  // Example questions from the user's own recent topics, else generic ones.
  const examples = status?.suggestions?.length
    ? status.suggestions.slice(0, 3).map((topic, i) => EXAMPLE_FORMS[i % EXAMPLE_FORMS.length](topic))
    : [
        'What did my podcasts say this month about the topic I follow most?',
        'Which guests disagreed with each other, and on what?',
        'Quels épisodes récents parlent de santé?',
      ];
  const partlyIndexed = index && index.episodes < index.processed_episodes;
  const questionFor = (i) => messages[i - 1]?.content || '';

  return (
    <div className="max-w-5xl flex flex-col lg:flex-row gap-6">
      <aside className="lg:w-56 shrink-0">
        <div className="flex items-center justify-between lg:block">
          <button
            onClick={() => { setParams({}); setShowThreads(false); }}
            disabled={busy}
            className="px-3 py-2.5 lg:py-1.5 text-sm bg-ink text-white rounded hover:bg-ink-soft disabled:opacity-50 lg:w-full"
          >
            New question
          </button>
          <button onClick={() => setShowThreads(!showThreads)} aria-expanded={showThreads} className="lg:hidden text-sm text-gray-700 py-2.5">
            {showThreads ? 'Hide' : 'Past'} conversations ({threads.length})
          </button>
        </div>
        <ul className={`${showThreads ? 'block' : 'hidden'} lg:block mt-3 space-y-1`}>
          {threads.map((t) => (
            <li key={t.id} className="group flex items-center gap-1">
              <button
                onClick={() => { setParams({ thread: t.id }); setShowThreads(false); }}
                disabled={busy}
                aria-current={t.id === threadId ? 'page' : undefined}
                className={`flex-1 min-w-0 text-left text-sm px-2 py-2 rounded ${t.id === threadId ? 'bg-gray-200 text-gray-900' : 'text-gray-700 hover:bg-gray-100'}`}
                title={t.title}
              >
                <span className="block line-clamp-2 first-letter:uppercase">{threadSubject(t.title)}</span>
                <span className="block text-xs text-gray-600">{formatDate(t.updated_at || t.created_at)}</span>
              </button>
              <button
                onClick={() => removeThread(t.id, t.title)}
                className="size-11 lg:size-8 grid place-items-center shrink-0 rounded text-gray-500 hover:text-red-700 hover:bg-red-50 lg:opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                aria-label={`Delete conversation: ${t.title}`}
              >
                <Close />
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="flex-1 min-w-0">
        <h1 className="font-display text-4xl sm:text-5xl font-extrabold uppercase leading-[0.95] tracking-tight mb-1">Ask your library</h1>
        <p className="text-sm text-gray-600 mb-4 text-pretty">
          Answers come only from your podcasts. Each claim links to the transcript moment, or the episode summary, it comes from.
        </p>

        {partlyIndexed && (
          <div className="text-xs text-gray-600 bg-gray-50 border rounded px-3 py-2 mb-4 flex items-center gap-3">
            <span>
              {index.episodes} of {index.processed_episodes} episodes are indexed; answers can only use those.
            </span>
            {me?.role === 'admin' && (
              <button
                onClick={() => indexLibrary().then(() => setStatus({ ...status, indexing: true }))}
                disabled={status.indexing}
                className="ml-auto px-2 py-1 bg-white border rounded hover:bg-gray-100 disabled:opacity-50"
              >
                {status.indexing ? 'Indexing queued' : 'Index the rest'}
              </button>
            )}
          </div>
        )}
        {status?.models_paused && (
          <p className="text-xs text-ink bg-gray-100 border border-gray-400 rounded px-3 py-2 mb-4">
            An episode is being transcribed right now, so answers are limited to keyword matches until it finishes.
          </p>
        )}

        {messages.length === 0 && (
          <div className="mb-6">
            <p className="text-sm text-gray-700 mb-2">Try one of these (it goes in the box below, to edit or send):</p>
            <div className="flex flex-col gap-2">
              {examples.map((q) => (
                <button
                  key={q}
                  onClick={() => { setInput(q); inputRef.current?.focus(); }}
                  className="text-left text-[15px] text-ink border border-gray-300 hover:border-ink hover:bg-gray-100 rounded px-3 py-2"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-4 mb-4">
          {messages.map((m, i) =>
            m.role === 'user' ? (
              <div key={i} ref={i === messages.length - 1 ? lastRef : null} className="flex justify-end scroll-mt-20">
                <p className="bg-gray-100 text-ink text-[15px] font-medium rounded px-4 py-2 max-w-[85%] whitespace-pre-line">
                  {m.content}
                </p>
              </div>
            ) : (
              <div key={m.id || i} ref={i === messages.length - 1 ? lastRef : null} className="scroll-mt-20">
                {m.streaming && !m.answer ? (
                  <Pending stage={stage} tool={tool} sources={m.sources} startedAt={m.startedAt} />
                ) : (
                  <AssistantMessage message={m} question={questionFor(i)} />
                )}
              </div>
            )
          )}
        </div>

        {error && <p role="alert" className="text-sm text-red-700 mb-3">{error}</p>}

        <form onSubmit={submit} className="sticky bottom-0 bg-paper pt-2 pb-4 border-t-2 border-ink lg:border-t-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-2 text-sm sm:text-xs">
            <button
              type="button"
              onClick={() => setShowFilters(!showFilters)}
              aria-expanded={showFilters}
              className={`px-3 sm:px-2 py-2.5 sm:py-1 rounded border ${activeFilters ? 'border-gray-400 bg-gray-100 text-ink' : 'text-gray-600 hover:bg-gray-100'}`}
            >
              {activeFilters ? 'Filters on' : 'Filters'}
            </button>
            {status?.web_search && (
              <label
                className="flex items-center gap-2 py-2.5 sm:py-0 text-gray-600"
                title={
                  status.web_search === 'gemini'
                    ? 'Sends your question to Google Search through Gemini'
                    : 'Sends your question to the SearXNG search server set up for P3'
                }
              >
                <input type="checkbox" checked={webOn} onChange={toggleWeb} className="size-4" />
                Also search the web
              </label>
            )}
            {activeFilters && (
              <button
                type="button"
                onClick={() => setFilters({ podcast: '', after: '', before: '' })}
                className="py-2.5 sm:py-0 text-gray-600 hover:text-gray-800"
              >
                Clear
              </button>
            )}
          </div>
          {showFilters && (
            <div className="flex flex-wrap items-end gap-3 mb-2 text-sm sm:text-xs">
              <label className="flex flex-col gap-1">
                Show
                <select
                  value={filters.podcast}
                  onChange={(e) => setFilters({ ...filters, podcast: e.target.value })}
                  className="border rounded px-2 py-2 sm:py-1 max-w-[16rem]"
                >
                  <option value="">All shows</option>
                  {podcasts.map((p) => (
                    <option key={p.id} value={p.id}>{p.title}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                From
                <input type="date" value={filters.after} onChange={(e) => setFilters({ ...filters, after: e.target.value })} className="border rounded px-2 py-2 sm:py-1" />
              </label>
              <label className="flex flex-col gap-1">
                To
                <input type="date" value={filters.before} onChange={(e) => setFilters({ ...filters, before: e.target.value })} className="border rounded px-2 py-2 sm:py-1" />
              </label>
            </div>
          )}
          <div className="flex gap-2">
            <label htmlFor="ask-input" className="sr-only">Your question</label>
            <textarea
              id="ask-input"
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) submit(e);
              }}
              rows={2}
              maxLength={2000}
              placeholder={messages.length ? 'Ask a follow-up…' : 'Ask about anything said in your podcasts…'}
              className="flex-1 border rounded px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ink"
            />
            {busy ? (
              <button
                type="button"
                onClick={() => stopAsk().catch((e) => setError(e.message))}
                title="Stops the answer where it is and keeps what was written"

                className="px-4 py-2 border text-sm rounded hover:bg-gray-100"
              >
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="px-4 py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft disabled:opacity-50"
              >
                Ask
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
