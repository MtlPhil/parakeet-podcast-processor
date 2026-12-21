// Per-request LLM provider picker for on-demand generation (synopsis,
// LinkedIn and blog posts). An empty value uses the provider configured in
// Settings; Gemini can be chosen explicitly for a single request.
export default function ProviderSelect({ id, value, onChange, className = '' }) {
  return (
    <select
      id={id}
      aria-label={id ? undefined : 'Model'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`border rounded-lg px-2 py-1 text-xs text-gray-700 bg-white ${className}`}
    >
      <option value="">Default provider</option>
      <option value="gemini">Gemini</option>
    </select>
  );
}
