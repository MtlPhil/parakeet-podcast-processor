import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useMe } from '../hooks/useMe';
import { logout } from '../api/client';

const signOut = async () => {
  await logout().catch(() => {});
  window.location.assign('/');
};

// Reading and asking first; adding sources and settings after.
const NAV_ITEMS = [
  { to: '/', label: 'Today' },
  { to: '/podcasts', label: 'Podcasts' },
  { to: '/search', label: 'Search' },
  { to: '/ask', label: 'Ask' },
  { to: '/blogs', label: 'Posts' },
];

const SETUP_ITEMS = [
  { to: '/add', label: 'Add podcast' },
  { to: '/jobs', label: 'Jobs' },
  { to: '/settings', label: 'Settings' },
];

const linkClass = ({ isActive }) =>
  `block mx-2 px-3 py-2 rounded text-[15px] font-medium transition-colors ${
    isActive ? 'bg-ink text-cover' : 'text-ink hover:bg-ink/10'
  }`;

function Wordmark({ className = '' }) {
  return (
    <p className={`font-display font-extrabold uppercase leading-none tracking-tight text-ink ${className}`}>
      Parakeet
    </p>
  );
}

const ADMIN_ITEM = { to: '/admin', label: 'Admin' };

export default function Layout() {
  const [open, setOpen] = useState(false);
  const { me, authMode } = useMe();
  const setupItems = me?.role === 'admin' ? [...SETUP_ITEMS, ADMIN_ITEM] : SETUP_ITEMS;

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const renderLinks = (items) =>
    items.map(({ to, label }) => (
      <NavLink
        key={to}
        to={to}
        end={to === '/'}
        className={linkClass}
        onClick={() => setOpen(false)}
      >
        {label}
      </NavLink>
    ));

  const navLinks = (
    <>
      {renderLinks(NAV_ITEMS)}
      <div className="my-3 mx-5 border-t-2 border-ink" role="separator" />
      {renderLinks(setupItems)}
    </>
  );

  return (
    <div className="lg:flex lg:min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-ink focus:text-cover focus:px-3 focus:py-2 focus:rounded"
      >
        Skip to content
      </a>
      {/* Mobile top bar, with its menu */}
      <div className="lg:hidden sticky top-0 z-20">
      <header className="flex items-center justify-between bg-cover text-ink px-4 py-3 border-b-4 border-ink">
        <Wordmark className="text-2xl" />
        <button
          onClick={() => setOpen((v) => !v)}
          aria-label="Toggle navigation"
          aria-expanded={open}
          className="p-2 -mr-2 rounded hover:bg-ink/10"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
            {open ? (
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            ) : (
              <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" />
            )}
          </svg>
        </button>
      </header>

      {/* Mobile dropdown nav */}
      {open && (
        <nav aria-label="Main" className="bg-cover py-2 border-b-4 border-ink">
          {navLinks}
          {authMode === 'local' && (
            <button onClick={signOut} className="block mx-2 px-3 py-2 text-[15px] text-ink underline">
              Sign out
            </button>
          )}
        </nav>
      )}
      </div>

      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-56 bg-cover text-ink flex-col shrink-0 sticky top-0 h-screen overflow-y-auto">
        <div className="px-5 pt-6 pb-5">
          <Wordmark className="text-[2rem]" />
          <p className="mt-1 text-sm text-ink">Notes on your podcasts</p>
          <div className="mt-4 h-1.5 bg-ink" />
        </div>
        <nav aria-label="Main" className="flex-1 pb-4">{navLinks}</nav>
        {me && (
          <div className="mx-5 py-3 border-t-2 border-ink text-sm text-ink">
            <p className="font-semibold truncate">{me.display_name || me.username}</p>
            <p>{me.role === 'admin' ? 'Admin' : 'User'}</p>
            {authMode === 'local' && (
              <button onClick={signOut} className="mt-1 underline">
                Sign out
              </button>
            )}
          </div>
        )}
      </aside>

      {/* Main content */}
      {/* min-w-0, not overflow-auto: the page scrolls, so sticky children stick. */}
      <main id="main" tabIndex={-1} className="flex-1 min-w-0 px-4 py-6 sm:px-8 sm:py-8 focus:outline-none">
        <Outlet />
      </main>
    </div>
  );
}
