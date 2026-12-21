// The few icons the app draws: one 1.75 stroke, sized to the text around them.
const base = {
  width: '1em',
  height: '1em',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
};

export function ArrowLeft({ className = 'inline-block align-[-0.125em]' }) {
  return (
    <svg {...base} className={className}>
      <path d="M19 12H5M11 6l-6 6 6 6" />
    </svg>
  );
}

export function ArrowUpRight({ className = 'inline-block align-[-0.125em]' }) {
  return (
    <svg {...base} className={className}>
      <path d="M8 16L16 8M9 8h7v7" />
    </svg>
  );
}

export function Close({ className = 'inline-block align-[-0.125em]' }) {
  return (
    <svg {...base} className={className}>
      <path d="M7 7l10 10M17 7L7 17" />
    </svg>
  );
}
