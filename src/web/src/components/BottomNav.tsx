import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';

const ICON_PROPS = {
  'aria-hidden': true,
  width: 24,
  height: 24,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
} as const;

const TABS: { to: string; label: string; icon: ReactNode }[] = [
  {
    to: '/',
    label: 'Live',
    icon: (
      <svg {...ICON_PROPS}>
        <circle cx="12" cy="12" r="9" />
        <path d="M9 3.6c3 5 3 11.8 0 16.8M15 3.6c-3 5-3 11.8 0 16.8" />
      </svg>
    ),
  },
  {
    to: '/card',
    label: 'Card',
    icon: (
      <svg {...ICON_PROPS} strokeLinecap="round">
        <rect x="4" y="3.5" width="16" height="17" rx="2" />
        <path d="M8 8.5h8M8 12.5h8M8 16.5h4" />
      </svg>
    ),
  },
  {
    to: '/predict',
    label: 'Predict',
    icon: (
      <svg {...ICON_PROPS} strokeLinecap="round" strokeLinejoin="round">
        <path d="M7 4h10v5a5 5 0 0 1-10 0zM7 5.5H4c0 3 1 4.5 3.5 5M17 5.5h3c0 3-1 4.5-3.5 5M12 14v4M8 20h8" />
      </svg>
    ),
  },
  {
    to: '/chat',
    label: 'Chat',
    icon: (
      <svg {...ICON_PROPS} strokeLinejoin="round">
        <path d="M4 5h16v11H11l-4 4v-4H4z" />
      </svg>
    ),
  },
  {
    to: '/ask',
    label: 'Ask',
    icon: (
      <svg {...ICON_PROPS} strokeLinecap="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.1.9-1.1 1.8M12 16.8v.1" />
      </svg>
    ),
  },
];

/** Its background reaches down behind the phone's own gesture bar; its buttons stay above it. */
export function BottomNav() {
  return (
    <nav
      aria-label="Match"
      className="grid flex-none grid-cols-5 border-t border-line bg-white px-[var(--side)] pb-[env(safe-area-inset-bottom)] text-center text-[13px] font-mukta font-semibold"
      style={{ height: 'calc(66px + env(safe-area-inset-bottom))' }}
    >
      {TABS.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end={tab.to === '/'}
          className={({ isActive }) =>
            `flex flex-col items-center justify-center gap-0.5 no-underline ${isActive ? 'text-peacock' : 'text-muted'}`
          }
        >
          {tab.icon}
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
