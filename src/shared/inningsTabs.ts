import { teamNameForPlayer, type TeamRoster } from './roster.js';

export interface InningsTab<B> {
  innings: 1 | 2;
  battingTeam: TeamRoster;
  bowlingTeam: TeamRoster;
  balls: B[];
}

/**
 * The Scorecard's two tabs, in the order the teams actually batted: resolved
 * from who faced the first ball of an innings, never by assuming teamA bats
 * first. Before any ball, falls back to teamA first.
 */
export function deriveInningsTabs<B extends { seq: number; innings: number; batsman: string }>(
  roundBalls: B[],
  teamA: TeamRoster,
  teamB: TeamRoster,
): [InningsTab<B>, InningsTab<B>] {
  const ordered = [...roundBalls].sort((a, b) => a.seq - b.seq);
  const first = ordered.filter((b) => b.innings === 1);
  const second = ordered.filter((b) => b.innings === 2);

  const teamOf = (ball: B | undefined) => (ball ? teamNameForPlayer(ball.batsman, teamA, teamB) : null);
  const firstName = teamOf(first[0]);
  const secondName = teamOf(second[0]);
  const teamBFirst = firstName !== null ? firstName === teamB.name : secondName === teamA.name;
  const [battedFirst, battedSecond] = teamBFirst ? [teamB, teamA] : [teamA, teamB];

  return [
    { innings: 1, battingTeam: battedFirst, bowlingTeam: battedSecond, balls: first },
    { innings: 2, battingTeam: battedSecond, bowlingTeam: battedFirst, balls: second },
  ];
}
