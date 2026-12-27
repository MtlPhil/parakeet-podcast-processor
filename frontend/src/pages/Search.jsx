import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { search } from '../api/client';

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

export default function Search() {
  const [params, setParams] = useSearchParams();
  const query = params.get('q') || '';
  const [input, setInput] = useState(query);
  // The response for the last query sent: { query, results, error }.
  const [fetched, setFetched] = useState(null);
  const valid = query.trim().length >= 2;

  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    search(query)
      .then((results) => { if (!cancelled) setFetched({ query, results, error: null }); })
      .catch((e) => { if (!cancelled) setFetched({ query, results: null, error: e.message }); });
    return () => { cancelled = true; };
  }, [query, valid]);

  const current = valid && fetched?.query === query ? fetched : null;
  const loading = valid && !current;
  const results = current?.results;
  const error = current?.error;

  const submit = (e) => {
    e.preventDefault();
    setParams(input.trim() ? { q: input.trim() } : {});
  };

  return (
    <div className="max-w-3xl">
      <h1 className="font-display text-4xl sm:text-5xl font-extrabold uppercase leading-[0.95] tracking-tight mb-2">Search</h1>
      <p className="text-sm text-gray-600 mb-4">
        Finds the exact words in episode titles, summaries and transcripts. To ask a question
        instead, use <Link to="/ask" className="link hover:underline">Ask</Link>.
      </p>

      <form onSubmit={submit} role="search" className="flex gap-2 mb-6">
        <label htmlFor="search-input" className="sr-only">Words to find</label>
        <input
          id="search-input"
          autoFocus={!query}
          type="search"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Search transcripts, summaries and episode titles"
          className="flex-1 min-w-0 border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink"
        />
        <button
          type="submit"
          disabled={input.trim().length < 2}
          className="px-4 py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft disabled:opacity-50"
        >
          Search
        </button>
      </form>

      {loading && <p role="status" className="text-sm text-gray-600">Searching…</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {results && (
        <p role="status" className="text-sm text-gray-600 mb-4">
          {results.length === 0
            ? `No episodes match "${query}".`
            : `${results.length} episode${results.length === 1 ? '' : 's'} match "${query}".`}
        </p>
      )}

      <div className="border-b">
        {results?.map((r) => (
          <div key={r.episode_id} className="py-5 border-t-2 border-ink">
            <Link to={`/episodes/${r.episode_id}`} className="font-display text-xl font-bold leading-tight title-link">
              <Highlight text={r.episode_title} query={query} />
            </Link>
            <p className="text-xs text-gray-600 mt-0.5">
              {r.podcast_title}
              {r.date && <> &middot; {new Date(r.date).toLocaleDateString()}</>}
              {r.segment_count > 0 && (
                <> &middot; {r.segment_count} transcript match{r.segment_count === 1 ? '' : 'es'}</>
              )}
            </p>
            {r.summary_snippet && (
              <p className="text-sm text-gray-700 mt-2">
                <span className="text-xs font-medium text-gray-600 mr-1">Summary</span>
                <Highlight text={r.summary_snippet} query={query} />
              </p>
            )}
            {r.segments.length > 0 && (
              <ul className="mt-2 space-y-1">
                {r.segments.map((seg, i) => (
                  <li key={i} className="text-sm text-gray-700 flex gap-2">
                    {seg.start != null ? (
                      <Link
                        to={`/episodes/${r.episode_id}?t=${Math.floor(seg.start)}`}
                        className="text-xs link hover:underline tabular-nums shrink-0 pt-0.5 w-12"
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
    </div>
  );
}
