import { useState } from 'react';
import { DEMO_MATCH_CONFIG } from '../../../shared/roster.js';
import { deriveInningsTabs, type InningsTab } from '../../../shared/inningsTabs.js';
import { computeScorecard } from '../../../shared/scorecard.js';
import { deriveInningsScorecard } from '../../../shared/scorecardDetail.js';
import type { BallMessage } from '../../../shared/types.js';
import { Commentary } from '../components/Commentary.js';
import { MatchPage } from '../components/MatchPage.js';
import { shortTeamName } from '../lib/format.js';
import { useIsLaptop } from '../lib/useIsLaptop.js';
import { useLiveMatch } from '../lib/useLiveMatch.js';

const MATCH_ID = 'demo';

const HEAD = 'border-b-2 border-ink px-0 py-1.5 font-semibold text-muted';
const CELL = 'border-b border-line px-0 py-[4.5px] align-top';
const NUM = `${CELL} text-right [font-variant-numeric:tabular-nums]`;

function TableHead({ columns }: { columns: [string, string, string, string] }) {
  return (
    <thead>
      <tr>
        {columns.map((label, i) => (
          <th key={label} scope="col" className={`${HEAD} ${i === 0 ? 'w-[46%] text-left' : 'w-[18%] text-right'}`}>
            {label}
          </th>
        ))}
      </tr>
    </thead>
  );
}

function InningsCard({ tab }: { tab: InningsTab<BallMessage> }) {
  const isLaptop = useIsLaptop();
  const card = deriveInningsScorecard(tab.balls, tab.battingTeam.battingOrder, tab.bowlingTeam.bowlers);
  const batted = card.batting.filter((row) => row.status.kind !== 'yet_to_bat');
  const yetToBat = card.batting.filter((row) => row.status.kind === 'yet_to_bat').map((row) => row.name);
  const tableClass = 'w-full border-separate border-spacing-0 text-[15px] leading-[1.3]';

  return (
    <>
      <div className="flex flex-col gap-3 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
        <table className={tableClass}>
          <TableHead columns={['Batting', 'R', 'B', 'SR']} />
          <tbody>
            {batted.map((row) => (
              <tr key={row.name}>
                <th scope="row" className={`${CELL} text-left font-semibold`}>
                  {row.name}
                  <br />
                  <span className="text-[14px] font-normal text-muted">
                    {row.status.kind === 'out' ? row.status.text : 'not out'}
                  </span>
                </th>
                <td className={`${NUM} font-bold`}>{row.runs}</td>
                <td className={NUM}>{row.balls}</td>
                <td className={NUM}>{row.strikeRate?.toFixed(1)}</td>
              </tr>
            ))}
            <tr>
              <th scope="row" className={`${CELL} text-left font-semibold`}>
                Extras
              </th>
              <td className={`${NUM} font-bold`}>{card.extras}</td>
              <td className={NUM} />
              <td className={NUM} />
            </tr>
            <tr>
              <th scope="row" className={`${CELL} text-left font-bold`}>
                Total, {card.total.oversDisplay} ov
              </th>
              <td className={`${NUM} font-bold`}>
                {card.total.runs}/{card.total.wickets}
              </td>
              <td className={NUM} />
              <td className={`${NUM} font-bold`}>{card.total.runRate.toFixed(2)}</td>
            </tr>
          </tbody>
        </table>

        {yetToBat.length > 0 && (
          <p className="m-0 text-[14px] text-muted">
            <span className="font-semibold">Yet to bat:</span> {yetToBat.join(', ')}
          </p>
        )}
      </div>

      <div className="lg:flex lg:min-h-0 lg:flex-col lg:gap-3 lg:border-0 lg:border-l lg:border-solid lg:border-line">
        <table className={`${tableClass} lg:ml-6 lg:w-[calc(100%-24px)] lg:flex-none`}>
          <TableHead columns={['Bowling', 'O', 'R', 'W']} />
          <tbody>
            {card.bowling.map((row) => (
              <tr key={row.name}>
                <th scope="row" className={`${CELL} text-left font-semibold`}>
                  {row.name}
                </th>
                <td className={`${NUM} font-bold`}>{row.oversDisplay.replace(/\.0$/, '')}</td>
                <td className={NUM}>{row.runsConceded}</td>
                <td className={NUM}>{row.wickets}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {isLaptop && <Commentary balls={tab.balls} />}
      </div>
    </>
  );
}

function tabLabel(tab: InningsTab<BallMessage>): string {
  const name = shortTeamName(tab.battingTeam.name);
  if (tab.balls.length === 0) return name;
  const { runs, wickets } = computeScorecard(tab.balls);
  return `${name} ${runs}/${wickets}`;
}

export function ScorecardPage() {
  const live = useLiveMatch(MATCH_ID);
  // Follows the innings in progress until a tap pins one, for that round only.
  const [chosen, setChosen] = useState<{ round: number | undefined; innings: 1 | 2 } | null>(null);
  const shownRound = live.allRoundBalls[0]?.round;

  const tabs = deriveInningsTabs(live.allRoundBalls, DEMO_MATCH_CONFIG.teamA, DEMO_MATCH_CONFIG.teamB);
  const latest = tabs[1].balls.length > 0 ? 2 : 1;
  const selected = tabs[(chosen && chosen.round === shownRound ? chosen.innings : latest) - 1]!;

  return (
    <MatchPage title="Scorecard" live={live} wide>
      <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-side-5 pb-3.5 pt-3 lg:overflow-hidden lg:pb-0">
        <div role="tablist" aria-label="Innings" className="grid flex-none grid-cols-2 gap-1 rounded-btn bg-soft p-1 lg:w-[420px]">
          {tabs.map((tab) => {
            const isSelected = tab === selected;
            return (
              <button
                key={tab.innings}
                type="button"
                role="tab"
                id={`innings-tab-${tab.innings}`}
                aria-selected={isSelected}
                aria-controls="innings-panel"
                onClick={() => setChosen({ round: shownRound, innings: tab.innings })}
                className={`h-11 rounded-[9px] border-0 font-bold ${isSelected ? 'bg-ink text-white' : 'bg-transparent text-ink'}`}
              >
                {tabLabel(tab)}
              </button>
            );
          })}
        </div>

        <div role="tabpanel" id="innings-panel" aria-labelledby={`innings-tab-${selected.innings}`} className={`flex flex-col gap-3 ${selected.balls.length > 0 ? 'lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)] lg:gap-6' : ''}`}>
          {selected.balls.length > 0 ? (
            <InningsCard tab={selected} />
          ) : (
            <p className="m-0 py-10 text-center text-muted">
              {selected.innings === 2 ? 'Innings 2 hasn’t started yet' : 'Waiting for the first ball…'}
            </p>
          )}
        </div>
      </main>
    </MatchPage>
  );
}
