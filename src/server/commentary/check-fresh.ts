import { problemWithLine } from './check-line.js';
import { LINES } from './lines.js';
import type { Outcome } from './outcomes.js';

/** Everything Gemini is told: this ball and the score after it, never anything about a fan. */
export interface FreshFacts {
  outcome: Outcome;
  bowler: string;
  /** Who faced it, and for a wicket who is out. */
  batter: string;
  team: string;
  runs: number;
  wickets: number;
  overs: string;
}

/** Ordinary words a sentence may open with. Any other opening word could be a name nobody gave us. */
const OPENERS = new Set(
  [...Object.values(LINES).flat(), 'After Out Gone Six Wicket Bowled Caught Stumped Run LBW Timber Boom Bang That This What And With It The A An Off Over For Up Here There Now Maximum Down Goes Another So Just Oh']
    .join(' ')
    .replace(/\{\w+\}/g, ' ')
    .toLowerCase()
    .match(/[a-z]+/g)!,
);

const KINDS: Partial<Record<Outcome, RegExp>> = {
  bowled: /\bbowled\b/i,
  caught: /\bcaught\b/i,
  lbw: /\blbw\b|\bleg before\b/i,
  run_out: /\brun[ -]out\b/i,
  stumped: /\bstumped\b/i,
};

/**
 * Why a fresh line can't be used, or null if it's fine. The names and the
 * score are taken out first, only where they match exactly; whatever is left
 * goes through the same check as the ready-made lines, so any other digit or
 * capitalised word is something Gemini made up.
 */
export function problemWithFresh(line: string, facts: FreshFacts): string | null {
  const isWicket = facts.outcome in KINDS;
  const { runs, wickets, overs } = facts;
  // "142/4" must not match inside "1142/45".
  const exact = (text: string) => new RegExp(`(?<![\\w./-])${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/-]|\\.\\d)`, 'g');
  const template = line
    .replace(/’/g, "'")
    .replace(exact(facts.batter), isWicket ? '{out}' : '{batter}')
    .replace(exact(facts.bowler), '{bowler}')
    .replace(exact(facts.team), '_')
    .replace(exact(facts.team.split(' ')[0]!), '_')
    .replace(exact(`${runs}/${wickets}`), '_')
    .replace(exact(`${runs} for ${wickets}`), '_')
    .replace(exact(`${overs} overs`), '_')
    .replace(exact(overs), '_');

  if (facts.outcome === 'run_out' && template.includes('{bowler}')) return 'credits the bowler with a run out';
  for (const [kind, words] of Object.entries(KINDS)) {
    if (kind !== facts.outcome && words.test(template)) return `says ${kind}, but it was ${facts.outcome}`;
  }
  if (!isWicket && /\b(wicket|dismiss\w*|departs?|walks? (off|back))\b/i.test(template)) return 'says someone is out';
  if (isWicket && /\bnot out\b|\bsurviv/i.test(template)) return 'says nobody is out';
  for (const [, opener] of template.matchAll(/(?:^|[.!?:]\s*)([A-Z][A-Za-z]*)/g)) {
    if (!OPENERS.has(opener!.toLowerCase())) return `"${opener}" could be a name we did not give`;
  }
  // Fair here, though not in a ready-made line: a side reaching or standing at its score, and a bowler striking.
  const rest = template.replace(/^_/, 'The _').replace(/\b(reach(es|ing)?|stands? at) (?=_)/g, 'at ').replace(/\{bowler\} strikes\b/g, '{bowler} gets it');
  return problemWithLine(rest, facts.outcome);
}
