import { problemWithWords } from '../commentary/check-line.js';
import { count, oversText, type Fact } from './highlights.js';

const EVERYWHERE = `
  a an the of in on at to for from off with by and as was were is are had has have did that this these those it its there which what while
  came come comes made make makes brought bring brings gave give gives went innings side team total score scores scored just only so more than most best much many
  here got get gets saw see add adds added adding put
`;

/** Every word a sentence about each kind may use, besides the names and numbers we sent. Anything not listed is refused. */
const WORDS: Record<Fact['kind'], Set<string>> = {
  top_score: words(`top top-scored top-scorer top-scoring topscored scorer highest leading led lead way runs run ball balls bat batting batter batters faced facing hit knock contribution contributed contributing stay stayed not out unbeaten undefeated remained remaining staying no one who end finished finishing ended ending shared shares joint anyone else effort front stood did work biggest largest needed needing took taking`),
  best_bowling: words(`figures bowling bowler bowlers bowled ball attack spell led lead leading pick way took taking take claimed claiming claim wicket wickets finished finishing ended ending returned returning conceded conceding conceding giving away fewest runs run over overs shared joint economical tightest leaked leaking allowed allowing among effort work across cost return`),
  last_overs: words(`last final closing overs over runs run end ending finish finished finishing worth late collected piled scoring yielded stretch produced arrived flowed`),
  big_over: words(`over overs runs run biggest highest-scoring highest scoring expensive costliest yielded worth produced collected single bowled bowling conceded conceding cost largest richest productive joint shared`),
  stand: words(`stand partnership together best biggest highest largest between runs run shared pair wicket combined combining worth batting batted joined joining built building top produced collected duo`),
  quick_wickets: words(`wicket wickets fell fall falling lost losing lose space within inside spell quick quickly succession ball balls batters went tumbled gone short all`),
};

function words(own: string): Set<string> {
  return new Set(`${EVERYWHERE} ${own}`.split(/\s+/).filter(Boolean));
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The numbers we sent, only in wording that says what they are. */
function phrases(fact: Fact): string[] {
  // A bare number stands for the runs, so nothing after it may make it something else.
  const runs = 'runs' in fact ? `${count(fact.runs, 'run')}|(?<!overs? )${fact.runs}(?! ?-?(balls?|overs?|wickets?|fours?|sixe?s?|not|minutes?)\\b)` : '';
  switch (fact.kind) {
    case 'top_score': {
      const balls = `(${count(fact.balls, 'ball')}|${fact.balls}(?! ?-?\\w))`;
      return [`${fact.runs}( runs?)? (off|from|in) (just |only )?${balls}`, `(off|from|in) (just |only )?${balls}`, count(fact.balls, 'ball'), `${fact.balls}-ball`, runs];
    }
    case 'best_bowling': {
      const overs = count(oversText(fact.legalBalls), 'over');
      return [`${fact.wickets}(/| for )${fact.runs}`, count(fact.wickets, 'wicket'), overs, runs];
    }
    case 'last_overs':
      return ['(three|3) overs', runs];
    case 'big_over':
      return [`over ${fact.over}`, `${fact.over}(st|nd|rd|th) over`, runs];
    case 'stand':
      return [`${fact.runs}-run`, runs];
    case 'quick_wickets':
      return ['(three|3) wickets', `${fact.wickets}(?= (fell|went|in)\\b)`, count(fact.balls, 'ball'), `${fact.balls}-ball`];
  }
}

const NAMES = (fact: Fact): string[] => (fact.kind === 'stand' ? fact.names : 'name' in fact ? [fact.name] : []);

/**
 * Why the AI's sentence can't be used, or null if it's fine. Works like
 * problemWithFresh: names and numbers we sent come out first, and what's left
 * may hold no digit, no name, and no word that isn't listed for this kind.
 */
export function problemWithSummary(line: string, fact: Fact): string | null {
  if (line !== line.trim() || line.length < 15 || line.length > 110) return 'wrong length';
  if (!/[.!]$/.test(line)) return 'must end in . or !';

  const take = (text: string, pattern: string) => text.replace(new RegExp(`(?<![\\w./-])(${pattern})(?![\\w/]|\\.\\d)`, 'gi'), '_');
  let rest = line.replace(/[’]/g, "'");
  for (const name of NAMES(fact)) {
    if (!rest.includes(name)) return `must name ${name}`;
    rest = rest.replaceAll(name, '_');
  }
  if (fact.kind === 'big_over') rest = rest.replaceAll(fact.bowler, '_');
  for (const team of [fact.team, fact.team.split(' ')[0]!]) rest = rest.replace(new RegExp(`\\b${escape(team)}\\b`, 'g'), '_');
  for (const pattern of phrases(fact)) rest = take(rest, pattern);

  if (/\d/.test(rest)) return 'a number we did not give, or used for the wrong thing';
  if (/[^A-Za-z_ .,!;:'-]/.test(rest)) return 'odd character';
  if (fact.kind === 'top_score' && !fact.notOut && /\b(not out|unbeaten|undefeated|remain\w*|stay(ed|ing|s)?)\b/i.test(rest)) return 'says not out, but was out';
  if (fact.kind === 'best_bowling' && (fact.wickets === 0) !== /\b(fewest|economical|tightest)\b/i.test(rest)) return 'mixes up most wickets and fewest runs';
  if (fact.kind === 'last_overs' && !/\b(last|final|closing) _/i.test(rest)) return 'does not say the last three overs';
  if ('shared' in fact && fact.shared && !/\b(shared?s?|joint)\b/i.test(rest)) return 'does not say it was shared';
  if ('shared' in fact && !fact.shared && /\b(shared?s?|joint)\b/i.test(rest)) return 'says it was shared';

  const allowed = WORDS[fact.kind];
  const problem = problemWithWords(rest, allowed);
  if (problem) return problem;
  for (const word of rest.replaceAll('_', ' ').toLowerCase().match(/[a-z'-]+/g) ?? []) {
    const bare = word.replace(/^['-]+|('s|['-]+)$/g, '');
    if (bare && !allowed.has(bare)) return `"${bare}" is not on the list of safe words`;
  }
  return null;
}
