import { Tabs } from '../components/Tabs';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { addPodcast, bulkAddPodcasts, previewSource } from '../api/client';
import { useJobPoller } from '../hooks/useJobPoller';
import JobProgress from '../components/JobProgress';
import EpisodePicker from '../components/EpisodePicker';
import { TagInput } from '../components/Tags';
import DiscoverPodcasts from '../components/DiscoverPodcasts';

const DEFAULT_SELECTED = 5;

// The newest `count` episodes not already in the library.
const defaultSelection = (episodes, count) =>
  new Set(episodes.filter((ep) => !ep.in_library).slice(0, count).map((ep) => ep.guid));

// One URL per line; anything after the URL on a line is ignored.
const parseUrls = (text) =>
  [...new Set(text.split('\n').map((line) => line.match(/https?:\/\/\S+/)?.[0]).filter(Boolean))];

// Feed URLs from an OPML file, the subscription export of podcast apps.
const opmlUrls = (xml) =>
  [...new DOMParser().parseFromString(xml, 'text/xml').querySelectorAll('outline[xmlUrl]')]
    .map((el) => el.getAttribute('xmlUrl'));

export default function AddPodcast({ embedded = false }) {
  const [mode, setMode] = useState('single');
  const [bulkText, setBulkText] = useState('');
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [isPlaylist, setIsPlaylist] = useState(false);
  const [preview, setPreview] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const { job, isPolling, startPolling } = useJobPoller();
  const navigate = useNavigate();
  // A recommended show: ?feed= opens its preview, with ?episode= (a guid),
  // the episode that led to it, picked.
  const [params] = useSearchParams();
  const linked = useRef(params.get('feed'));

  const startFetch = async (body) => {
    const result = await addPodcast(body);
    setIsPlaylist(result.podcast_id == null);
    startPolling(result.job_id);
  };

  const handlePreview = (e) => {
    e.preventDefault();
    return previewUrl(url);
  };

  // A show picked in Discover: its feed goes through the same preview.
  const pickShow = (feedUrl, showName) => {
    setUrl(feedUrl);
    if (!name) setName(showName || '');
    return previewUrl(feedUrl);
  };

  const previewUrl = async (target, episode = null) => {
    setError(null);
    setSubmitting(true);

    try {
      const result = await previewSource(target);
      setPreview(result);
      setSelected(
        result.episodes.some((ep) => ep.guid === episode)
          ? new Set([episode])
          : defaultSelection(result.episodes, DEFAULT_SELECTED)
      );
    } catch (e) {
      // Playlists can't be previewed (every video is imported automatically);
      // fall back to the direct add-and-fetch flow instead of erroring out.
      if (/playlist/i.test(e.message)) {
        try {
          await startFetch({ url: target, name: name || undefined, category: category || undefined });
        } catch (e2) {
          setError(e2.message);
        }
      } else {
        setError(e.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    const feed = linked.current;
    if (!feed) return;
    linked.current = null;
    setUrl(feed);
    previewUrl(feed, params.get('episode'));
    // Once, for the address the page was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConfirm = async (e) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      await startFetch({
        url: preview.url,
        name: name || preview.name || undefined,
        category: category || undefined,
        episode_guids: Array.from(selected),
      });
    } catch (e) {
      setError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulk = async (e) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = await bulkAddPodcasts(parseUrls(bulkText), category || undefined);
      startPolling(result.job_id);
    } catch (e) {
      setError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const importOpml = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const urls = opmlUrls(await file.text());
    if (urls.length === 0) {
      setError('No feeds found in that OPML file.');
      return;
    }
    setError(null);
    setBulkText((prev) => [prev.trim(), ...urls].filter(Boolean).join('\n'));
  };

  const done = job?.status === 'completed';

  return (
    <div className="max-w-lg">
      {!embedded && <h1 className="font-display text-4xl sm:text-5xl font-extrabold uppercase leading-[0.95] tracking-tight mb-6">Add podcast</h1>}

      {!preview && !job && (
        <Tabs
          idPrefix="add"
          label="How to add"
          value={mode}
          onChange={(value) => { setMode(value); setError(null); }}
          withPanel={false}
          className="mb-4"
          tabs={[
            { id: 'single', label: 'One podcast' },
            { id: 'discover', label: 'Discover' },
            { id: 'bulk', label: 'Bulk add' },
          ]}
        />
      )}

      {mode === 'discover' && !preview && !job && (
        <>
          <DiscoverPodcasts onPick={pickShow} />
          {submitting && <p className="text-sm text-gray-500 mt-3">Loading the episodes...</p>}
          {error && <p className="text-sm text-red-700 mt-3">{error}</p>}
        </>
      )}

      {mode === 'bulk' && !job && (
        <form onSubmit={handleBulk} className="space-y-4">
          <div>
            <label htmlFor="bulk-urls" className="block text-sm font-medium text-gray-700 mb-1">
              URLs, one per line
            </label>
            <textarea
              id="bulk-urls"
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              rows={10}
              placeholder={'https://example.com/feed.rss\nhttps://podcasts.apple.com/...\nhttps://www.youtube.com/@channel'}
              className="w-full border rounded px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-ink"
            />
            <p className="mt-1 text-xs text-gray-500">
              Same kinds of links as a single add. Each new podcast fetches its newest
              episodes per your settings; podcasts already in the library are skipped.
              {' '}{parseUrls(bulkText).length} URL{parseUrls(bulkText).length === 1 ? '' : 's'} found.
            </p>
            <label className="inline-block mt-2 text-sm link hover:underline cursor-pointer rounded focus-within:outline-2 focus-within:outline-ink">
              Import an OPML file
              <input type="file" accept=".opml,.xml,text/xml" onChange={importOpml} className="sr-only" />
            </label>
          </div>
          <div>
            <p className="block text-sm font-medium text-gray-700 mb-1">Tags (optional)</p>
            <TagInput
              value={category}
              onChange={setCategory}
              placeholder="Applied to every podcast added"
            />
          </div>

          {error && <p className="text-sm text-red-700">{error}</p>}

          <button
            type="submit"
            disabled={submitting || parseUrls(bulkText).length === 0}
            className="w-full px-4 py-2 bg-ink text-white rounded hover:bg-ink-soft disabled:opacity-50 text-sm font-medium"
          >
            {submitting ? 'Adding...' : `Add ${parseUrls(bulkText).length} Podcast${parseUrls(bulkText).length === 1 ? '' : 's'}`}
          </button>
        </form>
      )}

      {mode === 'single' && !preview && !job && (
        <form onSubmit={handlePreview} className="space-y-4">
          <div>
            <label htmlFor="add-url" className="block text-sm font-medium text-gray-700 mb-1">Link</label>
            <input
              id="add-url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              required
              placeholder="RSS feed, Apple Podcasts or YouTube link"
              className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink"
            />
            <p className="mt-1 text-sm text-gray-600 max-w-prose">
              You pick which episodes to add next. A playlist adds each video as its own source;
              Shorts and livestreams are left out.
            </p>
          </div>
          <div>
            <label htmlFor="add-name" className="block text-sm font-medium text-gray-700 mb-1">Name (optional)</label>
            <input
              id="add-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Auto-detected from feed"
              className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink"
            />
          </div>
          <div>
            <p className="block text-sm font-medium text-gray-700 mb-1">Tags (optional)</p>
            <TagInput
              value={category}
              onChange={setCategory}
              placeholder="e.g. tech, business, ai"
            />
          </div>

          {error && <p className="text-sm text-red-700">{error}</p>}

          <button
            type="submit"
            disabled={submitting}
            className="w-full px-4 py-2 bg-ink text-white rounded hover:bg-ink-soft disabled:opacity-50 text-sm font-medium"
          >
            {submitting ? 'Looking up episodes...' : 'Continue'}
          </button>
        </form>
      )}

      {preview && !job && (
        <form onSubmit={handleConfirm} className="space-y-4">
          <div>
            <p className="text-sm text-gray-700">
              <span className="font-medium">{preview.name || preview.url}</span> has{' '}
              {preview.episodes.length} available episode{preview.episodes.length === 1 ? '' : 's'}.
              Pick which ones to fetch now, or none &mdash; every future fetch will pull the top
              episodes per your settings.
            </p>
            <EpisodePicker
              episodes={preview.episodes}
              selected={selected}
              onChange={setSelected}
              emptyText="No episodes found in the last 12 months."
            />
          </div>

          {error && <p className="text-sm text-red-700">{error}</p>}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="px-4 py-2 border rounded hover:bg-gray-50 text-sm font-medium"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 px-4 py-2 bg-ink text-white rounded hover:bg-ink-soft disabled:opacity-50 text-sm font-medium"
            >
              {submitting
                ? 'Adding…'
                : selected.size === 0
                  ? 'Add without episodes'
                  : `Add with ${selected.size} episode${selected.size === 1 ? '' : 's'}`}
            </button>
          </div>
        </form>
      )}

      {job && (
        <div className="mt-6">
          <JobProgress job={job} />
          {done && !embedded && (
            <button
              onClick={() => navigate('/podcasts')}
              className="mt-4 w-full px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 text-sm font-medium"
            >
              View Podcasts
            </button>
          )}
        </div>
      )}
      {isPolling && !job && (
        <p className="mt-6 text-sm text-gray-500">
          {mode === 'bulk'
            ? 'Adding podcasts...'
            : isPlaylist ? 'Importing playlist...' : 'Fetching episodes...'}
        </p>
      )}
    </div>
  );
}
