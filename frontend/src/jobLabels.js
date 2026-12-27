// Plain names for the job types the API reports.
const LABELS = {
  fetch: 'Fetch',
  transcribe: 'Transcribe',
  digest: 'Summarize',
  translate: 'Translate',
  full_pipeline: 'Transcribe and summarize',
  synopsis: 'Synopsis',
  write: 'Blog post',
  write_linkedin: 'LinkedIn post',
  export: 'Export',
  index: 'Ask index',
  recommend: 'Recommendations',
  refresh: 'Refresh summaries',
  bulk_add: 'Add podcasts',
  import_feeds: 'Import feeds',
  import_playlist: 'Import playlist',
  eval_generate: 'Test questions',
  eval_retrieval: 'Retrieval evaluation',
};

export function jobLabel(type) {
  return LABELS[type] || (type ? type.replaceAll('_', ' ') : '');
}
