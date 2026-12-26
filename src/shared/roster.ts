export interface TeamRoster {
  name: string;
  battingOrder: string[];
  /** In bowling order. Four overs each at most, so 20 overs need at least five. */
  bowlers: string[];
}

export const JAIPUR: TeamRoster = {
  name: 'Jaipur',
  battingOrder: [
    'R. Shah', 'A. Verma', 'K. Iyer', 'M. Joshi', 'N. Rawat',
    'D. Solanki', 'P. Nair', 'T. Singh', 'L. Das', 'S. Bhati', 'H. Rao',
  ],
  bowlers: ['D. Solanki', 'P. Nair', 'T. Singh', 'L. Das', 'S. Bhati', 'H. Rao'],
};

export const KOCHI: TeamRoster = {
  name: 'Kochi Tides',
  battingOrder: [
    'V. Menon', 'J. Paul', 'D. Kurup', 'A. Pillai', 'R. Menon',
    'S. Krishnan', 'B. Nambiar', 'C. Varma', 'G. Thomas', 'I. Mathew', 'O. Jacob',
  ],
  bowlers: ['B. Nambiar', 'C. Varma', 'G. Thomas', 'I. Mathew', 'O. Jacob', 'S. Krishnan'],
};

export const DEMO_MATCH_CONFIG = {
  matchId: 'demo',
  oversLimit: 20,
  teamA: JAIPUR,
  teamB: KOCHI,
};

/**
 * Which team a player belongs to. Needed because which team is *batting*
 * alternates every round (the reducer swaps `battingTeam`/`bowlingTeam` on
 * each new round) but `matches.teamA`/`teamB` are fixed labels set once at
 * creation -- so "who's chasing" is resolved from the roster, not the DB row.
 */
export function teamNameForPlayer(playerName: string, teamA: TeamRoster, teamB: TeamRoster): string | null {
  if (teamA.battingOrder.includes(playerName)) return teamA.name;
  if (teamB.battingOrder.includes(playerName)) return teamB.name;
  return null;
}
