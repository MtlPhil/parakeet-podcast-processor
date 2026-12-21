const COLORS = {
  downloaded: 'border border-gray-400 text-gray-700',
  transcribed: 'border border-gray-400 text-gray-700',
  processed: 'border border-gray-400 text-gray-700',
  pending: 'bg-gray-100 text-gray-800',
  running: 'border border-ink text-ink',
  completed: 'border border-gray-400 text-gray-700',
  failed: 'bg-red-100 text-red-800',
};

// Episode statuses and job statuses in plain words.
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
  const color = COLORS[status] || 'bg-gray-100 text-gray-800';
  return (
    <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${color}`}>
      {LABELS[status] || status}
    </span>
  );
}
