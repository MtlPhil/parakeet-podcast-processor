import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  getJobs,
  getJobsNeedingAttention,
  retryJob,
  retryFailedJobs,
  clearJobs,
  clearFailedJobs,
} from '../api/client';
import StatusBadge from '../components/StatusBadge';
import { Loading, LoadError } from '../components/PageState';
import { jobLabel } from '../jobLabels';
import Menu, { MenuItem } from '../components/Menu';
import { formatDateTime } from '../dates';

const RETRYABLE = ['fetch', 'transcribe', 'digest', 'full_pipeline', 'write_linkedin', 'synopsis', 'write'];

const formatStart = (ts) => formatDateTime(ts) || '—';

const STATUS_FILTERS = [
  { value: 'all', label: 'All statuses' },
  { value: 'attention', label: 'Needs attention' },
  { value: 'active', label: 'Active (queued + running)' },
  { value: 'pending', label: 'Queued' },
  { value: 'running', label: 'Running' },
  { value: 'completed', label: 'Done' },
  { value: 'failed', label: 'Failed' },
];

const PAGE_SIZE_OPTIONS = [10, 20, 50, 'all'];

// Page numbers to render, with a gap collapsed to a single "…" — keeps the
// pager usable even when there are many pages.
function pageWindow(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  return [...new Set([1, total, current - 1, current, current + 1])]
    .filter((n) => n >= 1 && n <= total)
    .sort((a, b) => a - b);
}

const selectClass = 'border rounded px-2 py-2.5 sm:py-1.5 text-sm bg-white';

function Progress({ job }) {
  const pct = Math.round((job.progress || 0) * 100);
  if (job.status !== 'running') return <span className="text-gray-600 tabular-nums">{pct}%</span>;
  return (
    <div
      className="w-24 bg-gray-200 rounded-full h-1.5"
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`${jobLabel(job.job_type)} progress`}
    >
      <div className="bg-ink h-1.5 rounded-full" style={{ width: `${pct}%` }} />
    </div>
  );
}

function Target({ job }) {
  if (!job.podcast_title) return <span className="text-gray-500">—</span>;
  return (
    <>
      <span className="text-gray-800">{job.podcast_title}</span>
      {job.episode_title && (
        <span className="block text-xs text-gray-600 truncate max-w-xs">{job.episode_title}</span>
      )}
    </>
  );
}

export default function Jobs() {
  const [jobs, setJobs] = useState(null);
  // Failed jobs nothing has superseded since (the Today page's "needs your
  // attention").
  const [attention, setAttention] = useState(new Set());
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [searchParams] = useSearchParams();
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || 'all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);

  const load = useCallback(
    () =>
      Promise.all([getJobs(), getJobsNeedingAttention()])
        .then(([j, a]) => {
          setJobs(j);
          setAttention(new Set(a.map((job) => job.id)));
          setError(null);
        })
        .catch((e) => setError(e.message)),
    []
  );

  useEffect(() => {
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);

  const act = async (fn, describe) => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      setNotice(describe(await fn()));
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRetry = (id) => act(() => retryJob(id), () => 'Job re-queued.');

  const handleRetryAll = () => {
    if (!window.confirm(
      'Re-queue all failed jobs that still need doing, then clear the failed records? ' +
      'Anything already resolved by a later attempt is skipped and cleared too.'
    )) return;
    act(retryFailedJobs, ({ queued }) =>
      queued === 0
        ? 'Nothing to retry — cleared the failed jobs.'
        : `Re-queued ${queued} job${queued === 1 ? '' : 's'} and cleared the failed records.`
    );
  };

  const handleClearJobs = () => {
    if (!window.confirm(
      "Delete all done and failed job records? Jobs still running are kept. This can't be undone."
    )) return;
    act(clearJobs, ({ deleted }) => `Cleared ${deleted} job record${deleted === 1 ? '' : 's'}.`);
  };

  const handleClearFailed = () => {
    if (!window.confirm("Delete all failed job records? This can't be undone.")) return;
    act(clearFailedJobs, ({ deleted }) =>
      `Cleared ${deleted} failed job record${deleted === 1 ? '' : 's'}.`
    );
  };

  if (error && !jobs) return <LoadError message={error} onRetry={load} />;
  if (!jobs) return <Loading />;

  const types = [...new Set(jobs.map((j) => j.job_type))].sort((a, b) =>
    jobLabel(a).localeCompare(jobLabel(b))
  );
  const filtered = jobs.filter((j) => {
    if (typeFilter !== 'all' && j.job_type !== typeFilter) return false;
    if (statusFilter === 'all') return true;
    if (statusFilter === 'attention') return attention.has(j.id);
    if (statusFilter === 'active') return j.status === 'pending' || j.status === 'running';
    return j.status === statusFilter;
  });
  const size = pageSize === 'all' ? filtered.length || 1 : pageSize;
  const totalPages = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.min(page, totalPages);
  const shown = filtered.slice((current - 1) * size, current * size);
  const canRetry = (job) => job.status === 'failed' && RETRYABLE.includes(job.job_type);
  const retryButton = (job) => (
    <button
      onClick={() => handleRetry(job.id)}
      disabled={busy}
      className="px-2 py-2.5 sm:py-1 -mx-2 -my-1 text-ink rounded hover:bg-gray-100 disabled:opacity-50"
    >
      Retry
    </button>
  );

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h1 className="font-display text-4xl sm:text-5xl font-extrabold uppercase leading-[0.95] tracking-tight">Jobs</h1>
        <div className="flex flex-wrap gap-2">
          {jobs.some((j) => j.status === 'failed') && (
            <button
              onClick={handleRetryAll}
              disabled={busy}
              className="px-4 py-2.5 sm:py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft disabled:opacity-50"
            >
              Retry all failed
            </button>
          )}
          {jobs.some((j) => j.status === 'completed' || j.status === 'failed') && (
            <Menu label="Clear" align="right">
              {(close) => (
                <>
                  <MenuItem onClick={() => { close(); handleClearJobs(); }} disabled={busy}>
                    Clear finished jobs
                  </MenuItem>
                  {jobs.some((j) => j.status === 'failed') && (
                    <MenuItem danger onClick={() => { close(); handleClearFailed(); }} disabled={busy}>
                      Clear failed jobs
                    </MenuItem>
                  )}
                </>
              )}
            </Menu>
          )}
        </div>
      </div>

      <div aria-live="polite">
        {notice && <p className="text-sm text-green-700 mb-3">{notice}</p>}
        {error && <p className="text-sm text-red-700 mb-3">{error}</p>}
      </div>

      {jobs.length === 0 ? (
        <p className="text-gray-600 text-sm">No jobs yet. Add a podcast to get started.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <label className="sr-only" htmlFor="jobs-status">Status</label>
            <select
              id="jobs-status"
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
              className={selectClass}
            >
              {STATUS_FILTERS.map((f) => (
                <option key={f.value} value={f.value}>{f.label}</option>
              ))}
            </select>
            <label className="sr-only" htmlFor="jobs-type">Type</label>
            <select
              id="jobs-type"
              value={typeFilter}
              onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}
              className={selectClass}
            >
              <option value="all">All types</option>
              {types.map((t) => (
                <option key={t} value={t}>{jobLabel(t)}</option>
              ))}
            </select>
            <label className="flex items-center gap-2 text-sm text-gray-700">
              Show
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(e.target.value === 'all' ? 'all' : Number(e.target.value));
                  setPage(1);
                }}
                className={selectClass}
              >
                {PAGE_SIZE_OPTIONS.map((n) => (
                  <option key={n} value={n}>{n === 'all' ? 'All' : n}</option>
                ))}
              </select>
            </label>
            <span className="text-sm text-gray-600">
              {filtered.length} job{filtered.length === 1 ? '' : 's'}
            </span>
          </div>

          {filtered.length === 0 ? (
            <p className="text-gray-600 text-sm">
              {statusFilter === 'attention' && typeFilter === 'all'
                ? 'Nothing needs your attention: every failure was retried or fixed since.'
                : 'No jobs match these filters.'}
            </p>
          ) : (
            <>
              {/* Phones: one block per job. */}
              <ul className="md:hidden border-t-2 border-ink divide-y">
                {shown.map((job) => (
                  <li key={job.id} className="p-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-gray-900">{jobLabel(job.job_type)}</span>
                      <StatusBadge status={job.status} />
                    </div>
                    <div className="mt-1"><Target job={job} /></div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-xs text-gray-600">
                      <span className="tabular-nums">{formatStart(job.started_at)}</span>
                      {canRetry(job) ? retryButton(job) : <Progress job={job} />}
                    </div>
                    {(job.error || job.message) && (
                      <p className="mt-1 text-xs text-gray-600 break-words">{job.error || job.message}</p>
                    )}
                  </li>
                ))}
              </ul>

              <div className="hidden md:block border-t-2 border-ink overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-gray-700">
                    <tr>
                      <th scope="col" className="text-left px-4 py-2">Type</th>
                      <th scope="col" className="text-left px-4 py-2">Target</th>
                      <th scope="col" className="text-left px-4 py-2">Status</th>
                      <th scope="col" className="text-left px-4 py-2">Started</th>
                      <th scope="col" className="text-left px-4 py-2">Message</th>
                      <th scope="col" className="text-left px-4 py-2">Progress</th>
                      <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {shown.map((job) => (
                      <tr key={job.id} className="hover:bg-gray-50">
                        <td className="px-4 py-2 font-medium whitespace-nowrap">{jobLabel(job.job_type)}</td>
                        <td className="px-4 py-2"><Target job={job} /></td>
                        <td className="px-4 py-2"><StatusBadge status={job.status} /></td>
                        <td className="px-4 py-2 text-gray-600 tabular-nums whitespace-nowrap">
                          {formatStart(job.started_at)}
                        </td>
                        <td className="px-4 py-2 text-gray-600 truncate max-w-xs" title={job.error || job.message || ''}>
                          {job.error || job.message || '—'}
                        </td>
                        <td className="px-4 py-2"><Progress job={job} /></td>
                        <td className="px-4 py-2 whitespace-nowrap">{canRetry(job) && retryButton(job)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {totalPages > 1 && (
            <nav aria-label="Pages" className="flex flex-wrap items-center gap-1 mt-3">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={current === 1}
                className="px-3 py-1.5 text-sm border bg-white rounded hover:bg-gray-50 disabled:opacity-40"
              >
                Prev
              </button>
              {pageWindow(current, totalPages).map((n, i, arr) => (
                <span key={n} className="flex items-center">
                  {i > 0 && n - arr[i - 1] > 1 && <span className="px-1 text-gray-500">…</span>}
                  <button
                    onClick={() => setPage(n)}
                    aria-current={n === current ? 'page' : undefined}
                    className={`min-w-9 px-2.5 py-1.5 text-sm rounded ${
                      n === current ? 'bg-ink text-white' : 'border bg-white hover:bg-gray-50'
                    }`}
                  >
                    {n}
                  </button>
                </span>
              ))}
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={current === totalPages}
                className="px-3 py-1.5 text-sm border bg-white rounded hover:bg-gray-50 disabled:opacity-40"
              >
                Next
              </button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
