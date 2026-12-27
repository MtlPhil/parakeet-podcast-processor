import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  getStats,
  getJobs,
  getSummaries,
  processLibrary,
  generateExport,
  getDailyRun,
} from '../api/client';
import DailyRunCard from '../components/DailyRunCard';
import { Loading, LoadError } from '../components/PageState';
import { languageOf, useMe } from '../hooks/useMe';
import { useLanguagePick } from '../hooks/useLanguagePick';
import { excerpt } from '../plainText';

const RECENT_DIGESTS = 6;

// Today's date here, as YYYY-MM-DD. toISOString() would give the UTC date,
// which is already tomorrow in the evening west of Greenwich.
const today = () => {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// One sentence for the library's state, instead of a wall of counters.
function statusSentence(stats) {
  const parts = [`${plural(stats.total_episodes, 'episode')} from ${plural(stats.total_podcasts, 'podcast')}`];
  const waiting = stats.episodes_downloaded + stats.episodes_transcribed;
  parts.push(waiting ? `${waiting} waiting to be summarized` : 'all summarized');
  if (stats.running_jobs || stats.queued_jobs) {
    parts.push(`${stats.running_jobs} running, ${stats.queued_jobs} queued`);
  }
  return parts.join(' · ');
}

function DigestCard({ summary, language }) {
  const fr = language === 'fr' && summary.full_summary_fr;
  const text = excerpt(fr ? summary.full_summary_fr : summary.full_summary);
  const topics = (fr && summary.key_topics_fr?.length ? summary.key_topics_fr : summary.key_topics) || [];
  return (
    <li>
      <Link
        to={`/episodes/${summary.episode_id}?tab=summary`}
        className="block h-full bg-white rounded-lg border p-4 hover:border-gray-400 transition-colors"
      >
        <p className="text-xs font-medium text-gray-600 truncate">{summary.podcast_title}</p>
        <h3 className="mt-1 font-semibold text-gray-900 leading-snug line-clamp-2">
          {summary.episode_title}
        </h3>
        {text && <p className="mt-2 text-sm text-gray-700 leading-relaxed line-clamp-3">{text}</p>}
        {topics.length > 0 && (
          <p className="mt-3 text-xs text-gray-600 truncate">{topics.slice(0, 3).join(' · ')}</p>
        )}
      </Link>
    </li>
  );
}

export default function Dashboard() {
  const { me } = useMe();
  const [picked] = useLanguagePick();
  const [stats, setStats] = useState(null);
  const [summaries, setSummaries] = useState([]);
  const [failedJobs, setFailedJobs] = useState(0);
  const [dailyRun, setDailyRun] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [exportDate, setExportDate] = useState(today());

  const loadData = useCallback(async () => {
    try {
      const [s, run, recent, jobs] = await Promise.all([
        getStats(),
        getDailyRun(),
        getSummaries(RECENT_DIGESTS),
        getJobs(),
      ]);
      setStats(s);
      setDailyRun(run);
      setSummaries(recent.slice(0, RECENT_DIGESTS));
      setFailedJobs(jobs.filter((j) => j.status === 'failed').length);
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    loadData();
    const timer = setInterval(loadData, 15000);
    return () => clearInterval(timer);
  }, [loadData]);

  const runBatch = async (step, count, label) => {
    if (!window.confirm(
      `Queue ${label} for ${plural(count, 'episode')}? They run one at a time on the server.`
    )) return;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const { queued } = await processLibrary(step);
      setNotice(`Queued ${queued} ${label} job${queued === 1 ? '' : 's'}.`);
      loadData();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const runExport = async (e) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await generateExport(exportDate);
      setNotice(`Export queued for ${exportDate}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (error && !stats) return <LoadError message={error} onRetry={loadData} />;
  if (!stats) return <Loading />;

  const pending = stats.episodes_downloaded > 0 || stats.episodes_transcribed > 0;

  return (
    <div className="max-w-5xl">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
          <p className="text-sm text-gray-600 mt-1">{statusSentence(stats)}</p>
        </div>
        <Link
          to="/add"
          className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700"
        >
          Add Podcast
        </Link>
      </div>

      <div aria-live="polite">
        {notice && <p className="text-sm text-green-700 mb-4">{notice}</p>}
        {error && <p className="text-sm text-red-700 mb-4">{error}</p>}
      </div>

      {(pending || failedJobs > 0) && (
        <section aria-labelledby="needs-attention" className="border border-amber-200 bg-amber-50 rounded-lg p-4 mb-6">
          <h2 id="needs-attention" className="text-sm font-semibold text-amber-900">Needs attention</h2>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
            {stats.episodes_downloaded > 0 && (
              <button
                disabled={busy}
                onClick={() => runBatch('transcribe', stats.episodes_downloaded, 'transcription')}
                className="px-3 py-1.5 bg-white border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100 disabled:opacity-50"
              >
                Transcribe {plural(stats.episodes_downloaded, 'downloaded episode')}
              </button>
            )}
            {stats.episodes_transcribed > 0 && (
              <button
                disabled={busy}
                onClick={() => runBatch('digest', stats.episodes_transcribed, 'summary')}
                className="px-3 py-1.5 bg-white border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100 disabled:opacity-50"
              >
                Summarize {plural(stats.episodes_transcribed, 'transcribed episode')}
              </button>
            )}
            {failedJobs > 0 && (
              <Link to="/jobs" className="text-amber-900 underline underline-offset-2">
                {plural(failedJobs, 'failed job')}
              </Link>
            )}
          </div>
        </section>
      )}

      <section aria-labelledby="new-to-read" className="mb-8">
        <div className="flex items-baseline justify-between gap-3 mb-3">
          <h2 id="new-to-read" className="text-lg font-semibold text-gray-900">New to read</h2>
          <Link to="/podcasts" className="text-sm text-blue-700 hover:underline">All podcasts</Link>
        </div>
        {summaries.length === 0 ? (
          <p className="text-sm text-gray-600">
            Nothing summarized yet. Episodes appear here once the daily run, or a pipeline you
            start from a podcast, has summarized them.
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {summaries.map((s) => (
              <DigestCard
                key={s.id}
                summary={s}
                language={languageOf(me, picked, s.episode_language)}
              />
            ))}
          </ul>
        )}
      </section>

      <DailyRunCard run={dailyRun} />

      <div className="flex flex-wrap items-start justify-between gap-4 text-sm">
        <Link to="/jobs" className="text-blue-700 hover:underline">
          All jobs{stats.active_jobs ? ` (${stats.active_jobs} active)` : ''}
        </Link>
        <details className="group">
          <summary className="cursor-pointer text-gray-700 hover:text-gray-900">Export a day's digest</summary>
          <form onSubmit={runExport} className="mt-2 flex flex-wrap items-center gap-2">
            <label htmlFor="export-date" className="text-gray-700">Day</label>
            <input
              id="export-date"
              type="date"
              value={exportDate}
              onChange={(e) => setExportDate(e.target.value)}
              className="border rounded-lg px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-3 py-1.5 border bg-white rounded-lg hover:bg-gray-50 disabled:opacity-50"
            >
              Export
            </button>
          </form>
        </details>
      </div>
    </div>
  );
}
