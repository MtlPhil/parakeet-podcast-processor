// One way to write dates and times across the app: "Dec 19" this year,
// "Dec 19, 2025" otherwise, and 24-hour times. Never 12/11/2026, which reads
// as November 12 in Quebec. Values from the API are naive UTC timestamps or
// plain YYYY-MM-DD days.

const parse = (value) => {
  if (!value) return null;
  const text = String(value);
  // A plain day is a local date, not midnight UTC.
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [y, m, d] = text.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  // Naive timestamps from the API are UTC.
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(text) ? text : `${text.replace(' ', 'T')}Z`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
};

export function formatDate(value, now = new Date()) {
  const date = parse(value);
  if (!date) return '';
  const options = { month: 'short', day: 'numeric' };
  if (date.getFullYear() !== now.getFullYear()) options.year = 'numeric';
  return date.toLocaleDateString('en-US', options);
}

export function formatTime(value) {
  const date = parse(value);
  if (!date) return '';
  return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
}

// The time alone today, else the date and the time.
export function formatDateTime(value, now = new Date()) {
  const date = parse(value);
  if (!date) return '';
  const time = formatTime(value);
  return date.toDateString() === now.toDateString() ? time : `${formatDate(value, now)}, ${time}`;
}

// "Sunday, December 20": the long form, for the day a page is about.
export function formatLongDate(value) {
  const date = parse(value);
  if (!date) return '';
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}
