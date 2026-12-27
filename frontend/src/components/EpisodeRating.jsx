import { useState } from 'react';
import { dislikeEpisode, likeEpisode, unlikeEpisode } from '../api/client';
import { ThumbDown, ThumbUp } from './Icons';

const BUTTON =
  'inline-flex items-center gap-1.5 px-3 py-2.5 sm:py-1.5 border rounded text-sm disabled:opacity-50';

// Like an episode (more like it is recommended on Today) or dislike it,
// which removes it from the library. onRated follows a like or its undoing,
// onDisliked the removal.
export default function EpisodeRating({ episode, onRated, onDisliked, className = '' }) {
  const [liked, setLiked] = useState(Boolean(episode.liked));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const run = async (action) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleLike = () =>
    run(async () => {
      await (liked ? unlikeEpisode : likeEpisode)(episode.id);
      setLiked(!liked);
      onRated?.();
    });

  const dislike = () => {
    if (!window.confirm(
      `Not interested in "${episode.title}"? It leaves your library with its transcript and ` +
      'summary, and recommendations will avoid episodes like it.'
    )) return;
    run(async () => {
      await dislikeEpisode(episode.id);
      onDisliked?.();
    });
  };

  return (
    <div className={className}>
      <div role="group" aria-label={`Rate ${episode.title}`} className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={liked}
          disabled={busy}
          onClick={toggleLike}
          className={`${BUTTON} ${liked ? 'bg-ink text-white border-ink hover:bg-ink-soft' : 'bg-white hover:bg-gray-50'}`}
        >
          <ThumbUp filled={liked} /> Like
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={dislike}
          className={`${BUTTON} bg-white hover:bg-gray-50`}
        >
          <ThumbDown /> Dislike
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}
