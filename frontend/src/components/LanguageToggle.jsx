const LANGUAGES = [
  ['en', 'English'],
  ['fr', 'Français'],
];

// Switches generated text between English and Quebec French. With
// `original`, a third choice shows each episode in its own language, for a
// page that mixes English and French episodes.
export default function LanguageToggle({ value, onChange, original = false }) {
  const choices = original ? [...LANGUAGES, ['original', 'Original']] : LANGUAGES;
  return (
    <div className="inline-flex rounded border overflow-hidden text-sm sm:text-xs" role="group" aria-label="Language">
      {choices.map(([code, label]) => (
        <button
          key={code}
          type="button"
          onClick={() => onChange(code)}
          aria-pressed={value === code}
          className={`min-h-11 sm:min-h-0 px-3 sm:px-2.5 sm:py-1 ${
            value === code ? 'bg-ink text-white' : 'bg-white text-gray-600 hover:bg-gray-50'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
