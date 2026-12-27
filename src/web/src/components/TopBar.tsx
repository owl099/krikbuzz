import { Link, NavLink } from 'react-router-dom';
import { HeaderPill } from './HeaderPill.js';
import { SimulatedLabel } from './SimulatedLabel.js';

const PAGES = [
  { to: '/', label: 'Live' },
  { to: '/card', label: 'Scorecard' },
  { to: '/predict', label: 'Predict' },
  { to: '/chat', label: 'Chat' },
  { to: '/ask', label: 'Ask' },
  { to: '/matches', label: 'Matches' },
];

/** Laptops only: takes the place of the bottom tabs. */
export function TopBar({ guestLink = true }: { guestLink?: boolean }) {
  return (
    <div className="relative z-20 bg-[#052630] text-white">
      <div className="mx-auto flex h-14 max-w-[1280px] items-center gap-4 px-6">
        <Link to="/" className="whitespace-nowrap font-khand text-[26px] font-bold leading-none text-white no-underline">
          Krikbuzz <span className="text-champagne">Live</span>
        </Link>
        <SimulatedLabel />
        <nav aria-label="Match" className="flex h-full flex-1 gap-1">
          {PAGES.map(({ to, label }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `flex h-full items-center border-b-[3px] px-3 pt-[3px] text-[16px] font-semibold no-underline ${isActive ? 'border-champagne text-white' : 'border-transparent text-[#DCEBEC] hover:text-white'}`
              }
            >
              {label}
            </NavLink>
          ))}
        </nav>
        <HeaderPill guestLink={guestLink} />
      </div>
    </div>
  );
}
