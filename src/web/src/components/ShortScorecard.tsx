import { Link } from 'react-router-dom';
import { DEMO_MATCH_CONFIG } from '../../../shared/roster.js';
import { deriveInningsScorecard } from '../../../shared/scorecardDetail.js';
import type { LiveMatchView } from '../lib/useLiveMatch.js';
import { Facing } from './Facing.js';
import { LAPTOP_PANEL } from './LaptopPage.js';

const HEAD = 'border-b-2 border-ink py-1 text-[14px] font-semibold text-muted';
const CELL = 'border-b border-line py-[5px]';
const NUM = `${CELL} text-right [font-variant-numeric:tabular-nums]`;

function Table({ name, columns, children }: { name: string; columns: string[]; children: React.ReactNode }) {
  return (
    <table className="w-full border-separate border-spacing-0 leading-[1.3]">
      <thead>
        <tr>
          <th scope="col" className={`${HEAD} text-left`}>
            {name}
          </th>
          {columns.map((label) => (
            <th key={label} scope="col" className={`${HEAD} w-8 text-right`}>
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

/** Laptops only: the innings in progress, one line a player. */
export function ShortScorecard({ live }: { live: LiveMatchView }) {
  const { teamA, teamB } = DEMO_MATCH_CONFIG;
  const [batting, bowling] = live.battingTeamName === teamB.name ? [teamB, teamA] : [teamA, teamB];
  const card = deriveInningsScorecard(live.currentInningsBalls, batting.battingOrder, bowling.bowlers);
  const batted = card.batting.filter((row) => row.status.kind !== 'yet_to_bat');

  return (
    <section aria-label="Short scorecard" className={`${LAPTOP_PANEL} flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-3`}>
      <Table name={`${batting.name} batting`} columns={['R', 'B']}>
        {batted.map((row) => (
          <tr key={row.name} className={row.status.kind === 'out' ? 'text-muted' : 'font-semibold'}>
            <th scope="row" className={`${CELL} text-left font-[inherit]`}>
              {row.name}
              {row.name === live.facing && <Facing />}
            </th>
            <td className={NUM}>{row.runs}</td>
            <td className={NUM}>{row.balls}</td>
          </tr>
        ))}
        <tr className="text-muted">
          <th scope="row" className={`${CELL} text-left font-normal`}>
            Extras
          </th>
          <td className={NUM}>{card.extras}</td>
          <td className={NUM} />
        </tr>
      </Table>
      {card.bowling.length > 0 && (
        <Table name={`${bowling.name} bowling`} columns={['O', 'R', 'W']}>
          {card.bowling.map((row) => (
            <tr key={row.name} className={row.name === live.bowlerFigures?.name ? 'font-semibold' : 'text-muted'}>
              <th scope="row" className={`${CELL} text-left font-[inherit]`}>
                {row.name}
              </th>
              <td className={NUM}>{row.oversDisplay.replace(/\.0$/, '')}</td>
              <td className={NUM}>{row.runsConceded}</td>
              <td className={NUM}>{row.wickets}</td>
            </tr>
          ))}
        </Table>
      )}
      <Link to="/card" className="font-semibold text-peacock">
        Full scorecard
      </Link>
    </section>
  );
}
