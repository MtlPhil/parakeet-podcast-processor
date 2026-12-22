import { useCallback, useEffect, useState } from 'react';
import { Loading, LoadError } from '../components/PageState';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  getPodcast,
  getEpisodes,
  fetchPodcast,
  getAvailableEpisodes,
  updatePodcast,
  deletePodcast,
  processPodcast,
  transcribeEpisode,
  digestEpisode,
  exportPodcastTranscripts,
} from '../api/client';
import SourceBadge from '../components/SourceBadge';
import Menu, { MenuItem } from '../components/Menu';
import { useJobPoller } from '../hooks/useJobPoller';
import StatusBadge from '../components/StatusBadge';
import JobProgress from '../components/JobProgress';
import EpisodePicker from '../components/EpisodePicker';
import { TagChips, TagInput } from '../components/Tags';
import { ArrowLeft, ArrowUpRight } from '../components/Icons';
import { formatDate } from '../dates';

const STEP_LABELS = {
  transcribe: 'transcription',
  digest: 'summaries',
  pipeline: 'transcription and summaries',
};

export default function PodcastDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [podcast, setPodcast] = useState(null);
  const [episodes, setEpisodes] = useState([]);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ title: '', category: '' });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [available, setAvailable] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [loadingAvailable, setLoadingAvailable] = useState(false);
  const { job, isPolling, startPolling } = useJobPoller();

  const load = useCallback(
    () =>
      Promise.all([getPodcast(id), getEpisodes({ podcast_id: id })])
        .then(([p, eps]) => {
          setPodcast(p);
          setEpisodes(eps);
        })
        .catch((e) => setError(e.message)),
    [id]
  );

  useEffect(() => { load(); }, [load]);

  // Reload episodes when a job finishes
  useEffect(() => {
    if (job?.status === 'completed') load();
  }, [job?.status, load]);

  const handleFetch = async () => {
    try {
      const result = await fetchPodcast(id);
      startPolling(result.job_id);
    } catch (e) {
      setError(e.message);
    }
  };

  const openPicker = async () => {
    setLoadingAvailable(true);
    setError(null);
    try {
      setAvailable(await getAvailableEpisodes(id));
      setPicked(new Set());
    } catch (e) {
      setError(e.message);
    } finally {
      setLoadingAvailable(false);
    }
  };

  const fetchPicked = async () => {
    try {
      const result = await fetchPodcast(id, { episode_guids: Array.from(picked) });
      setAvailable(null);
      startPolling(result.job_id);
    } catch (e) {
      setError(e.message);
    }
  };

  const startEdit = () => {
    setForm({
      title: podcast.title || '',
      category: podcast.category || '',
    });
    setError(null);
    setEditing(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await updatePodcast(id, {
        title: form.title.trim(),
        category: form.category.trim(),
      });
      setPodcast(updated);
      setEditing(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const what = episodes.length
      ? `its ${episodes.length} episodes, with their transcripts and summaries`
      : 'it';
    if (!confirm(`Remove "${podcast.title}" from your library? This removes ${what}.`)) return;
    try {
      await deletePodcast(id);
      navigate('/podcasts');
    } catch (err) {
      setError(err.message);
    }
  };

  const eligible = {
    transcribe: episodes.filter((e) => e.status === 'downloaded').length,
    digest: episodes.filter((e) => e.status === 'transcribed').length,
    pipeline: episodes.filter((e) => e.status !== 'processed').length,
    transcripts: episodes.filter((e) => ['transcribed', 'processed'].includes(e.status)).length,
  };
  const latest = episodes.reduce((max, e) => (e.date && (!max || e.date > max) ? e.date : max), null);

  const handleExportTranscripts = async () => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await exportPodcastTranscripts(id);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const runBulk = async (step) => {
    const n = eligible[step];
    if (!n) return;
    if (!window.confirm(
      `Queue ${STEP_LABELS[step]} for ${n} episode${n === 1 ? '' : 's'} of "${podcast.title}"? ` +
      `They run one at a time on the server.`
    )) return;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const { queued } = await processPodcast(id, step);
      setNotice(`Queued ${queued} job${queued === 1 ? '' : 's'}; follow them on the Jobs page.`);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const runEpisode = async (ep, step) => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      if (step === 'transcribe') await transcribeEpisode(ep.id);
      else await digestEpisode(ep.id);
      setNotice(`Queued ${STEP_LABELS[step]} for "${ep.title}".`);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (error && !podcast) return <LoadError message={error} onRetry={load} />;
  if (!podcast) return <Loading />;

  return (
    <div>
      <div className="mb-6">
        <Link to="/podcasts" className="text-sm link hover:underline">
          <ArrowLeft /> All podcasts
        </Link>

        {editing ? (
          <form onSubmit={handleSave} className="mt-3 space-y-3 max-w-lg">
            <div>
              <label htmlFor="podcast-title" className="block text-xs font-medium text-gray-700 mb-1">Title</label>
              <input
                id="podcast-title"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                required
                className="w-full border rounded px-3 py-2 text-sm"
              />
            </div>
            <div>
              <p className="block text-xs font-medium text-gray-700 mb-1">Tags</p>
              <TagInput
                value={form.category}
                onChange={(category) => setForm({ ...form, category })}
              />
            </div>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save'}
              </button>
              <button
                type="button"
                onClick={() => { setEditing(false); setError(null); }}
                className="px-4 py-2 border text-sm rounded hover:bg-gray-50"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <>
            <h1 className="font-display text-3xl sm:text-4xl font-bold leading-tight text-balance mt-2">{podcast.title}</h1>
            {episodes.length > 0 && (
              <p className="text-sm text-gray-600">
                {episodes.length} episode{episodes.length === 1 ? '' : 's'}
                {latest && ` · latest ${formatDate(latest)}`}
              </p>
            )}
            <div className="flex flex-wrap gap-2 mt-2">
              <SourceBadge type={podcast.source_type} />
              <TagChips
                value={podcast.category}
                className="inline-block text-xs bg-gray-100 text-gray-700 px-2 py-0.5 rounded"
              />
            </div>
          </>
        )}
      </div>

      {!editing && (
        <>
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <button
              onClick={handleFetch}
              disabled={isPolling}
              className="px-4 py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft disabled:opacity-50"
            >
              {isPolling ? 'Fetching…' : 'Fetch new episodes'}
            </button>
            <button
              onClick={openPicker}
              disabled={isPolling || loadingAvailable || available != null}
              className="px-4 py-2 border bg-white text-sm rounded hover:bg-gray-50 disabled:opacity-50"
            >
              {loadingAvailable ? 'Loading episodes…' : 'Add past episodes'}
            </button>
            <Menu>
              {(close) => (
                <>
                  <MenuItem onClick={() => { close(); startEdit(); }}>Edit title and tags</MenuItem>
                  <MenuItem
                    onClick={() => { close(); handleExportTranscripts(); }}
                    disabled={busy || eligible.transcripts === 0}
                  >
                    Export {eligible.transcripts} transcript{eligible.transcripts === 1 ? '' : 's'} (.zip)
                  </MenuItem>
                  <a
                    href={podcast.rss_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={close}
                    className="block px-4 py-2.5 hover:bg-gray-50"
                  >
                    Open the source <ArrowUpRight />
                  </a>
                  <MenuItem danger onClick={() => { close(); handleDelete(); }}>Remove from library</MenuItem>
                </>
              )}
            </Menu>
          </div>
          {eligible.pipeline > 0 && (
            <div className="flex flex-wrap items-center gap-3 mb-6 text-sm border-2 border-ink rounded p-3">
              <span className="text-ink">
                {eligible.pipeline} episode{eligible.pipeline === 1 ? '' : 's'} not summarized yet.
              </span>
              <button
                onClick={() => runBulk('pipeline')}
                disabled={busy}
                className="px-3 py-2.5 sm:py-1.5 bg-white border border-gray-400 text-ink rounded hover:bg-gray-100 disabled:opacity-50"
              >
                Transcribe and summarize all
              </button>
              {eligible.transcribe > 0 && eligible.digest > 0 && (
                <>
                  <button
                    onClick={() => runBulk('transcribe')}
                    disabled={busy}
                    className="px-3 py-2.5 sm:py-1.5 bg-white border border-gray-400 text-ink rounded hover:bg-gray-100 disabled:opacity-50"
                  >
                    Transcribe {eligible.transcribe} only
                  </button>
                  <button
                    onClick={() => runBulk('digest')}
                    disabled={busy}
                    className="px-3 py-2.5 sm:py-1.5 bg-white border border-gray-400 text-ink rounded hover:bg-gray-100 disabled:opacity-50"
                  >
                    Summarize {eligible.digest} transcribed
                  </button>
                </>
              )}
            </div>
          )}
        </>
      )}

      <div aria-live="polite">
        {notice && <p className="text-sm text-green-700 mb-4">{notice}</p>}
        {error && !editing && <p className="text-sm text-red-700 mb-4">{error}</p>}
      </div>

      {available && (
        <div className="mb-6 max-w-2xl border rounded p-4 bg-gray-50">
          <h2 className="font-display text-2xl font-bold leading-tight">Add past episodes</h2>
          <p className="text-sm text-gray-600">
            Pick episodes to download. They are transcribed and summarized by the next
            daily run, or right away with &ldquo;Transcribe and summarize all&rdquo;.
          </p>
          <EpisodePicker
            episodes={available.episodes}
            selected={picked}
            onChange={setPicked}
            emptyText="This source lists no episodes."
          />
          <div className="flex gap-2 mt-3">
            <button
              onClick={() => setAvailable(null)}
              className="px-4 py-2 border bg-white text-sm rounded hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              onClick={fetchPicked}
              disabled={picked.size === 0}
              className="px-4 py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft disabled:opacity-50"
            >
              Add {picked.size} episode{picked.size === 1 ? '' : 's'}
            </button>
          </div>
        </div>
      )}

      {job && <div className="mb-6"><JobProgress job={job} /></div>}

      <h2 className="font-display text-2xl font-bold leading-tight mb-3">
        Episodes ({episodes.length})
      </h2>

      {episodes.length === 0 ? (
        <p className="text-gray-600 text-sm">No episodes yet. Fetch new episodes to get the latest ones.</p>
      ) : (
        <ul className="border-t-2 border-ink divide-y max-w-4xl">
          {episodes.map((ep) => (
            <li key={ep.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-x-4 gap-y-1">
              <Link
                to={`/episodes/${ep.id}`}
                className="flex-1 min-w-0 text-[15px] title-link font-medium line-clamp-2"
              >
                {ep.title}
              </Link>
              <div className="flex items-center gap-3 shrink-0 text-sm">
                <span className="text-gray-600 tabular-nums">
                  {ep.date ? formatDate(ep.date) : '—'}
                </span>
                {ep.status !== 'processed' && <StatusBadge status={ep.status} />}
                {ep.status === 'downloaded' && (
                  <button
                    onClick={() => runEpisode(ep, 'transcribe')}
                    disabled={busy}
                    className="px-2 py-2.5 sm:py-1 -my-1 text-ink rounded hover:bg-gray-100 disabled:opacity-50"
                  >
                    Transcribe
                  </button>
                )}
                {ep.status === 'transcribed' && (
                  <button
                    onClick={() => runEpisode(ep, 'digest')}
                    disabled={busy}
                    className="px-2 py-2.5 sm:py-1 -my-1 text-ink rounded hover:bg-gray-100 disabled:opacity-50"
                  >
                    Summarize
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
