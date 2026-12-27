import { useMe } from '../hooks/useMe';

const NAMES = { ollama: 'Ollama (local)', openai: 'OpenAI', gemini: 'Gemini', anthropic: 'Claude' };

// Per-request model picker for on-demand writing (synopsis, LinkedIn and
// blog posts). An empty value uses your writing model from Settings, named
// here; Gemini can be chosen for a single request.
export default function ProviderSelect({ id, value, onChange, className = '' }) {
  const { me } = useMe();
  const own = me?.settings?.llm_provider;
  return (
    <select
      id={id}
      aria-label={id ? undefined : 'Model'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`border rounded px-2 py-2.5 sm:py-1 text-xs text-gray-700 bg-white ${className}`}
    >
      <option value="">{own ? `${NAMES[own] || own} (your default)` : 'Your default model'}</option>
      {own !== 'gemini' && <option value="gemini">Gemini</option>}
    </select>
  );
}
