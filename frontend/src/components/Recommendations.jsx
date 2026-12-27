import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { dismissRecommendation, fetchPodcast, getRecommendations } from '../api/client';
import { useJobPoller } from '../hooks/useJobPoller';
import { formatDate } from '../dates';

const BUTTON = 'px-3 py-2.5 sm:py-1.5 border rounded text-sm disabled:opacity-50';

function Item({ item, heading, meta, action, onAction, onDismiss, busy }) {
  return (
    <li className="py-4">
      <h4 className="font-medium leading-6">{heading}</h4>
      <p className="text-sm text-gray-600">{meta}</p>
      {item.description && <p className="mt-1 text-[15px] text-gray-700 max-w-[65ch]">{item.description}</p>}
      <p className="mt-1 text-sm text-gray-600">
        Because you liked{' '}
        <Link to={`/episodes/${item.because.id}`} className="link">{item.because.title}</Link>
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onAction}
          aria-label={`${action}: ${heading}`}
          className={`${BUTTON} border-ink hover:bg-gray-100`}
        >
          {action}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onDismiss}
          aria-label={`Not interested: ${heading}`}
          className={`${BUTTON} border-transparent text-gray-700 hover:bg-gray-100`}
        >
          Not interested
        </button>
      </div>
    </li>
  );
}

// More like the episodes the user liked: past episodes of their shows, then
// new shows. Nothing until something is liked. A change of `ratings` (a like
// given on the page) looks again.
export default function Recommendations({ ratings = 0 }) {
  const [found, setFound] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const { job, isPolling, startPolling } = useJobPoller();
  const navigate = useNavigate();

  const finished = job && !isPolling ? job.id : null;
  const load = useCallback(async () => {
    try {
      const result = await getRecommendations();
      setFound(result);
      setError(null);
      if (result.job_id) startPolling(result.job_id);
    } catch (e) {
      setError(e.message);
    }
  }, [startPolling]);

  useEffect(() => {
    load();
  }, [load, ratings, finished]);

  const run = async (action) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const drop = async (key) => {
    await dismissRecommendation(key);
    const others = (items) => items.filter((i) => i.key !== key);
    setFound((f) => ({ ...f, episodes: others(f.episodes), podcasts: others(f.podcasts) }));
  };

  const add = (episode) =>
    run(async () => {
      await fetchPodcast(episode.podcast_id, { episode_guids: [episode.guid] });
      setNotice(`Fetching "${episode.title}". Its summary appears here when it is done.`);
      await drop(episode.key);
    });

  const preview = (show) => {
    const query = new URLSearchParams({ feed: show.feed_url });
    if (show.guid) query.set('episode', show.guid);
    navigate(`/add?${query}`);
  };

  if (!found?.likes) return null;
  const { episodes, podcasts } = found;
  const nothing = episodes.length + podcasts.length === 0;

  return (
    <section aria-labelledby="more-like" className="border-t-2 border-ink pt-6 mb-10">
      <h2 id="more-like" className="font-display text-xl font-bold uppercase tracking-tight">
        More like what you liked
      </h2>
      <div aria-live="polite" className="text-sm">
        {isPolling && <p className="mt-1 text-gray-600">Looking for more…</p>}
        {!isPolling && nothing && <p className="mt-1 text-gray-600">Nothing new to suggest for now.</p>}
        {notice && <p className="mt-1 text-green-800">{notice}</p>}
        {error && <p role="alert" className="mt-1 text-red-700">{error}</p>}
      </div>
      {episodes.length > 0 && (
        <>
          <h3 className="mt-4 font-display text-lg font-bold">From podcasts you follow</h3>
          <ul className="divide-y">
            {episodes.map((e) => (
              <Item
                key={e.key}
                item={e}
                heading={e.title}
                meta={[e.podcast_title, e.date && formatDate(e.date)].filter(Boolean).join(' · ')}
                action="Add episode"
                onAction={() => add(e)}
                onDismiss={() => run(() => drop(e.key))}
                busy={busy}
              />
            ))}
          </ul>
        </>
      )}
      {podcasts.length > 0 && (
        <>
          <h3 className="mt-4 font-display text-lg font-bold">New podcasts</h3>
          <p className="text-sm text-gray-600">
            From Apple’s podcast directory, searched with the guests and topics of episodes you liked.
          </p>
          <ul className="divide-y">
            {podcasts.map((p) => (
              <Item
                key={p.key}
                item={p}
                heading={p.name}
                meta={`Episode: ${p.title}`}
                action="Preview podcast"
                onAction={() => preview(p)}
                onDismiss={() => run(() => drop(p.key))}
                busy={busy}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
