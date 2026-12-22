import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from './Icons';

// A button that opens a short list of actions. It closes on Escape (focus
// back on the button), on a click outside it, and after an action.
// `children(close)` renders the actions; call close() in each.
export default function Menu({ label = 'More', align = 'left', children }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const button = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    const onPointer = (e) => {
      if (!box.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 px-4 py-2.5 sm:py-2 border bg-white text-sm rounded hover:bg-gray-50"
      >
        {label} <ChevronDown />
      </button>
      {open && (
        <div
          className={`absolute z-20 mt-1 w-64 bg-white border-2 border-ink rounded py-1 text-sm ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}

// One action in a Menu.
export function MenuItem({ onClick, disabled, danger = false, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`block w-full text-left px-4 py-2.5 disabled:opacity-50 ${
        danger ? 'text-red-700 hover:bg-red-50' : 'hover:bg-gray-50'
      }`}
    >
      {children}
    </button>
  );
}
