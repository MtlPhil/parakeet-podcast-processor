import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getPodcasts, deletePodcast } from '../api/client';
import SourceBadge from '../components/SourceBadge';
import { TagChips } from '../components/Tags';
import { SORTS, sortBy } from '../podcastSort';
import { Loading, LoadError } from '../components/PageState';

export default function PodcastList() {
  const [podcasts, setPodcasts] = useState(null);
  const [error, setError] = useState(null);
  // In the address, so a reload or the back button keeps them.
  const [searchParams, setSearchParams] = useSearchParams();
  const sort = SORTS[searchParams.get('sort')] ? searchParams.get('sort') : 'name';
  const reversed = searchParams.get('order') === 'reverse';
  const sorted = [...(podcasts || [])].sort(sortBy(sort, reversed));
  const setSort = (key, reverse) =>
    setSearchParams(
      { ...(key !== 'name' && { sort: key }), ...(reverse && { order: 'reverse' }) },
      { replace: true },
    );

  const load = useCallback(
    () => getPodcasts().then(setPodcasts).catch((e) => setError(e.message)),
    []
  );

  useEffect(() => { load(); }, [load]);

  const handleDelete = async (id, title, count) => {
    const what = count === 1 ? 'its 1 episode, with its transcript and digest' : count ? `its ${count} episodes, with their transcripts and digests` : 'it';
    if (!confirm(`Delete "${title}"? This removes ${what} from your library.`)) return;
    try {
      await deletePodcast(id);
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  if (error) return <LoadError message={error} onRetry={() => { setError(null); load(); }} />;
  if (!podcasts) return <Loading />;

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="font-display text-4xl sm:text-5xl font-extrabold uppercase leading-[0.95] tracking-tight">Podcasts</h1>
        <Link
          to="/add"
          className="px-4 py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft"
        >
          Add podcast
        </Link>
      </div>

      {podcasts.length === 0 ? (
        <p className="text-gray-600">No podcasts yet. Add one from its RSS feed, Apple Podcasts or YouTube link.</p>
      ) : (
        <>
        <div className="flex items-center gap-2 mb-3 text-xs text-gray-700">
          <span>Sort by</span>
          <div className="inline-flex rounded border overflow-hidden" role="group" aria-label="Sort by">
            {Object.entries(SORTS).map(([key, { label }]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSort(key, false)}
                aria-pressed={sort === key}
                className={`px-2.5 py-1.5 ${sort === key ? 'bg-ink text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setSort(sort, !reversed)}
            aria-pressed={reversed}
            title="Reverse the order"
            className="inline-flex items-center gap-1 rounded border bg-white px-2.5 py-1.5 text-gray-700 hover:bg-gray-50"
          >
            <span aria-hidden="true">⇅</span>
            {SORTS[sort].orders[reversed ? 1 : 0]}
          </button>
        </div>
        <ul className="grid grid-cols-[minmax(0,1fr)] border-t-2 border-ink divide-y">
          {sorted.map((p) => (
            <li key={p.id} className="py-4 flex items-center gap-4">
              <Link to={`/podcasts/${p.id}`} className="flex-1 min-w-0 rounded">
                <h2 className="font-display text-xl font-bold leading-tight truncate">{p.title}</h2>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-gray-600">
                  <SourceBadge type={p.source_type} />
                  <span>{p.episode_count === 1 ? '1 episode' : `${p.episode_count ?? 0} episodes`}</span>
                  {p.latest_episode_at && (
                    <span>Latest {new Date(p.latest_episode_at).toLocaleDateString()}</span>
                  )}
                  {p.unprocessed_count > 0 && (
                    <span className="text-ink border border-ink px-2 py-0.5 rounded">
                      {p.unprocessed_count} not processed
                    </span>
                  )}
                  <TagChips value={p.category} className="bg-gray-100 text-gray-700 px-2 py-0.5 rounded" />
                </div>
              </Link>
              <button
                onClick={() => handleDelete(p.id, p.title, p.episode_count)}
                aria-label={`Delete ${p.title}`}
                className="shrink-0 px-2 py-1.5 text-sm text-red-700 rounded hover:bg-red-50"
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
        </>
      )}
    </div>
  );
}
