import { DEMO_MATCH_CONFIG } from '../../../shared/roster.js';

/** The match's own name: it doesn't change with who is batting. */
export const TEAMS = `${DEMO_MATCH_CONFIG.teamA.name} v ${DEMO_MATCH_CONFIG.teamB.name}`;

/** "Kochi Tides chasing 169", or "Jaipur batting" in the first innings. */
export function headline(live: { innings: number | null; target: number | null; battingTeamName: string | null }): string {
  return live.innings === 2 && live.target !== null ? `${live.battingTeamName} chasing ${live.target}` : `${live.battingTeamName} batting`;
}

/** "0-5" (the contract's value) -> "0–5" (as the design shows it). */
export function bucketLabel(bucket: string): string {
  return bucket.replace('-', '–');
}

/** "Kochi Tides" -> "Kochi", for headers and tabs with little room. */
export function shortTeamName(name: string): string {
  return name.split(' ')[0] ?? name;
}

export function pluralize(count: number, singular: string, plural: string = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
