export interface TeamRoster {
  name: string;
  battingOrder: string[];
  bowlers: string[];
}

export const JAIPUR: TeamRoster = {
  name: 'Jaipur',
  battingOrder: [
    'R. Shah', 'A. Verma', 'K. Iyer', 'M. Joshi', 'N. Rawat',
    'D. Solanki', 'P. Nair', 'T. Singh', 'L. Das', 'S. Bhati', 'H. Rao',
  ],
  bowlers: ['D. Solanki', 'P. Nair', 'T. Singh'],
};

export const KOCHI: TeamRoster = {
  name: 'Kochi Tides',
  battingOrder: [
    'V. Menon', 'J. Paul', 'D. Kurup', 'A. Pillai', 'R. Menon',
    'S. Krishnan', 'B. Nambiar', 'C. Varma', 'G. Thomas', 'I. Mathew', 'O. Jacob',
  ],
  bowlers: ['B. Nambiar', 'C. Varma', 'G. Thomas'],
};

export const DEMO_MATCH_CONFIG = {
  matchId: 'demo',
  oversLimit: 20,
  teamA: JAIPUR,
  teamB: KOCHI,
};
