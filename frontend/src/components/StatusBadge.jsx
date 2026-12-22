const COLORS = {
  downloaded: 'px-2 border border-gray-400 text-gray-700',
  transcribed: 'px-2 border border-gray-400 text-gray-700',
  processed: 'text-gray-700',
  pending: 'px-2 bg-gray-100 text-gray-800',
  running: 'px-2 border border-ink text-ink',
  completed: 'text-gray-700',
  failed: 'px-2 bg-red-100 text-red-800',
};

// Episode statuses and job statuses in plain words. Finished work is plain
// text; only what is still under way or went wrong is marked.
const LABELS = {
  downloaded: 'Downloaded',
  transcribed: 'Transcribed',
  processed: 'Summarized',
  pending: 'Queued',
  running: 'Running',
  completed: 'Done',
  failed: 'Failed',
};

export default function StatusBadge({ status }) {
  const color = COLORS[status] || 'px-2 bg-gray-100 text-gray-800';
  return (
    <span className={`inline-block py-0.5 rounded text-xs font-medium ${color}`}>
      {LABELS[status] || status}
    </span>
  );
}
