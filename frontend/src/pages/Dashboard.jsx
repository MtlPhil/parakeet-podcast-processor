import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getStats, getSummaries, processLibrary, generateExport, getDailyRun } from '../api/client';
import DailyRunCard from '../components/DailyRunCard';
import EpisodeRating from '../components/EpisodeRating';
import Recommendations from '../components/Recommendations';
import { Loading, LoadError } from '../components/PageState';
import { languageOf, useMe } from '../hooks/useMe';
import { useLanguagePick } from '../hooks/useLanguagePick';
import LanguageToggle from '../components/LanguageToggle';
import MarkdownText from '../components/MarkdownText';
import { Check } from '../components/Icons';
import { formatDate, formatLongDate } from '../dates';
import { editionDays, firstState, loadRead, saveRead, splitEdition } from '../readState';

// Unread summaries shown at most (the API's own limit); older ones wait
// until these are read.
const EDITION_LIMIT = 100;
const RECENT_LIMIT = 24;
// How often the page looks again while jobs run, and the line under the
// running head where a chapter counts as being read.
const POLL_MS = 15000;
const HEAD_LINE = 140;

// Today's date here, as YYYY-MM-DD. toISOString() would give the UTC date,
// which is already tomorrow in the evening west of Greenwich.
const today = () => {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const dayOf = (s) => String(s?.digest_date || '').slice(0, 10);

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

const nextRun = (me) => {
  const time = me?.settings?.daily_run_time;
  return time ? `The next daily run is at ${time}.` : 'The daily run is off.';
};

function ReadMark() {
  return (
    <span className="ml-2 text-ink whitespace-nowrap">
      <Check /> Read
    </span>
  );
}

function Chapter({ number, total, summary, language, read, onRated, onDisliked }) {
  const fr = language === 'fr' && summary.full_summary_fr;
  const text = fr ? summary.full_summary_fr : summary.full_summary;
  const episode = `/episodes/${summary.episode_id}`;
  return (
    <article
      id={`chapter-${number}`}
      data-summary={summary.id}
      aria-labelledby={`chapter-${number}-title`}
      className="scroll-mt-32 lg:scroll-mt-11 sm:grid sm:grid-cols-[4.5rem_minmax(0,1fr)] gap-x-4 py-8 border-t-2 border-ink"
    >
      <p aria-hidden="true" className="hidden sm:block font-display font-extrabold text-6xl leading-[0.8] text-ink">
        {number}
      </p>
      <div className="min-w-0">
        <h2 id={`chapter-${number}-title`} className="font-display text-[1.75rem] sm:text-3xl font-bold leading-tight text-balance">
          <span className="sr-only">Chapter {number} of {total}: </span>
          <span aria-hidden="true" className="sm:hidden font-extrabold mr-2">{number}</span>
          <Link to={`${episode}?tab=summary`} className="title-link">
            {summary.episode_title}
          </Link>
        </h2>
        <p className="mt-1 text-[15px] text-gray-600">
          {summary.podcast_title}
          {read && <ReadMark />}
        </p>
        {text ? (
          <MarkdownText
            text={text}
            highlightTakeaways
            headingLevel={3}
            className="mt-5 max-w-[65ch] space-y-3 font-read text-[17px] leading-[1.7] text-ink"
            headingClassName="font-display text-xl font-bold leading-tight pt-3"
          />
        ) : (
          <p className="mt-4 text-gray-600">This episode has no summary text.</p>
        )}
        <p className="mt-5 flex flex-wrap gap-x-5 gap-y-1 text-[15px]">
          <Link to={`${episode}?tab=summary#quotes`} className="link py-2 sm:py-0">Quotes and topics</Link>
          <Link to={`${episode}?tab=transcript`} className="link py-2 sm:py-0">Transcript</Link>
        </p>
        <EpisodeRating
          episode={{ id: summary.episode_id, title: summary.episode_title, liked: summary.liked }}
          onRated={onRated}
          onDisliked={onDisliked}
          className="mt-4"
        />
      </div>
    </article>
  );
}

const articles = () => [...document.querySelectorAll('article[id^="chapter-"]')];

export default function Dashboard() {
  const { me } = useMe();
  const username = me?.username;
  const [picked, pick] = useLanguagePick();
  const [stats, setStats] = useState(null);
  const [fresh, setFresh] = useState([]);
  const [recent, setRecent] = useState([]);
  const [dailyRun, setDailyRun] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [exportDate, setExportDate] = useState(today());
  // The chapter being read, for the running head; 0 when none is.
  const [reading, setReading] = useState(0);
  // Summaries read, live. The edition is cut from those read before this
  // visit, so a chapter read now stays in place, ticked.
  const [readIds, setReadIds] = useState([]);
  const [readBefore, setReadBefore] = useState(null);
  // Counts likes given here, so what they lead to is looked at again.
  const [ratings, setRatings] = useState(0);
  const readState = useRef(null);
  const summaryCount = useRef(null);

  const markRead = useCallback(
    (ids) => {
      const state = readState.current;
      if (!state) return;
      const added = ids.filter((id) => !state.ids.includes(id));
      if (!added.length) return;
      state.ids = [...state.ids, ...added];
      saveRead(username, state);
      setReadIds(state.ids);
    },
    [username]
  );

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const list = articles();
      // The chapter being read: its top has passed under the running head
      // and its end hasn't.
      const current = list.filter((a) => a.getBoundingClientRect().top < HEAD_LINE).pop();
      const inside = current && current.getBoundingClientRect().bottom > HEAD_LINE;
      setReading(inside ? Number(current.id.split('-')[1]) : 0);
      // A chapter whose end has scrolled up past the running head was read.
      const done = list
        .filter((a) => a.getBoundingClientRect().bottom < HEAD_LINE)
        .map((a) => Number(a.dataset.summary));
      if (done.length) markRead(done);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [markRead]);

  // j and k move to the next and the previous chapter.
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.key !== 'j' && e.key !== 'k')) return;
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      const list = articles();
      const top = (a) => a.getBoundingClientRect().top;
      // Next: the first chapter still below the running head. Previous: the
      // start of the chapter being read, or the one before when already there.
      const target = e.key === 'j' ? list.find((a) => top(a) > HEAD_LINE) : list.filter((a) => top(a) < 0).pop();
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const loadData = useCallback(async () => {
    try {
      const [s, run] = await Promise.all([getStats(), getDailyRun()]);
      setStats(s);
      setDailyRun(run);
      // Summaries change only when one is added or removed.
      if (summaryCount.current !== s.total_summaries) {
        const newest = await getSummaries({ limit: RECENT_LIMIT });
        if (!readState.current) {
          const state = loadRead(username) || firstState(dayOf(newest[0]) || today());
          saveRead(username, state);
          readState.current = state;
          setReadIds(state.ids);
          setReadBefore(state.ids);
        }
        const unread = await getSummaries({ since: readState.current.since, limit: EDITION_LIMIT });
        setRecent(newest);
        setFresh(unread);
        summaryCount.current = s.total_summaries;
      }
      setError(null);
      return s;
    } catch (e) {
      setError(e.message);
      return null;
    }
  }, [username]);

  // Look again every 15 s only while jobs run and the page is in view, and
  // whenever it comes back into view.
  useEffect(() => {
    let timer = 0;
    let stopped = false;
    const tick = async () => {
      const s = await loadData();
      if (stopped) return;
      const active = s && (s.running_jobs || s.queued_jobs);
      if (active && document.visibilityState === 'visible') timer = window.setTimeout(tick, POLL_MS);
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      window.clearTimeout(timer);
      tick();
    };
    tick();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadData]);

  const reload = () => {
    summaryCount.current = null;
    return loadData();
  };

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
      setNotice(`Export queued for ${formatDate(exportDate)}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (error && !stats) return <LoadError message={error} onRetry={reload} />;
  if (!stats || readBefore === null) return <Loading />;

  const pending = stats.episodes_downloaded > 0 || stats.episodes_transcribed > 0;
  const empty = fresh.length + recent.length === 0;
  const { chapters, earlier } = splitEdition(fresh, recent, readBefore);
  const read = new Set(readIds);
  const allRead = chapters.length > 0 && chapters.every((s) => read.has(s.id));
  const { first, last } = editionDays(chapters);
  const manyDays = first !== last;
  const mixed = new Set(chapters.map((s) => (s.episode_language === 'fr' ? 'fr' : 'en'))).size > 1;
  const toggleValue =
    picked ||
    (mixed && me?.settings?.language === 'original'
      ? 'original'
      : languageOf(me, null, chapters[0]?.episode_language));
  let title = 'Parakeet';
  if (chapters.length) title = !manyDays && last === today() ? 'Today’s notes' : 'Your notes';
  else if (!empty) title = 'Caught up';

  return (
    <div className="max-w-4xl">
      <header className="mb-8">
        <h1 className="font-display text-5xl sm:text-6xl font-extrabold uppercase leading-[0.9] tracking-tight">
          {title}
        </h1>
        {chapters.length > 0 && (
          <p className="mt-3 text-lg">
            <span className="font-semibold">
              {manyDays ? `${formatLongDate(first)} to ${formatLongDate(last)}` : formatLongDate(last)}
            </span>
            <span className="text-gray-600"> · {plural(chapters.length, 'unread chapter')}</span>
          </p>
        )}
        {chapters.length === 0 && !empty && (
          <p className="mt-3 text-lg">You’ve read every summary. {nextRun(me)}</p>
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
                className="px-3 py-2.5 sm:py-1.5 bg-ink text-white rounded hover:bg-ink-soft disabled:opacity-50"
              >
                Transcribe {plural(stats.episodes_downloaded, 'downloaded episode')}
              </button>
            )}
            {stats.episodes_transcribed > 0 && (
              <button
                disabled={busy}
                onClick={() => runBatch('digest', stats.episodes_transcribed, 'summary')}
                className="px-3 py-2.5 sm:py-1.5 bg-ink text-white rounded hover:bg-ink-soft disabled:opacity-50"
              >
                Summarize {plural(stats.episodes_transcribed, 'transcribed episode')}
              </button>
            )}
          </div>
        </section>
      )}

      {empty && (
        <section className="border-t-2 border-ink py-8">
          <h2 className="font-display text-2xl font-bold">Nothing to read yet</h2>
          <p className="mt-2 max-w-[60ch] text-gray-700">
            Summaries appear here once the daily run, or a pipeline you start from a podcast, has
            summarized an episode. <Link to="/add" className="link">Add a podcast</Link> to begin.
          </p>
        </section>
      )}

      {chapters.length > 0 && (
        <>
          <nav aria-labelledby="contents" className="mb-10">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <h2 id="contents" className="scroll-mt-32 lg:scroll-mt-8 font-display text-xl font-bold uppercase tracking-tight">
                Contents
              </h2>
              <LanguageToggle value={toggleValue} onChange={pick} original={mixed} />
            </div>
            <ol className="border-t">
              {chapters.map((s, i) => (
                <li key={s.id} className="border-b">
                  <a href={`#chapter-${i + 1}`} className="group grid grid-cols-[2rem_minmax(0,1fr)] gap-x-2 py-2.5">
                    <span className="font-display text-xl font-bold leading-6">{i + 1}</span>
                    <span>
                      <span
                        className={`block font-medium leading-6 group-hover:underline decoration-cover-deep decoration-2 underline-offset-4 ${
                          read.has(s.id) ? 'text-gray-600' : ''
                        }`}
                      >
                        {s.episode_title}
                      </span>
                      <span className="block text-sm text-gray-600">
                        {s.podcast_title}
                        {manyDays && ` · ${formatDate(dayOf(s))}`}
                        {read.has(s.id) && <ReadMark />}
                      </span>
                    </span>
                  </a>
                </li>
              ))}
            </ol>
            <p className="mt-2 text-sm text-gray-600">
              A chapter is marked read once you scroll past its end.
              <span className="hidden lg:inline"> Press j and k to move between chapters.</span>
            </p>
          </nav>

          {reading > 0 && chapters[reading - 1] && (
            <div className="sticky top-[var(--bar,66px)] lg:top-0 z-10 -mx-4 sm:-mx-8 px-4 sm:px-8 bg-paper transition-[top] duration-200 ease-out motion-reduce:transition-none">
              <div className="py-2 border-b-2 border-ink flex items-baseline gap-3 text-[15px]">
                <span className="font-display text-lg font-bold shrink-0">
                  {reading} / {chapters.length}
                </span>
                <span className="min-w-0 truncate">{chapters[reading - 1].episode_title}</span>
                <a href="#contents" className="link ml-auto shrink-0">Contents</a>
              </div>
            </div>
          )}
          {chapters.map((s, i) => (
            <Chapter
              key={s.id}
              number={i + 1}
              total={chapters.length}
              summary={s}
              read={read.has(s.id)}
              language={languageOf(me, picked, s.episode_language)}
              onRated={() => setRatings((n) => n + 1)}
              onDisliked={reload}
            />
          ))}

          <section aria-live="polite" className="border-t-2 border-ink py-8 mb-10">
            {allRead ? (
              <>
                <h2 className="font-display text-3xl font-bold leading-tight">You’re caught up</h2>
                <p className="mt-2 text-gray-700">That was every unread chapter. {nextRun(me)}</p>
              </>
            ) : (
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
                <p className="text-gray-700">End of the unread chapters.</p>
                <button
                  type="button"
                  onClick={() => markRead(chapters.map((s) => s.id))}
                  className="px-3 py-2.5 sm:py-1.5 border border-ink rounded hover:bg-gray-100 text-[15px]"
                >
                  Mark all as read
                </button>
              </div>
            )}
          </section>
        </>
      )}

      <Recommendations ratings={ratings} />

      {earlier.length > 0 && (
        <section aria-labelledby="earlier" className="border-t-2 border-ink pt-6 mb-10">
          <h2 id="earlier" className="font-display text-xl font-bold uppercase tracking-tight mb-2">Earlier</h2>
          <ul className="divide-y">
            {earlier.map((s) => (
              <li key={s.id} className="py-2.5">
                <Link to={`/episodes/${s.episode_id}?tab=summary`} className="font-medium title-link">
                  {s.episode_title}
                </Link>
                <span className="block text-sm text-gray-600">
                  {s.podcast_title} · {formatDate(dayOf(s))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <DailyRunCard run={dailyRun} showEpisodes={false} />

      <div className="flex flex-wrap items-start justify-between gap-4 text-[15px]">
        <p className="flex flex-wrap gap-x-5 gap-y-1">
          {stats.needs_attention > 0 && (
            <Link to="/jobs?status=attention" className="link py-2 sm:py-0">
              {stats.needs_attention === 1 ? '1 thing needs' : `${stats.needs_attention} things need`} your attention
            </Link>
          )}
          <Link to="/jobs" className="link py-2 sm:py-0">
            All jobs{stats.active_jobs ? ` (${stats.active_jobs} active)` : ''}
          </Link>
        </p>
        <details className="group">
          <summary className="cursor-pointer py-2 sm:py-0 text-gray-700 hover:text-ink">Export a day’s digest</summary>
          <form onSubmit={runExport} className="mt-2 flex flex-wrap items-center gap-2">
            <label htmlFor="export-date" className="text-gray-700">Day</label>
            <input
              id="export-date"
              type="date"
              value={exportDate}
              onChange={(e) => setExportDate(e.target.value)}
              className="border border-gray-300 rounded px-3 py-2 sm:py-1.5"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-3 py-2.5 sm:py-1.5 border border-ink rounded hover:bg-gray-100 disabled:opacity-50"
            >
              Export
            </button>
          </form>
        </details>
      </div>
    </div>
  );
}
