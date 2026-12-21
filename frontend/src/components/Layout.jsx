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
  { to: '/', label: 'Dashboard' },
  { to: '/podcasts', label: 'Podcasts' },
  { to: '/search', label: 'Search' },
  { to: '/ask', label: 'Ask' },
  { to: '/blogs', label: 'Posts' },
];

const SETUP_ITEMS = [
  { to: '/add', label: 'Add Podcast' },
  { to: '/jobs', label: 'Jobs' },
  { to: '/settings', label: 'Settings' },
];

const linkClass = ({ isActive }) =>
  `block px-4 py-2 text-sm hover:bg-gray-800 hover:text-white transition-colors ${
    isActive ? 'bg-gray-800 text-white border-l-2 lg:border-l-0 lg:border-r-2 border-blue-400' : ''
  }`;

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
      <div className="my-3 mx-4 border-t border-gray-700" role="separator" />
      {renderLinks(setupItems)}
    </>
  );

  return (
    <div className="lg:flex lg:min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-white focus:text-gray-900 focus:px-3 focus:py-2 focus:rounded"
      >
        Skip to content
      </a>
      {/* Mobile top bar */}
      <header className="lg:hidden sticky top-0 z-20 flex items-center justify-between bg-gray-900 text-white px-4 py-3">
        <div>
          <span className="text-lg font-bold tracking-tight">P3</span>
          <span className="ml-2 text-xs text-gray-400">Podcast Processor</span>
        </div>
        <button
          onClick={() => setOpen((v) => !v)}
          aria-label="Toggle navigation"
          aria-expanded={open}
          className="p-2 -mr-2"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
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
        <nav aria-label="Main" className="lg:hidden bg-gray-900 text-gray-300 pb-2 border-b border-gray-700">
          {navLinks}
          {authMode === 'local' && (
            <button onClick={signOut} className="block px-4 py-2 text-sm text-gray-400 hover:text-white">
              Sign out
            </button>
          )}
        </nav>
      )}

      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-56 bg-gray-900 text-gray-300 flex-col shrink-0 sticky top-0 h-screen overflow-y-auto">
        <div className="px-4 py-5 border-b border-gray-700">
          <p className="text-lg font-bold text-white tracking-tight">P3</p>
          <p className="text-xs text-gray-400">Podcast Processor</p>
        </div>
        <nav aria-label="Main" className="flex-1 py-4">{navLinks}</nav>
        {me && (
          <div className="px-4 py-3 border-t border-gray-700 text-xs text-gray-400">
            <p className="text-gray-200 truncate">{me.display_name || me.username}</p>
            <p>{me.role === 'admin' ? 'Admin' : 'User'}</p>
            {authMode === 'local' && (
              <button onClick={signOut} className="mt-2 text-gray-400 hover:text-white underline">
                Sign out
              </button>
            )}
          </div>
        )}
      </aside>

      {/* Main content */}
      {/* min-w-0, not overflow-auto: the page scrolls, so sticky children stick. */}
      <main id="main" tabIndex={-1} className="flex-1 min-w-0 p-4 sm:p-6 focus:outline-none">
        <Outlet />
      </main>
    </div>
  );
}
