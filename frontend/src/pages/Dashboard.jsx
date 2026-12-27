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
import LanguageToggle from '../components/LanguageToggle';
import MarkdownText from '../components/MarkdownText';

const RECENT_DIGESTS = 12;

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

// "2026-12-20" as "Sunday, December 20", read as a local date.
const longDate = (iso) => {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en', { weekday: 'long', month: 'long', day: 'numeric' });
};

// The newest digest day's summaries are the edition; older ones are listed after it.
function edition(summaries) {
  const newest = summaries[0]?.digest_date ? String(summaries[0].digest_date).slice(0, 10) : null;
  const sameDay = (s) => newest && String(s.digest_date || '').slice(0, 10) === newest;
  const chapters = summaries.filter(sameDay);
  return { date: newest, chapters, earlier: summaries.filter((s) => !sameDay(s)) };
}

function Chapter({ number, summary, language }) {
  const fr = language === 'fr' && summary.full_summary_fr;
  const text = fr ? summary.full_summary_fr : summary.full_summary;
  return (
    <article
      id={`chapter-${number}`}
      aria-labelledby={`chapter-${number}-title`}
      className="scroll-mt-24 grid sm:grid-cols-[4.5rem_minmax(0,1fr)] gap-x-4 py-8 border-t-2 border-ink"
    >
      <p aria-hidden="true" className="font-display font-extrabold text-6xl leading-[0.8] text-ink">
        {number}
      </p>
      <div className="min-w-0">
        <h2 id={`chapter-${number}-title`} className="mt-3 sm:mt-0 font-display text-[1.75rem] sm:text-3xl font-bold leading-tight text-balance">
          <Link to={`/episodes/${summary.episode_id}?tab=summary`} className="hover:underline decoration-cover-deep decoration-2 underline-offset-4">
            {summary.episode_title}
          </Link>
        </h2>
        <p className="mt-1 text-[15px] text-gray-600">{summary.podcast_title}</p>
        {text ? (
          <MarkdownText
            text={text}
            highlightTakeaways
            className="mt-5 max-w-[65ch] space-y-3 font-read text-[17px] leading-[1.7] text-ink"
            headingClassName="font-display text-xl font-bold leading-tight pt-3"
          />
        ) : (
          <p className="mt-4 text-gray-600">This episode has no summary text.</p>
        )}
        <p className="mt-5 flex flex-wrap gap-x-5 gap-y-1 text-[15px]">
          <Link to={`/episodes/${summary.episode_id}?tab=summary`} className="link">Episode page</Link>
          <Link to={`/episodes/${summary.episode_id}?tab=transcript`} className="link">Transcript</Link>
        </p>
      </div>
    </article>
  );
}

export default function Dashboard() {
  const { me } = useMe();
  const [picked, pick] = useLanguagePick();
  const [stats, setStats] = useState(null);
  const [summaries, setSummaries] = useState([]);
  const [failedJobs, setFailedJobs] = useState(0);
  const [dailyRun, setDailyRun] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [exportDate, setExportDate] = useState(today());
  // The chapter being read, for the running head; 0 above the first one.
  const [reading, setReading] = useState(0);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      // The last chapter whose top has passed under the running head.
      const passed = [...document.querySelectorAll('article[id^="chapter-"]')].filter(
        (a) => a.getBoundingClientRect().top < 140
      );
      setReading(passed.length ? Number(passed[passed.length - 1].id.split('-')[1]) : 0);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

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
  const { date, chapters, earlier } = edition(summaries);
  const shown = languageOf(me, picked, chapters[0]?.episode_language);

  return (
    <div className="max-w-4xl">
      <header className="mb-8">
        <h1 className="font-display text-5xl sm:text-6xl font-extrabold uppercase leading-[0.9] tracking-tight">
          {date === today() ? 'Today’s notes' : date ? 'Notes' : 'Parakeet'}
        </h1>
        {date && (
          <p className="mt-3 text-lg">
            <span className="font-semibold">{longDate(date)}</span>
            <span className="text-gray-600"> · {plural(chapters.length, 'chapter')}</span>
          </p>
        )}
        <p className="mt-1 text-[15px] text-gray-600">{statusSentence(stats)}</p>
      </header>

      <div aria-live="polite">
        {notice && <p role="status" className="text-sm text-green-800 mb-4">{notice}</p>}
        {error && <p role="alert" className="text-sm text-red-700 mb-4">{error}</p>}
      </div>

      {pending && (
        <section aria-labelledby="waiting" className="border-2 border-ink rounded p-4 mb-8">
          <h2 id="waiting" className="font-semibold">Waiting to be summarized</h2>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-[15px]">
            {stats.episodes_downloaded > 0 && (
              <button
                disabled={busy}
                onClick={() => runBatch('transcribe', stats.episodes_downloaded, 'transcription')}
                className="px-3 py-1.5 bg-ink text-white rounded hover:bg-ink-soft disabled:opacity-50"
              >
                Transcribe {plural(stats.episodes_downloaded, 'downloaded episode')}
              </button>
            )}
            {stats.episodes_transcribed > 0 && (
              <button
                disabled={busy}
                onClick={() => runBatch('digest', stats.episodes_transcribed, 'summary')}
                className="px-3 py-1.5 bg-ink text-white rounded hover:bg-ink-soft disabled:opacity-50"
              >
                Summarize {plural(stats.episodes_transcribed, 'transcribed episode')}
              </button>
            )}
          </div>
        </section>
      )}

      {chapters.length === 0 ? (
        <section className="border-t-2 border-ink py-8">
          <h2 className="font-display text-2xl font-bold">Nothing to read yet</h2>
          <p className="mt-2 max-w-[60ch] text-gray-700">
            Summaries appear here once the daily run, or a pipeline you start from a podcast, has
            summarized an episode. <Link to="/add" className="link">Add a podcast</Link> to begin.
          </p>
        </section>
      ) : (
        <>
          <nav aria-labelledby="contents" className="mb-10">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <h2 id="contents" className="scroll-mt-28 font-display text-xl font-bold uppercase tracking-tight">Contents</h2>
              <LanguageToggle value={shown} onChange={pick} />
            </div>
            <ol className="border-t">
              {chapters.map((s, i) => (
                <li key={s.id} className="border-b">
                  <a href={`#chapter-${i + 1}`} className="group grid grid-cols-[2rem_minmax(0,1fr)] gap-x-2 py-2.5">
                    <span className="font-display text-xl font-bold leading-6">{i + 1}</span>
                    <span>
                      <span className="block font-medium leading-6 group-hover:underline decoration-cover-deep decoration-2 underline-offset-4">
                        {s.episode_title}
                      </span>
                      <span className="block text-sm text-gray-600">{s.podcast_title}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          {reading > 0 && chapters[reading - 1] && (
            <div className="sticky top-[66px] lg:top-0 z-10 -mx-4 sm:-mx-8 px-4 sm:px-8 py-2 bg-paper border-b-2 border-ink flex items-baseline gap-3 text-[15px]">
              <span className="font-display text-lg font-bold shrink-0">
                {reading} / {chapters.length}
              </span>
              <span className="min-w-0 truncate">{chapters[reading - 1].episode_title}</span>
              <a href="#contents" className="link ml-auto shrink-0">Contents</a>
            </div>
          )}
          {chapters.map((s, i) => (
            <Chapter
              key={s.id}
              number={i + 1}
              summary={s}
              language={picked || languageOf(me, null, s.episode_language)}
            />
          ))}
        </>
      )}

      {earlier.length > 0 && (
        <section aria-labelledby="earlier" className="border-t-2 border-ink pt-6 mb-10">
          <h2 id="earlier" className="font-display text-xl font-bold uppercase tracking-tight mb-2">Earlier</h2>
          <ul className="divide-y">
            {earlier.map((s) => (
              <li key={s.id} className="py-2.5">
                <Link to={`/episodes/${s.episode_id}?tab=summary`} className="font-medium hover:underline decoration-cover-deep decoration-2 underline-offset-4">
                  {s.episode_title}
                </Link>
                <span className="block text-sm text-gray-600">
                  {s.podcast_title} · {longDate(s.digest_date)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <DailyRunCard run={dailyRun} showEpisodes={false} />

      <div className="flex flex-wrap items-start justify-between gap-4 text-[15px]">
        <p className="flex flex-wrap gap-x-5 gap-y-1">
          <Link to="/jobs" className="link">
            All jobs{stats.active_jobs ? ` (${stats.active_jobs} active)` : ''}
          </Link>
          {failedJobs > 0 && (
            <Link to="/jobs?status=failed" className="link">
              {plural(failedJobs, 'failed job')} in the log
            </Link>
          )}
        </p>
        <details className="group">
          <summary className="cursor-pointer text-gray-700 hover:text-ink">Export a day's digest</summary>
          <form onSubmit={runExport} className="mt-2 flex flex-wrap items-center gap-2">
            <label htmlFor="export-date" className="text-gray-700">Day</label>
            <input
              id="export-date"
              type="date"
              value={exportDate}
              onChange={(e) => setExportDate(e.target.value)}
              className="border border-gray-300 rounded px-3 py-1.5"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-3 py-1.5 border border-ink rounded hover:bg-gray-100 disabled:opacity-50"
            >
              Export
            </button>
          </form>
        </details>
      </div>
    </div>
  );
}
