import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { turnOffAlerts } from '../lib/push.js';
import { useAuth } from '../lib/auth-context.js';

/** `guestLink` is false only on the login page itself. */
export function HeaderPill({ guestLink = true }: { guestLink?: boolean }) {
  const { auth, logout } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: PointerEvent) {
      if (menuRef.current?.contains(event.target as Node)) return;
      if (triggerRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!auth) {
    if (!guestLink) return null;
    return (
      <Link
        to="/login"
        // Their own choice, not a page that needed a login.
        state={{ from: pathname, chosen: true }}
        className="relative flex items-center gap-1.5 rounded-full bg-peacock-deep px-3 py-1 font-mukta text-[14px] font-semibold text-white no-underline"
      >
        Log in
      </Link>
    );
  }

  const isAdmin = auth.user.role === 'admin';
  const menu = (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 rounded-full border-0 bg-peacock-deep px-3 py-1 font-mukta text-[14px] font-semibold text-white"
      >
        {isAdmin ? <span className="max-w-[64px] truncate">{auth.user.name}</span> : auth.user.name}
        {isAdmin && <span aria-hidden="true">▾</span>}
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          className="absolute right-0 top-[calc(100%+6px)] z-10 min-w-[140px] rounded-input bg-white py-1 text-ink shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              // The next person on this phone shouldn't get this fan's alerts.
              turnOffAlerts('demo', auth.token).catch(() => {});
              logout();
            }}
            className="w-full border-0 bg-transparent px-4 py-2.5 text-left font-mukta text-[15px] font-semibold text-ink"
          >
            Log out
          </button>
        </div>
      )}
    </div>
  );
  if (!isAdmin) return menu;
  // Only the way in: the server checks the role again on every admin request.
  return (
    <div className="flex items-center gap-2">
      <Link to="/admin" className="relative rounded-full bg-champagne px-3 py-1 font-mukta text-[14px] font-semibold text-ink no-underline">
        Admin
      </Link>
      {menu}
    </div>
  );
}
