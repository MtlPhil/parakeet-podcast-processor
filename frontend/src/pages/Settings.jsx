import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { allowDeletedEpisode, changeMyPassword, deleteMyAccount, getDeletedEpisodes, getSettings, getUsers, updateMySettings, updateSettings } from '../api/client';
import DeleteConfirm from '../components/DeleteConfirm';
import { Checkbox, Field, inputClass } from '../components/Form';
import { useMe } from '../hooks/useMe';
import { formatDate } from '../dates';

// Asks before closing or reloading the page with changes not saved.
function useUnsavedWarning(dirty) {
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
}

// The save button; with changes not saved, it stays at the bottom of the
// screen and says so.
function SaveButton({ saving, saved, dirty, onClick, label }) {
  return (
    <div className={dirty ? 'sticky bottom-0 z-10 -mx-4 px-4 py-3 bg-gray-50 border-t' : ''}>
      {dirty && <p className="text-sm text-ink mb-2">You have changes that aren&apos;t saved.</p>}
      <button
        onClick={onClick}
        disabled={saving}
        className="w-full px-4 py-2.5 sm:py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft disabled:opacity-50 font-medium"
      >
        {saving ? 'Saving…' : label}
      </button>
      {saved && <p role="status" className="text-sm text-green-700 text-center mt-2">Saved.</p>}
    </div>
  );
}

const PROVIDERS = { ollama: 'Ollama (local)', openai: 'OpenAI', gemini: 'Gemini', anthropic: 'Anthropic (Claude)' };

// The user's own settings. Empty fields fall back to the shared settings,
// named in each field's help.
function MySettings() {
  const { me, reload } = useMe();
  const [own, setOwn] = useState(me.own_settings);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState(null);
  const effective = me.settings;
  useUnsavedWarning(dirty);
  const provider = own.llm_provider || effective.llm_provider;

  const set = (key, value) => {
    setOwn((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
    setDirty(true);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await updateMySettings(own);
      await reload();
      setSaved(true);
      setDirty(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section id="you" className="space-y-4 scroll-mt-20">
      <h2 className="font-display text-2xl font-bold leading-tight">Your settings</h2>
      <p className="text-sm text-gray-600">Only you see these. Leave a field empty to use the default named under it.</p>

      <Field label="Language" htmlFor="language" help="Summaries and posts show in this language first; every page can switch to the other.">
        <select id="language" value={own.language || effective.language} onChange={(e) => set('language', e.target.value)} className={inputClass}>
          <option value="en">English</option>
          <option value="fr">Français (Québec)</option>
          <option value="original">Original language (each podcast's own)</option>
        </select>
      </Field>

      <Field label="Writing tone" htmlFor="tone" help="Describe your voice. It is sent to the writer with every LinkedIn and blog post you generate.">
        <textarea
          id="tone"
          rows={4}
          value={own.tone || ''}
          onChange={(e) => set('tone', e.target.value)}
          placeholder="e.g. Plain-spoken and practical. Short sentences, no buzzwords, one concrete example per post."
          className={inputClass}
        />
      </Field>

      <Field label="Writing model" htmlFor="llm-provider" help="The AI model that writes your posts and synopses.">
        <select id="llm-provider" value={own.llm_provider || ''} onChange={(e) => set('llm_provider', e.target.value || null)} className={inputClass}>
          <option value="">Default: {PROVIDERS[effective.llm_provider] || effective.llm_provider}</option>
          <option value="ollama">Ollama (local)</option>
          <option value="openai">OpenAI</option>
          <option value="gemini">Gemini</option>
          <option value="anthropic">Anthropic (Claude)</option>
        </select>
      </Field>

      {provider === 'gemini' ? (
        <Field label="Gemini model name" htmlFor="gemini-model" help={effective.gemini_model ? `Default: ${effective.gemini_model}` : undefined}>
          <input id="gemini-model" type="text" value={own.gemini_model || ''} onChange={(e) => set('gemini_model', e.target.value)} className={inputClass} />
        </Field>
      ) : (
        <Field label="Model name" htmlFor="llm-model" help={effective.llm_model ? `Default: ${effective.llm_model}` : undefined}>
          <input id="llm-model" type="text" value={own.llm_model || ''} onChange={(e) => set('llm_model', e.target.value)} className={inputClass} />
        </Field>
      )}

      <Field
        label="Episodes per fetch"
        htmlFor="max-episodes"
        help={`How many of the newest episodes each fetch of your podcasts takes. Default: ${effective.max_episodes_per_feed}.`}
      >
        <input
          id="max-episodes"
          type="number"
          min="1"
          max="100"
          value={own.max_episodes_per_feed || ''}
          onChange={(e) => set('max_episodes_per_feed', parseInt(e.target.value) || null)}
          className={inputClass}
        />
      </Field>

      <h3 id="daily-run" className="font-display text-xl font-bold leading-tight pt-4 scroll-mt-20">Daily run</h3>

      <Field label="Daily run time" htmlFor="daily-run-time" help="Each day at this time (4:00 unless you change it), P3 fetches your podcasts, then transcribes and summarizes the new episodes. If the computer was asleep, it runs on wake. Clear the time to turn it off.">
        <input id="daily-run-time" type="time" value={own.daily_run_time ?? effective.daily_run_time ?? ''} onChange={(e) => set('daily_run_time', e.target.value)} className={inputClass} />
      </Field>

      <Checkbox id="daily-run-linkedin" checked={own.daily_run_linkedin || false} onChange={(v) => set('daily_run_linkedin', v)}>
        Draft a LinkedIn post for each new episode
      </Checkbox>
      <Checkbox id="daily-run-export" checked={own.daily_run_export || false} onChange={(v) => set('daily_run_export', v)}>
        Export the day&apos;s digest (Markdown and JSON)
      </Checkbox>
      <Checkbox id="daily-run-email" checked={own.daily_run_email || false} onChange={(v) => set('daily_run_email', v)}>
        Email me the new episodes, their digests by theme, and any errors
      </Checkbox>
      <Field label="Email address" htmlFor="user-email" help="Where the daily report is sent. An admin sets up the mail server itself, in the setup wizard.">
        <input id="user-email" type="email" value={own.email ?? ''} onChange={(e) => set('email', e.target.value)} className={inputClass} />
      </Field>

      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <SaveButton saving={saving} saved={saved} dirty={dirty} onClick={save} label="Save your settings" />
    </section>
  );
}

// Settings for work done once per episode for everyone. Admins only.
function SharedSettings() {
  const [config, setConfig] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState(null);
  useUnsavedWarning(dirty);

  useEffect(() => {
    getSettings().then(setConfig).catch((e) => setError(e.message));
  }, []);

  if (error && !config) return <p role="alert" className="text-red-700 text-sm">Couldn&apos;t load the shared settings: {error}</p>;
  if (!config) return <p role="status" className="text-gray-600 text-sm">Loading…</p>;
  const s = config.settings || {};

  const set = (key, value) => {
    setConfig((prev) => ({ ...prev, settings: { ...prev.settings, [key]: value } }));
    setSaved(false);
    setDirty(true);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      setConfig(await updateSettings(config));
      setSaved(true);
      setDirty(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section id="library" className="space-y-4 scroll-mt-20">
      <div>
        <h2 className="font-display text-2xl font-bold leading-tight">Library-wide settings</h2>
        <p className="text-sm text-gray-600 max-w-prose">
          Admins only. These apply to everyone: each episode is transcribed and summarized
          once, whoever follows it. LLM and episode limits here are also the defaults for
          users who haven&apos;t set their own.
        </p>
      </div>

      <Field label="Summarizing LLM provider" htmlFor="shared-provider">
        <select id="shared-provider" value={s.llm_provider || 'ollama'} onChange={(e) => set('llm_provider', e.target.value)} className={inputClass}>
          <option value="ollama">Ollama (local)</option>
          <option value="openai">OpenAI</option>
          <option value="gemini">Gemini</option>
          <option value="anthropic">Anthropic (Claude)</option>
        </select>
      </Field>
      <Field label="Summarizing LLM model" htmlFor="shared-model">
        <input id="shared-model" type="text" value={s.llm_model || ''} onChange={(e) => set('llm_model', e.target.value)} placeholder="e.g. gemma4:12b" className={inputClass} />
      </Field>
      <Field label="Gemini model" htmlFor="shared-gemini">
        <input id="shared-gemini" type="text" value={s.gemini_model || ''} onChange={(e) => set('gemini_model', e.target.value)} placeholder="Used when the provider is Gemini" className={inputClass} />
      </Field>
      <Field label="Ollama URL" htmlFor="ollama-url">
        <input id="ollama-url" type="text" value={s.ollama_base_url || ''} onChange={(e) => set('ollama_base_url', e.target.value)} placeholder="http://localhost:11434" className={inputClass} />
      </Field>
      <Field label="Whisper model (non-English episodes)" htmlFor="whisper">
        <select id="whisper" value={s.whisper_model || 'turbo'} onChange={(e) => set('whisper_model', e.target.value)} className={inputClass}>
          <option value="turbo">Large v3 Turbo (recommended)</option>
          <option value="large">Large v3 (slower)</option>
          <option value="medium">Medium</option>
          <option value="small">Small</option>
          <option value="base">Base</option>
          <option value="tiny">Tiny (fastest, least accurate)</option>
        </select>
      </Field>
      <Checkbox id="parakeet" checked={s.parakeet_enabled || false} onChange={(v) => set('parakeet_enabled', v)}>
        Use Parakeet MLX for English episodes (faster; other languages always use Whisper)
      </Checkbox>
      <Checkbox id="release-ollama" checked={s.release_ollama_before_transcription ?? true} onChange={(v) => set('release_ollama_before_transcription', v)}>
        Unload Ollama models before transcribing (the LLM and the transcription models may not fit in memory together)
      </Checkbox>
      <Checkbox id="diarization" checked={s.diarization_enabled ?? true} onChange={(v) => set('diarization_enabled', v)}>
        Tell speakers apart after transcribing (needs the speakers extra; about 5 minutes per hour of audio)
      </Checkbox>
      <Field label="Name speakers with" htmlFor="speaker-naming" help="One request per episode, with the show notes and the first minutes of the transcript.">
        <select id="speaker-naming" value={s.speaker_naming_provider || ''} onChange={(e) => set('speaker_naming_provider', e.target.value)} className={inputClass}>
          <option value="">The summarizing LLM</option>
          <option value="ollama">Ollama (local)</option>
          <option value="openai">OpenAI</option>
          <option value="gemini">Gemini</option>
          <option value="anthropic">Anthropic (Claude)</option>
        </select>
      </Field>
      <Field
        label="Web search for Ask"
        htmlFor="web-search"
        help={'Lets people tick "Also search the web" under a question. It sends their question (nothing else) to the search below; web pages are cited apart from podcasts.'}
      >
        <select id="web-search" value={s.web_search || ''} onChange={(e) => set('web_search', e.target.value)} className={inputClass}>
          <option value="">Off</option>
          <option value="gemini">Google Search through Gemini (needs the Gemini API key)</option>
          <option value="searxng">A SearXNG server</option>
        </select>
      </Field>
      {s.web_search === 'searxng' && (
        <Field label="SearXNG address" htmlFor="searxng-url" help="Its local address (a public URL's limiter blocks P3 after a couple of searches). Its JSON output must be enabled (search.formats: json in its settings).">
          <input
            id="searxng-url"
            type="url"
            placeholder="http://localhost:8888"
            value={s.searxng_url || ''}
            onChange={(e) => set('searxng_url', e.target.value)}
            className={inputClass}
          />
        </Field>
      )}
      <Field label="Default max episodes per feed" htmlFor="shared-max">
        <input
          id="shared-max"
          type="number"
          min="1"
          max="100"
          value={s.max_episodes_per_feed || 10}
          onChange={(e) => set('max_episodes_per_feed', parseInt(e.target.value) || 10)}
          className={inputClass}
        />
      </Field>
      <Field label="Ask: embedding model" htmlFor="embedding-model" help="Ollama model that indexes passages for Ask. Changing it re-indexes the whole library (Admin → Index the library).">
        <input id="embedding-model" type="text" value={s.embedding_model || ''} onChange={(e) => set('embedding_model', e.target.value)} placeholder="bge-m3" className={inputClass} />
      </Field>
      <Checkbox id="ask-rerank" checked={s.ask_rerank ?? true} onChange={(v) => set('ask_rerank', v)}>
        Ask: rerank passages (better answers; loads a ~1 GB model while questions are asked, and Ask can then decline questions the library doesn&apos;t cover)
      </Checkbox>
      <Field label="Audio format" htmlFor="audio-format">
        <select id="audio-format" value={s.audio_format || 'wav'} onChange={(e) => set('audio_format', e.target.value)} className={inputClass}>
          <option value="wav">WAV</option>
          <option value="mp3">MP3</option>
        </select>
      </Field>

      {error && <p className="text-sm text-red-700">{error}</p>}
      <SaveButton saving={saving} saved={saved} dirty={dirty} onClick={save} label="Save library-wide settings" />
    </section>
  );
}

// Episodes the user deleted. Fetches skip them; "Allow again" lets a later
// fetch bring one back (it is downloaded and processed anew).
function DeletedEpisodes() {
  const [episodes, setEpisodes] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    getDeletedEpisodes().then(setEpisodes).catch((e) => setError(e.message));
  }, []);

  const allow = async (url) => {
    setError(null);
    try {
      await allowDeletedEpisode(url);
      setEpisodes((prev) => prev.filter((e) => e.url !== url));
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <details id="deleted" className="text-sm scroll-mt-20">
      <summary className="cursor-pointer text-gray-900 font-medium">
        Deleted episodes{episodes ? ` (${episodes.length})` : ''}
      </summary>
      <p className="text-xs text-gray-500 mt-2">
        Episodes you deleted are not fetched again. Allowing one lets a later fetch bring it
        back; it is downloaded and processed from scratch.
      </p>
      {error && <p className="text-sm text-red-700 mt-2">{error}</p>}
      {episodes && episodes.length === 0 && <p className="text-gray-500 mt-2">None.</p>}
      <ul className="mt-2 space-y-2">
        {(episodes || []).map((e) => (
          <li key={e.url} className="flex items-start justify-between gap-3">
            <span className="text-gray-700 break-words min-w-0">
              {e.title || e.url}
              <span className="block text-xs text-gray-500">
                {[e.podcast_title, e.deleted_at && formatDate(e.deleted_at)]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <button onClick={() => allow(e.url)} className="shrink-0 text-xs link hover:underline">
              Allow again
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

// Own password, on installs with P3's own accounts.
function MyPassword() {
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [state, setState] = useState({});
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = async () => {
    if (form.next !== form.confirm) {
      setState({ error: 'The two new passwords are different.' });
      return;
    }
    setState({ saving: true });
    try {
      await changeMyPassword(form.current, form.next);
      setForm({ current: '', next: '', confirm: '' });
      setState({ saved: true });
    } catch (e) {
      setState({ error: e.message });
    }
  };

  return (
    <section className="space-y-4">
      <h2 className="font-display text-2xl font-bold leading-tight">Password</h2>
      <Field label="Current password" htmlFor="pw-current">
        <input id="pw-current" type="password" autoComplete="current-password" value={form.current} onChange={set('current')} className={inputClass} />
      </Field>
      <Field label="New password" htmlFor="pw-new" help="At least 8 characters. You stay signed in here; other devices are signed out.">
        <input id="pw-new" type="password" autoComplete="new-password" value={form.next} onChange={set('next')} className={inputClass} />
      </Field>
      <Field label="New password again" htmlFor="pw-confirm">
        <input id="pw-confirm" type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} className={inputClass} />
      </Field>
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
      <SaveButton saving={state.saving} saved={state.saved} onClick={save} label="Change password" />
    </section>
  );
}

// Deleting the signed-in user's own account.
function DangerZone() {
  const { me, authMode, onAccountDeleted } = useMe();
  const [onlyAdmin, setOnlyAdmin] = useState(false);

  useEffect(() => {
    if (me.role !== 'admin') return;
    getUsers()
      .then((users) => setOnlyAdmin(users.filter((u) => u.role === 'admin').length === 1))
      .catch(() => {}); // The server refuses it anyway, and says why.
  }, [me.role]);

  const confirm = async () => {
    await deleteMyAccount();
    onAccountDeleted();
  };

  return (
    <section id="account" className="border border-red-300 rounded p-4 space-y-3 scroll-mt-20">
      <h2 className="font-display text-2xl font-bold leading-tight text-red-800">Delete your account</h2>
      <p className="text-sm text-gray-600">
        This removes your settings, your posts and exports, and any podcasts and episodes
        nobody else has, with their transcripts and summaries. It can&apos;t be undone.
        {authMode !== 'local' && ' Signing in again would start a new, empty account.'}
      </p>
      {onlyAdmin ? (
        <p className="text-sm text-gray-600">
          You&apos;re the only admin, so this account can&apos;t be deleted. Make someone else
          an admin first.
        </p>
      ) : (
        <DeleteConfirm id="delete-my-account" label="Delete my account" onConfirm={confirm} />
      )}
    </section>
  );
}

export default function Settings() {
  const { me, authMode } = useMe();
  const sections = [
    ['#you', 'Your settings'],
    ['#daily-run', 'Daily run'],
    ['#deleted', 'Deleted episodes'],
    ...(me.role === 'admin' ? [['#library', 'Library-wide']] : []),
    ['#account', 'Delete account'],
  ];
  return (
    <div className="max-w-lg space-y-10">
      <div>
        <h1 className="font-display text-4xl sm:text-5xl font-extrabold uppercase leading-[0.95] tracking-tight">Settings</h1>
        <nav aria-label="Settings sections" className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {sections.map(([href, label]) => (
            <a key={href} href={href} className="link hover:underline">{label}</a>
          ))}
          <Link to="/setup" className="link hover:underline">Setup wizard</Link>
        </nav>
      </div>
      <MySettings />
      {authMode === 'local' && <MyPassword />}
      <DeletedEpisodes />
      {me.role === 'admin' && <SharedSettings />}
      <DangerZone />
    </div>
  );
}
