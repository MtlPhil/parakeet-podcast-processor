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

export function Check({ className = 'inline-block align-[-0.125em]' }) {
  return (
    <svg {...base} className={className}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

export function SortOrder({ className = 'inline-block align-[-0.125em]' }) {
  return (
    <svg {...base} className={className}>
      <path d="M8 4v16M4.5 7.5L8 4l3.5 3.5M16 20V4M12.5 16.5L16 20l3.5-3.5" />
    </svg>
  );
}

export function ChevronDown({ className = 'inline-block align-[-0.125em]' }) {
  return (
    <svg {...base} className={className}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function ThumbUp({ filled = false, className = 'inline-block align-[-0.125em]' }) {
  return (
    <svg {...base} fill={filled ? 'currentColor' : 'none'} className={className}>
      <path d="M4 11h3v9H4zM7 11l4-8c1.7 0 2.6 1.1 2.3 2.7L12.7 9H18a2 2 0 0 1 2 2.4l-1.3 7A2 2 0 0 1 16.7 20H7" />
    </svg>
  );
}

export function ThumbDown({ className = 'inline-block align-[-0.125em]' }) {
  return <ThumbUp className={`${className} rotate-180`} />;
}
