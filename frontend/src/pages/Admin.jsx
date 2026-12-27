import { Fragment, useEffect, useState } from 'react';
import {
  addFeedbackToEval,
  cleanupAudio,
  createUser,
  deleteUser,
  generateAskQuestions,
  getAskEval,
  getAskFeedback,
  getAskStatus,
  getUsers,
  indexLibrary,
  resetPassword,
  runAskEval,
  setUserRole,
  translateAll,
} from '../api/client';
import DeleteConfirm from '../components/DeleteConfirm';
import { Field, inputClass, primaryButton } from '../components/Form';
import { useMe } from '../hooks/useMe';

// Admins add people on installs with P3's own accounts.
function AddPerson({ onAdded }) {
  const empty = { display_name: '', username: '', email: '', password: '', role: 'user' };
  const [form, setForm] = useState(empty);
  const [state, setState] = useState({});
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setState({ busy: true });
    try {
      const user = await createUser({
        ...form,
        username: form.username.trim(),
        display_name: form.display_name.trim() || null,
        email: form.email.trim() || null,
      });
      onAdded(user);
      setForm(empty);
      setState({ notice: `Added ${user.username}. Give them their username and password; they can change the password in Settings.` });
    } catch (err) {
      setState({ error: err.message });
    }
  };

  return (
    <form onSubmit={submit} className="bg-white rounded border p-4 space-y-3 mb-8">
      <p className="text-sm font-medium text-gray-800">Add a person</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Name" htmlFor="new-name">
          <input id="new-name" value={form.display_name} onChange={set('display_name')} className={inputClass} />
        </Field>
        <Field label="Username" htmlFor="new-username">
          <input id="new-username" value={form.username} onChange={set('username')} className={inputClass} autoComplete="off" />
        </Field>
        <Field label="Email (optional)" htmlFor="new-email">
          <input id="new-email" type="email" value={form.email} onChange={set('email')} className={inputClass} />
        </Field>
        <Field label="Password" htmlFor="new-password" help="At least 8 characters.">
          <input id="new-password" type="text" value={form.password} onChange={set('password')} className={inputClass} autoComplete="off" />
        </Field>
      </div>
      <Field label="Can they change shared settings and manage people?" htmlFor="new-role">
        <select id="new-role" value={form.role} onChange={set('role')} className={inputClass}>
          <option value="user">No: user</option>
          <option value="admin">Yes: admin</option>
        </select>
      </Field>
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
      {state.notice && <p className="text-sm text-green-700">{state.notice}</p>}
      <button type="submit" disabled={state.busy || !form.username || !form.password} className={primaryButton}>
        Add person
      </button>
    </form>
  );
}

const pct = (x) => (x == null ? '–' : `${Math.round(x * 100)}%`);

// Ask's index, its evaluation runs and the answers people rated.
function AskQuality() {
  const [status, setStatus] = useState(null);
  const [evalInfo, setEvalInfo] = useState(null);
  const [feedback, setFeedback] = useState([]);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);

  const load = () => {
    getAskStatus(true).then(setStatus).catch(() => {});
    getAskEval().then(setEvalInfo).catch((e) => setError(e.message));
    getAskFeedback().then(setFeedback).catch(() => {});
  };
  useEffect(load, []);

  const run = async (action, message) => {
    setError(null);
    try {
      await action();
      setNotice(message);
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const index = status?.index;
  const latest = evalInfo?.results?.[0];
  return (
    <section className="mb-8">
      <h2 className="font-display text-2xl font-bold leading-tight mb-1">Ask quality</h2>
      {index && (
        <p className="text-sm text-gray-600 mb-3">
          {index.episodes} of {index.processed_episodes} processed episodes indexed ({index.chunks} passages,{' '}
          {index.embedded} embedded).
        </p>
      )}
      <div className="flex flex-wrap gap-3 mb-3">
        <button
          onClick={() =>
            window.confirm(
              `Index every episode not yet indexed${index ? ` (${index.processed_episodes - index.episodes} of ${index.processed_episodes})` : ''}? It runs on the server's job queue, one episode at a time.`
            ) && run(indexLibrary, 'Indexing queued.')
          }
          className="px-4 py-2 border bg-white text-sm rounded hover:bg-gray-50"
        >
          Index the library
        </button>
        <button
          onClick={() =>
            window.confirm('Write 60 test questions with the summarizing LLM? It runs on the job queue and can take a while.') &&
            run(() => generateAskQuestions(60), 'Question generation queued; review the file it writes in data/eval/.')
          }
          title="Writes test questions from random passages with the summarizing LLM. Review them before relying on the scores."
          className="px-4 py-2 border text-sm rounded hover:bg-gray-50"
        >
          Generate test questions
        </button>
        <button
          onClick={() =>
            window.confirm('Run the retrieval evaluation on the question set? It runs on the job queue.') &&
            run(runAskEval, 'Evaluation queued.')
          }
          disabled={!evalInfo?.questions}
          className="px-4 py-2 border text-sm rounded hover:bg-gray-50 disabled:opacity-50"
        >
          Evaluate retrieval
        </button>
      </div>
      {evalInfo && (
        <p className="text-xs text-gray-500 mb-2">
          Question set: {evalInfo.questions} questions, {evalInfo.scorable} ready to score
          {evalInfo.needs_review > 0 && `, ${evalInfo.needs_review} to review`}.
        </p>
      )}
      {latest && (
        <div className="overflow-x-auto mb-4">
          <table className="text-xs border">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-2 py-1 text-left">Stage ({latest.file})</th>
                <th className="px-2 py-1">Found in top 12</th>
                <th className="px-2 py-1">MRR</th>
              </tr>
            </thead>
            <tbody>
              {['bm25', 'vector', 'fused', 'reranked', 'final'].filter((k) => latest.overall[k]).map((k) => (
                <tr key={k} className="border-t">
                  <td className="px-2 py-1">{k}</td>
                  <td className="px-2 py-1 text-center">{pct(latest.overall[k].recall)}</td>
                  <td className="px-2 py-1 text-center">{latest.overall[k].mrr.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-gray-500 mt-1">
            {latest.questions} questions, median search {latest.latency?.median?.toFixed?.(1)} s.
          </p>
        </div>
      )}
      {feedback.length > 0 && (
        <>
          <h3 className="text-sm font-semibold text-gray-700 mb-2">Rated answers and flagged citations</h3>
          <ul className="space-y-2">
            {feedback.map((f) => (
              <li key={f.id} className="text-sm border rounded p-2">
                {f.rating ? (
                  <span className={f.rating > 0 ? 'text-green-700' : 'text-red-700'}>{f.rating > 0 ? '▲' : '▼'}</span>
                ) : null}{' '}
                {f.flagged?.length > 0 && (
                  <span className="text-xs text-red-700">flagged citation{f.flagged.length > 1 ? 's' : ''} {f.flagged.join(', ')} </span>
                )}
                <span className="font-medium">{f.question}</span>{' '}
                <span className="text-xs text-gray-500">({f.username})</span>
                <p className="text-xs text-gray-600 mt-1 line-clamp-2">{f.answer}</p>
                <button
                  onClick={() => run(() => addFeedbackToEval(f.id), 'Added to the question set, to review.')}
                  className="text-xs link hover:underline mt-1"
                >
                  Add to the question set
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {notice && <p className="text-sm text-green-700 mt-3">{notice}</p>}
      {error && <p className="text-sm text-red-700 mt-3">{error}</p>}
    </section>
  );
}

export default function Admin() {
  const { me, reload, authMode } = useMe();
  const [users, setUsers] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(null);

  useEffect(() => {
    getUsers().then(setUsers).catch((e) => setError(e.message));
  }, []);

  const confirmDelete = async (username) => {
    await deleteUser(username);
    setUsers((prev) => prev.filter((u) => u.username !== username));
    setDeleting(null);
    setError(null);
    setNotice(`Deleted ${username}.`);
  };

  const run = async (fn) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const changeRole = (username, role) => {
    const self = username === me.username;
    const question =
      role === 'admin'
        ? `Make ${username} an admin? Admins can change library-wide settings and manage users.`
        : self
          ? 'Remove your own admin role? You lose this page and the library-wide settings at once.'
          : `Make ${username} a regular user? They lose the Admin page and library-wide settings.`;
    if (!window.confirm(question)) return;
    run(async () => {
      const updated = await setUserRole(username, role);
      setUsers((prev) => prev.map((u) => (u.username === username ? updated : u)));
      if (self) reload();
    });
  };

  const setPassword = (username) => {
    const password = window.prompt(`New password for ${username} (at least 8 characters):`);
    if (!password) return;
    run(async () => {
      await resetPassword(username, password);
      setNotice(`Password changed for ${username}. They're signed out everywhere.`);
    });
  };

  const freeDiskSpace = () => {
    if (!window.confirm(
      "Delete the audio files of every processed episode, everyone's? Transcripts and summaries are kept."
    )) return;
    run(async () => {
      const { episodes, bytes_freed } = await cleanupAudio();
      setNotice(
        episodes === 0
          ? 'No audio left to clean up.'
          : `Removed the audio of ${episodes} episode${episodes === 1 ? '' : 's'}, ` +
            `freeing ${(bytes_freed / 1024 ** 3).toFixed(2)} GB.`
      );
    });
  };

  const translateDigests = () =>
    run(async () => {
      const { queued } = await translateAll();
      setNotice(
        queued === 0
          ? 'Every digest already has a French version.'
          : `Queued ${queued} translation${queued === 1 ? '' : 's'} — track them on the Dashboard.`
      );
    });

  return (
    <div className="max-w-2xl">
      <h1 className="font-display text-4xl sm:text-5xl font-extrabold uppercase leading-[0.95] tracking-tight mb-6">Admin</h1>

      <h2 className="font-display text-2xl font-bold leading-tight mb-1">Users</h2>
      <p className="text-sm text-gray-500 mb-3">
        {authMode === 'local'
          ? 'Everyone who can sign in. Admins see and edit the shared settings and this page.'
          : 'Users appear here after they first sign in. Admins see and edit the shared settings and this page.'}
      </p>
      {!users ? (
        !error && <p className="text-sm text-gray-500">Loading...</p>
      ) : (
        <div className="bg-white rounded border overflow-x-auto mb-8">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="text-left px-4 py-2">User</th>
                <th className="text-left px-4 py-2">Since</th>
                <th className="text-left px-4 py-2">Role</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {users.map((u) => (
                <Fragment key={u.username}>
                <tr>
                  <td className="px-4 py-2">
                    <span className="font-medium text-gray-800">{u.display_name || u.username}</span>
                    <span className="block text-xs text-gray-500">
                      {u.username}{u.email && ` · ${u.email}`}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-gray-500">
                    {u.created_at ? new Date(u.created_at).toLocaleDateString() : '—'}
                  </td>
                  <td className="px-4 py-2">
                    <select
                      value={u.role}
                      disabled={busy}
                      onChange={(e) => changeRole(u.username, e.target.value)}
                      aria-label={`Role of ${u.username}`}
                      className="border rounded px-2 py-1 text-sm"
                    >
                      <option value="user">User</option>
                      <option value="admin">Admin</option>
                    </select>
                  </td>
                  <td className="px-4 py-2 text-right space-x-3 whitespace-nowrap">
                    {authMode === 'local' && (
                      <button onClick={() => setPassword(u.username)} disabled={busy}
                        className="text-xs link underline disabled:opacity-50">
                        Set password
                      </button>
                    )}
                    {u.username !== me.username && (
                      <button onClick={() => setDeleting(u.username)} disabled={busy}
                        className="text-xs text-red-700 underline disabled:opacity-50">
                        Delete user
                      </button>
                    )}
                  </td>
                </tr>
                {deleting === u.username && (
                  <tr>
                    <td colSpan={4} className="px-4 py-3 bg-red-50 space-y-3">
                      <p className="text-sm text-gray-700">
                        Delete {u.username}? This removes their settings, posts and exports, and
                        any podcasts and episodes nobody else has, with their transcripts and
                        summaries. It can&apos;t be undone.
                        {authMode !== 'local' && ' If they sign in again, they start with a new, empty account.'}
                      </p>
                      <DeleteConfirm
                        id={`delete-${u.username}`}
                        label="Delete user"
                        onConfirm={() => confirmDelete(u.username)}
                        onCancel={() => setDeleting(null)}
                      />
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {authMode === 'local' && users && (
        <AddPerson onAdded={(u) => setUsers((prev) => [...prev, u])} />
      )}

      <AskQuality />

      <h2 className="font-display text-2xl font-bold leading-tight mb-3">Maintenance</h2>
      <div className="flex flex-wrap gap-3">
        <button
          onClick={freeDiskSpace}
          disabled={busy}
          title="Audio is deleted automatically after each digest; this clears what is left from before."
          className="px-4 py-2 border text-sm rounded hover:bg-gray-50 disabled:opacity-50"
        >
          Free disk space
        </button>
        <button
          onClick={translateDigests}
          disabled={busy}
          title="New digests are made in both languages; this adds French to older ones."
          className="px-4 py-2 border text-sm rounded hover:bg-gray-50 disabled:opacity-50"
        >
          Translate older digests to French
        </button>
      </div>
      {notice && <p className="text-sm text-green-700 mt-3">{notice}</p>}
      {error && <p className="text-sm text-red-700 mt-3">{error}</p>}
    </div>
  );
}
