// Loading and load-error states shared by the pages.

export function Loading({ rows = 3, label = 'Loading' }) {
  return (
    <div role="status" aria-label={label} className="space-y-3 animate-pulse">
      <div className="h-7 w-48 bg-gray-200 rounded" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-16 bg-gray-100 rounded-lg" />
      ))}
    </div>
  );
}

export function LoadError({ message, onRetry }) {
  return (
    <div role="alert" className="border border-red-200 bg-red-50 rounded-lg p-4 max-w-xl">
      <p className="text-sm font-medium text-red-800">This page couldn't load.</p>
      {message && <p className="text-sm text-red-700 mt-1">{message}</p>}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 px-3 py-1.5 text-sm bg-white border border-red-300 text-red-800 rounded-lg hover:bg-red-100"
        >
          Try again
        </button>
      )}
    </div>
  );
}
