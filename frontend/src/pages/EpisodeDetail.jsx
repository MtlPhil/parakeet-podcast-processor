import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  getEpisode,
  getTranscript,
  getSummary,
  transcribeEpisode,
  digestEpisode,
  runPipeline,
  generateSynopsis,
  createLinkedInPost,
  downloadTranscript,
  deleteEpisode,
  translateEpisode,
} from '../api/client';
import { languageOf, useMe } from '../hooks/useMe';
import { useLanguagePick } from '../hooks/useLanguagePick';
import LanguageToggle from '../components/LanguageToggle';
import { useJobPoller } from '../hooks/useJobPoller';
import StatusBadge from '../components/StatusBadge';
import ExternalLink from '../components/ExternalLink';
import JobProgress from '../components/JobProgress';
import ProviderSelect from '../components/ProviderSelect';
import EmailSynopsis from '../components/EmailSynopsis';
import MarkdownText from '../components/MarkdownText';
import SpeakerNames from '../components/SpeakerNames';
import EpisodePosts from '../components/EpisodePosts';
import EpisodeRating from '../components/EpisodeRating';
import { Tabs, TabPanel } from '../components/Tabs';
import { Loading, LoadError } from '../components/PageState';
import { ArrowLeft } from '../components/Icons';
import { formatDate } from '../dates';
import { findMatches, findQuote, indexTranscript } from '../transcriptSearch';

const TAB_IDS = ['summary', 'transcript', 'posts', 'details'];
const LANGUAGE_NAMES = { en: 'English', fr: 'French' };
// Older links say "overview" for what is now the Details tab.
const TAB_ALIASES = { overview: 'details' };

const READING = 'space-y-3 font-read text-[17px] leading-[1.7] text-ink max-w-[65ch]';
const READING_HEADING = 'font-display text-xl font-bold leading-tight pt-3';
const CHIP = 'inline-block bg-gray-100 text-gray-800 text-sm sm:text-xs px-2.5 py-2 sm:px-2 sm:py-1 rounded hover:bg-gray-200';
const SECTION_HEADING = 'font-display text-2xl font-bold leading-tight';
const TIME_LINK =
  'inline-block py-1 tabular-nums text-gray-600 underline decoration-gray-300 underline-offset-4 hover:text-ink hover:decoration-ink';
// A new paragraph at least this often when the transcript has no speakers.
const PARAGRAPH_SECONDS = 60;

// Feed titles often pack a subtitle after " | ": shown smaller, below.
function splitTitle(title) {
  const [head, ...rest] = (title || '').split(' | ');
  return [head, rest.join(' · ')];
}

// Consecutive segments grouped into turns: one per change of speaker, or
// about a minute of speech when the transcript has no speakers.
function turnsOf(transcript) {
  const turns = [];
  for (const seg of transcript) {
    const last = turns.at(-1);
    const sameSpeaker = last && (seg.speaker_name || null) === last.speaker;
    const sameParagraph =
      sameSpeaker &&
      (seg.speaker_name || seg.timestamp_start - last.start < PARAGRAPH_SECONDS);
    if (sameParagraph) last.segments.push(seg);
    else turns.push({ speaker: seg.speaker_name || null, start: seg.timestamp_start, segments: [seg] });
  }
  return turns;
}

function formatTime(seconds) {
  if (seconds == null) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

function Transcript({ episode, transcript, jumpTo, jumpEnd, targetId, targetRef }) {
  const [query, setQuery] = useState('');
  // The match stepped to with Enter, Next or Previous; -1 before the first step.
  const [current, setCurrent] = useState(-1);
  const [speaker, setSpeaker] = useState('');
  const isYouTube = /^https:\/\/www\.youtube\.com\/watch\?v=/.test(episode.url);
  const speakers = [...new Set(transcript.map((seg) => seg.speaker_name).filter(Boolean))];
  const turns = turnsOf(transcript).filter((turn) => !speaker || turn.speaker === speaker);
  const shown = turns.flatMap((turn) => turn.segments);
  const matches = findMatches(shown, query);
  const matched = new Set(matches);
  const at = current < 0 ? -1 : Math.min(current, matches.length - 1);
  const next = () => goTo(at < 0 ? 0 : at + 1);
  const previous = () => goTo(at < 0 ? matches.length - 1 : at - 1);

  // Brings the current match into view as you step through them.
  function goTo(n) {
    if (!matches.length) return;
    const step = (n + matches.length) % matches.length;
    setCurrent(step);
    document.getElementById(`seg-${matches[step]}`)?.scrollIntoView({ block: 'center' });
  }

  const timeLink = (seconds) => {
    const label = formatTime(seconds);
    if (isYouTube) {
      return (
        <a
          href={`${episode.url}&t=${Math.floor(seconds)}s`}
          target="_blank"
          rel="noreferrer"
          className={TIME_LINK}
          aria-label={`Watch from ${label}`}
        >
          {label}
        </a>
      );
    }
    return (
      <Link to={`?t=${Math.floor(seconds)}`} className={TIME_LINK} aria-label={`Link to ${label}`}>
        {label}
      </Link>
    );
  };
  const highlight = (seg) => {
    if (query && at >= 0 && matches[at] === seg.id) return 'bg-cover rounded';
    if (query && matched.has(seg.id)) return 'bg-cover-wash rounded';
    if (seg.id === targetId || (jumpEnd != null && seg.timestamp_start >= jumpTo && seg.timestamp_start < jumpEnd)) {
      return 'bg-cover-wash rounded';
    }
    return undefined;
  };

  return (
    <div className="max-w-[65ch]">
      <div className="sticky top-[var(--bar,66px)] lg:top-0 z-10 -mx-1 px-1 py-2 mb-4 bg-paper border-b flex flex-wrap items-center gap-2 transition-[top] duration-200 ease-out motion-reduce:transition-none">
        <label htmlFor="transcript-find" className="sr-only">Find in the transcript</label>
        <input
          id="transcript-find"
          type="search"
          value={query}
          placeholder="Find in the transcript"
          onChange={(e) => { setQuery(e.target.value); setCurrent(-1); }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (e.shiftKey) previous();
            else next();
          }}
          className="flex-1 min-w-[12rem] border border-gray-300 rounded px-3 py-2 sm:py-1.5 text-sm"
        />
        {query && (
          <>
            <span role="status" className="text-sm text-gray-600 tabular-nums">
              {!matches.length
                ? 'Not found'
                : at < 0
                  ? `${matches.length} match${matches.length === 1 ? '' : 'es'}`
                  : `${at + 1} of ${matches.length}`}
            </span>
            <button
              type="button"
              onClick={previous}
              disabled={!matches.length}
              className="px-3 py-2.5 sm:py-1.5 border bg-white text-sm rounded hover:bg-gray-50 disabled:opacity-50"
            >
              Previous
            </button>
            <button
              type="button"
              onClick={next}
              disabled={!matches.length}
              className="px-3 py-2.5 sm:py-1.5 border bg-white text-sm rounded hover:bg-gray-50 disabled:opacity-50"
            >
              Next
            </button>
          </>
        )}
        {speakers.length > 1 && (
          <>
            <label htmlFor="transcript-speaker" className="sr-only">Speaker</label>
            <select
              id="transcript-speaker"
              value={speaker}
              onChange={(e) => { setSpeaker(e.target.value); setCurrent(-1); }}
              className="border rounded px-2 py-2.5 sm:py-1.5 text-sm bg-white"
            >
              <option value="">Everyone</option>
              {speakers.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </>
        )}
      </div>

      <div className="space-y-6">
        {turns.map((turn) => (
          <section key={turn.segments[0].id}>
            <p className="text-sm mb-1 flex items-baseline gap-2">
              {turn.speaker && <span className="font-semibold text-ink">{turn.speaker}</span>}
              {timeLink(turn.start)}
            </p>
            <p className="font-read text-[17px] leading-[1.7] text-ink">
              {turn.segments.map((seg) => (
                <span
                  key={seg.id}
                  id={`seg-${seg.id}`}
                  ref={seg.id === targetId ? targetRef : null}
                  className={`scroll-mt-40 ${highlight(seg) || ''}`}
                >
                  {seg.text}{' '}
                </span>
              ))}
            </p>
          </section>
        ))}
      </div>
      <p className="mt-8 pt-4 border-t text-[15px]">
        <a href="#episode-title" className="link">Back to the top</a>
      </p>
    </div>
  );
}

// A summary's quotes, each with who said it and when, linked to that moment
// of the transcript when it can be found there.
function Quotes({ quotes, transcript }) {
  const index = useMemo(() => (transcript ? indexTranscript(transcript) : null), [transcript]);
  return (
    <div className="space-y-5 max-w-[65ch]">
      {quotes.map((q, i) => {
        const seg = index ? findQuote(transcript, index, q) : null;
        return (
          <figure key={i} className="pl-4 border-l-4 border-ink">
            <blockquote className="font-read text-[17px] leading-[1.7] text-ink italic text-pretty">{q}</blockquote>
            {seg && (
              <figcaption className="mt-1 text-sm text-gray-600">
                {seg.speaker_name && <>{seg.speaker_name} · </>}
                <Link to={`?tab=transcript&t=${Math.floor(seg.timestamp_start)}`} className={TIME_LINK}>
                  {formatTime(seg.timestamp_start)}
                </Link>
              </figcaption>
            )}
          </figure>
        );
      })}
    </div>
  );
}

export default function EpisodeDetail() {
  const { id } = useParams();
  // ?t=<seconds> (from an Ask citation) opens the transcript at that moment;
  // &end=<seconds>, the cited passage's end, highlights from t to it.
  const [params, setParams] = useSearchParams();
  const jumpTo = params.get('t') != null ? Number(params.get('t')) : null;
  const jumpEnd = params.get('end') != null ? Number(params.get('end')) : null;
  const askedTab = TAB_ALIASES[params.get('tab')] || params.get('tab');
  const [episode, setEpisode] = useState(null);
  const [transcript, setTranscript] = useState(null);
  const [summary, setSummary] = useState(null);
  const targetRef = useRef(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [synopsisProvider, setSynopsisProvider] = useState('');
  const [linkedinProvider, setLinkedinProvider] = useState('');
  const [subtitleOpen, setSubtitleOpen] = useState(false);
  const [pickedLanguage, pickLanguage] = useLanguagePick();
  const { job, isPolling, startPolling } = useJobPoller();
  const { me } = useMe();
  const navigate = useNavigate();
  const language = languageOf(me, pickedLanguage, episode?.language);

  // The tab in the address, else the transcript for a cited moment, else
  // the summary once there is one.
  const tab = TAB_IDS.includes(askedTab)
    ? askedTab
    : jumpTo != null
      ? 'transcript'
      : episode && episode.status !== 'processed'
        ? 'details'
        : 'summary';
  const setTab = (value) => setParams({ tab: value }, { replace: true });

  // Bumped to load the episode again (the error's Retry); a finished job
  // loads it again too.
  const [loads, setLoads] = useState(0);
  const load = () => setLoads((n) => n + 1);
  const jobDone = job?.status === 'completed' ? job.id : null;

  useEffect(() => {
    let cancelled = false;
    getEpisode(id)
      .then((ep) => {
        if (cancelled) return;
        setError(null);
        setEpisode(ep);
        if (ep.status === 'transcribed' || ep.status === 'processed') {
          getTranscript(id).then((t) => !cancelled && setTranscript(t)).catch(() => {});
        }
        if (ep.status === 'processed') {
          getSummary(id).then((sm) => !cancelled && setSummary(sm)).catch(() => {});
        }
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => { cancelled = true; };
  }, [id, loads, jobDone]);

  // The segment playing at jumpTo: the last one starting at or before it.
  const targetId =
    jumpTo != null && transcript
      ? transcript.reduce(
          (found, seg) => (seg.timestamp_start <= jumpTo + 0.5 ? seg.id : found),
          transcript[0]?.id
        )
      : null;

  useEffect(() => {
    if (tab === 'transcript' && targetRef.current) {
      targetRef.current.scrollIntoView({ block: 'center' });
    }
  }, [tab, targetId]);

  // A link from Today to #quotes lands on the quotes once the summary is in.
  useEffect(() => {
    if (tab !== 'summary' || !summary || !window.location.hash) return;
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [tab, summary]);



  const start = async (call) => {
    try {
      setError(null);
      setNotice(null);
      const result = await call();
      if (result?.job_id) startPolling(result.job_id);
      return result;
    } catch (e) {
      setError(e.message);
      return null;
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(
      `Delete "${episode.title}" from your library? Its transcript and summary go too, and ` +
      'fetches won\'t bring it back; you can still add it again with "Add Past Episodes".'
    )) return;
    try {
      await deleteEpisode(id);
      navigate(`/podcasts/${episode.podcast_id}`);
    } catch (e) {
      setError(e.message);
    }
  };

  const handleGenerateLinkedin = async () => {
    const result = await start(() =>
      createLinkedInPost({ episode_id: Number(id), provider: linkedinProvider || undefined })
    );
    if (result?.job_id) setNotice('Writing the LinkedIn post. It appears in this tab when done.');
  };

  if (error && !episode) return <LoadError message={error} onRetry={load} />;
  if (!episode) return <Loading />;

  // A summary field in the shown language; English until it's translated.
  const text = (field) =>
    (language === 'fr' && summary?.[`${field}_fr`]) || summary?.[field];
  const fr = language === 'fr';
  const isYouTube = /^https:\/\/www\.youtube\.com\/watch\?v=/.test(episode.url);
  const [title, subtitle] = splitTitle(episode.title);
  const longSubtitle = subtitle.length > 140;
  const processed = episode.status === 'processed';

  const steps = [
    { label: 'Downloaded', done: true },
    { label: 'Transcribed', done: ['transcribed', 'processed'].includes(episode.status) },
    { label: 'Summarized', done: processed },
  ];

  return (
    <div className="max-w-4xl">
      <Link to={`/podcasts/${episode.podcast_id}`} className="inline-block py-2 sm:py-0 text-sm link hover:underline">
        <ArrowLeft /> {episode.podcast_title}
      </Link>
      <h1 id="episode-title" className="scroll-mt-32 font-display text-3xl sm:text-4xl font-bold leading-tight text-balance mt-2 max-w-3xl">
        {title}
      </h1>
      {subtitle && (
        <p className="text-base text-gray-700 mt-1 max-w-3xl">
          <span className={subtitleOpen ? undefined : 'line-clamp-2'}>{subtitle}</span>
          {longSubtitle && (
            <button
              type="button"
              onClick={() => setSubtitleOpen((v) => !v)}
              aria-expanded={subtitleOpen}
              className="text-sm link py-1"
            >
              {subtitleOpen ? 'Less' : 'More'}
            </button>
          )}
        </p>
      )}
      <p className="text-sm text-gray-600 mt-2 mb-5 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{episode.date ? formatDate(episode.date) : 'Unknown date'}</span>
        {!processed && <StatusBadge status={episode.status} />}
        {/^https?:\/\//i.test(episode.url || '') && (
          <a href={episode.url} target="_blank" rel="noreferrer" className="link hover:underline py-2 sm:py-0">
            {isYouTube ? 'Watch on YouTube' : 'Listen to the original'}
          </a>
        )}
      </p>
      <EpisodeRating
        key={episode.id}
        episode={episode}
        onDisliked={() => navigate(`/podcasts/${episode.podcast_id}`)}
        className="mb-5"
      />

      {!processed && (
        <>
          <ol className="flex flex-wrap gap-x-2 gap-y-1 mb-4" aria-label="Progress">
            {steps.map(({ label, done }, i) => (
              <li key={label} className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`w-3 h-3 rounded-full ${done ? 'bg-ink' : 'border-2 border-gray-400'}`}
                />
                <span className={`text-sm ${done ? 'text-ink font-medium' : 'text-gray-600'}`}>
                  {label}
                  <span className="sr-only">{done ? ' (done)' : ' (not yet)'}</span>
                </span>
                {i < steps.length - 1 && <span aria-hidden="true" className="w-8 h-px bg-gray-300" />}
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-3 mb-6">
            {episode.status === 'downloaded' && (
              <>
                <button
                  onClick={() => start(() => runPipeline(id))}
                  disabled={isPolling}
                  className="px-4 py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft disabled:opacity-50"
                >
                  Transcribe and summarize
                </button>
                <button
                  onClick={() => start(() => transcribeEpisode(id))}
                  disabled={isPolling}
                  className="px-4 py-2 border bg-white text-sm rounded hover:bg-gray-50 disabled:opacity-50"
                >
                  Transcribe only
                </button>
              </>
            )}
            {episode.status === 'transcribed' && (
              <button
                onClick={() => start(() => digestEpisode(id))}
                disabled={isPolling}
                className="px-4 py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft disabled:opacity-50"
              >
                Summarize
              </button>
            )}
          </div>
        </>
      )}

      {job && <div className="mb-6 max-w-xl"><JobProgress job={job} /></div>}
      <div aria-live="polite">
        {notice && <p className="text-sm text-green-700 mb-4">{notice}</p>}
        {error && <p className="text-sm text-red-700 mb-4">{error}</p>}
      </div>

      <Tabs
        idPrefix="episode"
        label="Episode"
        value={tab}
        onChange={setTab}
        className="mb-5"
        tabs={[
          { id: 'summary', label: 'Summary' },
          { id: 'transcript', label: 'Transcript' },
          { id: 'posts', label: 'Posts' },
          { id: 'details', label: 'Details' },
        ]}
      />

      <TabPanel idPrefix="episode" value={tab}>
        {tab === 'details' && (
          <div className="max-w-prose">
            <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm text-gray-800">
              <dt className="font-medium">Status</dt>
              <dd><StatusBadge status={episode.status} /></dd>
              <dt className="font-medium">Podcast</dt>
              <dd>{episode.podcast_title}</dd>
              {episode.language && (
                <>
                  <dt className="font-medium">Language</dt>
                  <dd>{LANGUAGE_NAMES[episode.language] || episode.language}</dd>
                </>
              )}
              <dt className="font-medium">{isYouTube ? 'Video' : 'Audio'}</dt>
              <dd><ExternalLink href={episode.url} className="text-gray-700 break-all" /></dd>
              {episode.file_path && (
                <>
                  <dt className="font-medium">Local file</dt>
                  <dd className="text-gray-700 break-all">{episode.file_path}</dd>
                </>
              )}
            </dl>
            <div className="mt-8 pt-4 border-t">
              <h2 className="font-display text-lg font-bold leading-tight">Delete this episode</h2>
              <p className="text-sm text-gray-600 mt-1">
                Removes it, its transcript and its summary from your library.
              </p>
              <button
                onClick={handleDelete}
                disabled={isPolling}
                className="mt-3 px-4 py-2 border border-red-300 bg-white text-red-700 text-sm rounded hover:bg-red-50 disabled:opacity-50"
              >
                Delete episode
              </button>
            </div>
          </div>
        )}

        {tab === 'transcript' && (
          !transcript ? (
            <p className="text-gray-600 text-sm" role="status">
              {episode.status === 'downloaded' ? 'Not transcribed yet.' : 'Loading transcript…'}
            </p>
          ) : (
            <>
              <div className="mb-4">
                <button
                  onClick={() => downloadTranscript(id).catch((e) => setError(e.message))}
                  className="px-3 py-1.5 border bg-white text-gray-800 text-sm rounded hover:bg-gray-50"
                >
                  Download transcript (.md)
                </button>
              </div>
              <SpeakerNames
                episodeId={id}
                canEdit={me?.role === 'admin'}
                onRenamed={() => getTranscript(id).then(setTranscript).catch(() => {})}
              />
              <Transcript
                episode={episode}
                transcript={transcript}
                jumpTo={jumpTo}
                jumpEnd={jumpEnd}
                targetId={targetId}
                targetRef={targetRef}
              />
            </>
          )
        )}

        {tab === 'posts' && (
          <div className="space-y-5">
            {processed && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleGenerateLinkedin}
                  disabled={isPolling}
                  className="px-3 py-1.5 bg-ink text-white text-sm rounded hover:bg-ink-soft disabled:opacity-50"
                >
                  Write a LinkedIn post
                </button>
                <ProviderSelect value={linkedinProvider} onChange={setLinkedinProvider} />
              </div>
            )}
            <EpisodePosts key={job?.status === 'completed' ? job.id : 'posts'} episodeId={id} language={language} />
          </div>
        )}

        {tab === 'summary' && (
          !summary ? (
            <p className="text-gray-600 text-sm" role="status">
              {processed ? 'Loading summary…' : 'Not summarized yet.'}
            </p>
          ) : (
            <div className="space-y-8">
              <div className="flex flex-wrap items-center gap-3">
                <LanguageToggle value={language} onChange={pickLanguage} />
                {fr && !summary.full_summary_fr && (
                  <>
                    <span className="text-sm text-gray-600">Not translated yet, so shown in English.</span>
                    <button
                      onClick={() => start(() => translateEpisode(id))}
                      disabled={isPolling}
                      className="px-3 py-2.5 sm:py-1 border bg-white text-sm sm:text-xs rounded hover:bg-gray-50 disabled:opacity-50"
                    >
                      Translate to French
                    </button>
                  </>
                )}
              </div>

              {text('full_summary') && (
                <section>
                  <h2 className="sr-only">Summary</h2>
                  <MarkdownText
                    text={text('full_summary')}
                    className={READING}
                    headingClassName={READING_HEADING}
                    headingLevel={3}
                    highlightTakeaways
                  />
                </section>
              )}

              {summary.quotes?.length > 0 && (
                <section id="quotes" className="scroll-mt-32">
                  <h2 className={`${SECTION_HEADING} mb-3`}>Notable quotes</h2>
                  <Quotes quotes={summary.quotes} transcript={transcript} />
                </section>
              )}

              {(text('key_topics')?.length > 0 || text('themes')?.length > 0 || summary.startups?.length > 0) && (
                <section id="topics" className="space-y-4 scroll-mt-32">
                  <div>
                    <h2 className={SECTION_HEADING}>Topics</h2>
                    <p className="text-sm text-gray-600 mt-1">Each one searches your library.</p>
                  </div>
                  {[
                    ['key_topics', 'Key topics', text('key_topics')],
                    ['themes', 'Themes', text('themes')],
                    ['startups', 'Companies mentioned', summary.startups],
                  ].map(([field, heading, items]) =>
                    items?.length > 0 ? (
                      <div key={field}>
                        <h3 className="font-display text-lg font-bold leading-tight mb-2">{heading}</h3>
                        <ul className="flex flex-wrap gap-2">
                          {items.map((t, i) => (
                            <li key={i}>
                              <Link to={`/search?q=${encodeURIComponent(t)}`} className={CHIP}>{t}</Link>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null
                  )}
                </section>
              )}

              <section className="pt-6 border-t">
                {text('long_summary') ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      <h2 className={SECTION_HEADING}>Synopsis (study notes)</h2>
                      <EmailSynopsis episodeId={id} language={language} />
                    </div>
                    <MarkdownText
                      text={text('long_summary')}
                      className={READING}
                      headingClassName={READING_HEADING}
                      headingLevel={3}
                    />
                  </>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                    <span>Want the long version? A synopsis is study notes, section by section.</span>
                    <button
                      onClick={() => start(() => generateSynopsis(id, { provider: synopsisProvider || undefined }))}
                      disabled={isPolling}
                      className="px-3 py-2.5 sm:py-1.5 border bg-white rounded hover:bg-gray-50 disabled:opacity-50"
                    >
                      Write a synopsis
                    </button>
                    <ProviderSelect value={synopsisProvider} onChange={setSynopsisProvider} />
                  </div>
                )}
              </section>
            </div>
          )
        )}
      </TabPanel>
    </div>
  );
}
