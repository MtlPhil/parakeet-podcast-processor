import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getPodcasts, search } from '../api/client';
import { formatDate } from '../dates';

const formatTime = (seconds) => {
  if (seconds == null) return '';
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

// Wraps every case-insensitive occurrence of the query in <mark>.
function Highlight({ text, query }) {
  if (!query) return text;
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  const parts = [];
  let i = 0;
  for (let pos = lower.indexOf(q); pos !== -1; pos = lower.indexOf(q, i)) {
    if (pos > i) parts.push(text.slice(i, pos));
    parts.push(<mark key={pos} className="bg-cover rounded px-0.5">{text.slice(pos, pos + q.length)}</mark>);
    i = pos + q.length;
  }
  parts.push(text.slice(i));
  return parts;
}

const PAGE = 20;
const FIELD = 'border rounded px-2 py-2 sm:py-1.5 text-sm bg-white';

export default function Search() {
  const [params, setParams] = useSearchParams();
  const query = params.get('q') || '';
  const podcast = params.get('podcast') || '';
  const after = params.get('after') || '';
  const before = params.get('before') || '';
  const filtersKey = `${query}|${podcast}|${after}|${before}`;
  const [input, setInput] = useState(query);
  const [podcasts, setPodcasts] = useState([]);
  // The results for the last search sent: { key, results, total, error }.
  const [fetched, setFetched] = useState(null);
  const [more, setMore] = useState(false);
  const valid = query.trim().length >= 2;

  useEffect(() => {
    getPodcasts().then(setPodcasts).catch(() => {});
  }, []);

  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    search(query, { podcast, after, before, limit: PAGE })
      .then(({ results, total }) => {
        if (!cancelled) setFetched({ key: filtersKey, results, total, error: null });
      })
      .catch((e) => {
        if (!cancelled) setFetched({ key: filtersKey, results: null, total: 0, error: e.message });
      });
    return () => { cancelled = true; };
  }, [query, podcast, after, before, filtersKey, valid]);

  const current = valid && fetched?.key === filtersKey ? fetched : null;
  const loading = valid && !current;
  const results = current?.results;
  const error = current?.error;

  // The search in the address, so a reload or the back button keeps it.
  const setSearch = (changes) => {
    const next = { q: query, podcast, after, before, ...changes };
    setParams(Object.fromEntries(Object.entries(next).filter(([, v]) => v)));
  };

  const submit = (e) => {
    e.preventDefault();
    setSearch({ q: input.trim() });
  };

  const showMore = async () => {
    setMore(true);
    try {
      const page = await search(query, { podcast, after, before, offset: results.length, limit: PAGE });
      setFetched((f) => (f?.key === filtersKey ? { ...f, results: [...f.results, ...page.results], total: page.total } : f));
    } catch (e) {
      setFetched((f) => ({ ...f, error: e.message }));
    } finally {
      setMore(false);
    }
  };

  const filtered = Boolean(podcast || after || before);
  const matchLine = () => {
    const what = `"${query}"`;
    if (!results.length) return `No episodes match ${what}${filtered ? ' with these filters' : ''}.`;
    const all = `${current.total} episode${current.total === 1 ? '' : 's'} match ${what}`;
    return results.length < current.total ? `${all}. Showing the first ${results.length}.` : `${all}.`;
  };

  return (
    <div className="max-w-3xl">
      <h1 className="font-display text-4xl sm:text-5xl font-extrabold uppercase leading-[0.95] tracking-tight mb-2">Search</h1>
      <p className="text-sm text-gray-600 mb-4">
        Finds the exact words in episode titles, summaries and transcripts. To ask a question
        instead, use <Link to="/ask" className="link hover:underline">Ask</Link>.
      </p>

      <form onSubmit={submit} role="search" className="mb-3">
        <div className="flex gap-2">
          <label htmlFor="search-input" className="sr-only">Words to find</label>
          <input
            id="search-input"
            autoFocus={!query}
            type="search"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Search transcripts, summaries and episode titles"
            className="flex-1 min-w-0 border rounded px-3 py-2.5 sm:py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink"
          />
          <button
            type="submit"
            disabled={input.trim().length < 2}
            className="px-4 py-2.5 sm:py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft disabled:opacity-50"
          >
            Search
          </button>
        </div>
        <fieldset className="mt-3 flex flex-wrap items-end gap-3 text-sm text-gray-700">
          <legend className="sr-only">Filters</legend>
          <label className="flex flex-col gap-1">
            Show
            <select value={podcast} onChange={(e) => setSearch({ podcast: e.target.value })} className={`${FIELD} max-w-[16rem]`}>
              <option value="">All shows</option>
              {podcasts.map((p) => (
                <option key={p.id} value={p.id}>{p.title}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Published from
            <input type="date" value={after} onChange={(e) => setSearch({ after: e.target.value })} className={FIELD} />
          </label>
          <label className="flex flex-col gap-1">
            To
            <input type="date" value={before} onChange={(e) => setSearch({ before: e.target.value })} className={FIELD} />
          </label>
          {filtered && (
            <button
              type="button"
              onClick={() => setSearch({ podcast: '', after: '', before: '' })}
              className="py-2.5 sm:py-1.5 link"
            >
              Clear filters
            </button>
          )}
        </fieldset>
      </form>

      <div aria-live="polite" className="mb-4">
        {loading && <p role="status" className="text-sm text-gray-600">Searching…</p>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {results && <p role="status" className="text-sm text-gray-600">{matchLine()}</p>}
      </div>

      <div className="border-b">
        {results?.map((r) => (
          <div key={r.episode_id} className="py-5 border-t-2 border-ink">
            <Link to={`/episodes/${r.episode_id}`} className="font-display text-xl font-bold leading-snug title-link">
              <Highlight text={r.episode_title} query={query} />
            </Link>
            <p className="text-sm sm:text-xs text-gray-600 mt-0.5">
              {r.podcast_title}
              {r.date && <> &middot; {formatDate(r.date)}</>}
              {r.segment_count > 0 && (
                <> &middot; {r.segment_count} transcript match{r.segment_count === 1 ? '' : 'es'}</>
              )}
            </p>
            {r.summary_snippet && (
              <p className="text-sm text-gray-700 mt-2 max-w-[70ch]">
                <span className="text-xs font-medium text-gray-600 mr-1">Summary</span>
                <Highlight text={r.summary_snippet} query={query} />
              </p>
            )}
            {r.segments.length > 0 && (
              <ul className="mt-2 space-y-1 max-w-[70ch]">
                {r.segments.map((seg, i) => (
                  <li key={i} className="text-sm text-gray-700 flex gap-2">
                    {seg.start != null ? (
                      <Link
                        to={`/episodes/${r.episode_id}?t=${Math.floor(seg.start)}`}
                        className="text-xs link hover:underline tabular-nums shrink-0 py-1 -my-1 w-12"
                        aria-label={`Open the transcript at ${formatTime(seg.start)}`}
                      >
                        {formatTime(seg.start)}
                      </Link>
                    ) : (
                      <span className="w-12 shrink-0" />
                    )}
                    <span><Highlight text={seg.text} query={query} /></span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
      {results && results.length < current.total && (
        <button
          type="button"
          onClick={showMore}
          disabled={more}
          className="mt-4 px-4 py-2.5 sm:py-2 border border-ink text-sm rounded hover:bg-gray-100 disabled:opacity-50"
        >
          {more ? 'Loading…' : `Show ${Math.min(PAGE, current.total - results.length)} more`}
        </button>
      )}
    </div>
  );
}
