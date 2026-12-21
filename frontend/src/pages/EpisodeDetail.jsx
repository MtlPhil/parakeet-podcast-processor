import { useEffect, useRef, useState } from 'react';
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
import { Tabs, TabPanel } from '../components/Tabs';
import { Loading, LoadError } from '../components/PageState';
import { ArrowLeft } from '../components/Icons';

const TAB_IDS = ['summary', 'transcript', 'posts', 'details'];
const LANGUAGE_NAMES = { en: 'English', fr: 'French' };
// Older links say "overview" for what is now the Details tab.
const TAB_ALIASES = { overview: 'details' };

const READING = 'space-y-3 font-read text-[17px] leading-[1.7] text-ink max-w-[65ch]';
const READING_HEADING = 'font-display text-xl font-bold leading-tight pt-3';
const CHIP = 'bg-gray-100 text-gray-800 text-xs px-2 py-1 rounded';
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
  const isYouTube = /^https:\/\/www\.youtube\.com\/watch\?v=/.test(episode.url);
  const timeLink = (seconds) => {
    const label = formatTime(seconds);
    if (isYouTube) {
      return (
        <a
          href={`${episode.url}&t=${Math.floor(seconds)}s`}
          target="_blank"
          rel="noreferrer"
          className="tabular-nums text-gray-600 hover:underline"
          aria-label={`Watch from ${label}`}
        >
          {label}
        </a>
      );
    }
    return (
      <Link
        to={`?t=${Math.floor(seconds)}`}
        className="tabular-nums text-gray-600 hover:underline"
        aria-label={`Link to ${label}`}
      >
        {label}
      </Link>
    );
  };
  const highlighted = (seg) =>
    seg.id === targetId ||
    (jumpEnd != null && seg.timestamp_start >= jumpTo && seg.timestamp_start < jumpEnd);

  return (
    <div className="space-y-6 max-w-[65ch]">
      {turnsOf(transcript).map((turn) => (
        <section key={turn.segments[0].id}>
          <p className="text-sm mb-1 flex items-baseline gap-2">
            {turn.speaker && <span className="font-semibold text-ink">{turn.speaker}</span>}
            {timeLink(turn.start)}
          </p>
          <p className="font-read text-[17px] leading-[1.7] text-ink">
            {turn.segments.map((seg) => (
              <span
                key={seg.id}
                ref={seg.id === targetId ? targetRef : null}
                className={highlighted(seg) ? 'bg-cover-wash rounded' : undefined}
              >
                {seg.text}{' '}
              </span>
            ))}
          </p>
        </section>
      ))}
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
  const processed = episode.status === 'processed';

  const steps = [
    { label: 'Downloaded', done: true },
    { label: 'Transcribed', done: ['transcribed', 'processed'].includes(episode.status) },
    { label: 'Summarized', done: processed },
  ];

  return (
    <div>
      <Link to={`/podcasts/${episode.podcast_id}`} className="text-sm link hover:underline">
        <ArrowLeft /> {episode.podcast_title}
      </Link>
      <h1 className="font-display text-3xl sm:text-4xl font-bold leading-tight text-balance mt-2 max-w-3xl">{title}</h1>
      {subtitle && <p className="text-base text-gray-700 mt-1 max-w-3xl">{subtitle}</p>}
      <p className="text-sm text-gray-600 mt-2 mb-5 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{episode.date ? new Date(episode.date).toLocaleDateString() : 'Unknown date'}</span>
        {!processed && <StatusBadge status={episode.status} />}
        {/^https?:\/\//i.test(episode.url || '') && (
          <a href={episode.url} target="_blank" rel="noreferrer" className="link hover:underline">
            {isYouTube ? 'Watch on YouTube' : 'Listen to the original'}
          </a>
        )}
      </p>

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
          { id: 'summary', label: fr ? 'Résumé' : 'Summary' },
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
              <h2 className="text-sm font-semibold text-gray-900">Delete this episode</h2>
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
                    <span className="text-xs text-gray-600">Pas encore traduit : affiché en anglais.</span>
                    <button
                      onClick={() => start(() => translateEpisode(id))}
                      disabled={isPolling}
                      className="px-3 py-1 border bg-white text-xs rounded hover:bg-gray-50 disabled:opacity-50"
                    >
                      Translate to French
                    </button>
                  </>
                )}
              </div>

              {text('full_summary') && (
                <section>
                  <h2 className="sr-only">{fr ? 'Résumé' : 'Summary'}</h2>
                  <MarkdownText
                    text={text('full_summary')}
                    className={READING}
                    headingClassName={READING_HEADING}
                    highlightTakeaways
                  />
                </section>
              )}

              {summary.quotes?.length > 0 && (
                <section>
                  <h2 className="font-display text-2xl font-bold leading-tight mb-2">{fr ? 'Citations' : 'Notable quotes'}</h2>
                  <div className="space-y-4 max-w-[65ch]">
                    {summary.quotes.map((q, i) => (
                      <blockquote key={i} className="border-l-4 border-ink pl-4 font-read text-[17px] leading-[1.7] text-ink italic">
                        {q}
                      </blockquote>
                    ))}
                  </div>
                </section>
              )}

              {(text('key_topics')?.length > 0 || text('themes')?.length > 0 || summary.startups?.length > 0) && (
                <section className="space-y-4">
                  {[
                    ['key_topics', fr ? 'Sujets clés' : 'Key topics'],
                    ['themes', fr ? 'Thèmes' : 'Themes'],
                  ].map(([field, heading]) =>
                    text(field)?.length > 0 ? (
                      <div key={field}>
                        <h2 className="font-display text-lg font-bold uppercase tracking-tight mb-2">{heading}</h2>
                        <ul className="flex flex-wrap gap-2">
                          {text(field).map((t, i) => <li key={i} className={CHIP}>{t}</li>)}
                        </ul>
                      </div>
                    ) : null
                  )}
                  {summary.startups?.length > 0 && (
                    <div>
                      <h2 className="font-display text-lg font-bold uppercase tracking-tight mb-2">
                        {fr ? 'Entreprises mentionnées' : 'Companies mentioned'}
                      </h2>
                      <ul className="flex flex-wrap gap-2">
                        {summary.startups.map((s, i) => <li key={i} className={CHIP}>{s}</li>)}
                      </ul>
                    </div>
                  )}
                </section>
              )}

              <section className="pt-6 border-t">
                {text('long_summary') ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      <h2 className="font-display text-2xl font-bold leading-tight">
                        {fr ? 'Synopsis (notes d’étude)' : 'Synopsis (study notes)'}
                      </h2>
                      <EmailSynopsis episodeId={id} language={language} />
                    </div>
                    <MarkdownText text={text('long_summary')} className={READING} headingClassName={READING_HEADING} />
                  </>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                    <span>Want the long version? A synopsis is study notes, section by section.</span>
                    <button
                      onClick={() => start(() => generateSynopsis(id, { provider: synopsisProvider || undefined }))}
                      disabled={isPolling}
                      className="px-3 py-1.5 border bg-white rounded hover:bg-gray-50 disabled:opacity-50"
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
