import { problemWithLine } from './check-line.js';
import { LINES } from './lines.js';
import type { Outcome } from './outcomes.js';

/** One true thing beyond the ball itself, that a line may mention. */
export type Extra =
  | { kind: 'none' }
  | { kind: 'score'; team: string; runs: number; wickets: number }
  | { kind: 'batter'; runs: number; balls: number }
  | { kind: 'bowler'; wickets: number; runs: number }
  | { kind: 'needed'; team: string; runs: number; balls: number };

/** Gemini is told this ball and one of the extras, never anything about a fan. */
export interface FreshFacts {
  outcome: Outcome;
  bowler: string;
  /** Who faced it, and for a wicket who is out. */
  batter: string;
  extras: Extra[];
}

/** Ordinary words a sentence may open with. Any other opening word could be a name nobody gave us. */
const OPENERS = new Set(
  [...Object.values(LINES).flat(), 'After Out Gone Six Wicket Bowled Caught Stumped Run LBW Timber Boom Bang That This What And With It The A An Off Over For Up Here There Now Maximum Down Goes Another So Just Oh Farewell Goodbye Yes Hey Wow Folks Well Say Write Mark Put Add Make Sharpen Scorers Pencils Curtains Trouble Drama Hold Take Time Not Off Back Clean Bye Hello Ink Look See Listen Can How Who Why You All Pure Sheer Only When While Still Talk Call Cue Count Let Get Got Give Scorekeepers Scorekeeper Listeners Folks Everyone Ladies Friends Grab Start End']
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
 * Every word a fresh line may use, besides the names and numbers we sent. A
 * list of what's allowed, not of what isn't: Gemini will always find a new way
 * to claim something nobody saw, and a word missing here only costs one line.
 */
const VOCABULARY = new Set([
  ...OPENERS,
  ...`
  i we you your us our who what how when while still yet more most much many some any each every both even again also too indeed really truly simply
  hey hello listen folks everyone everybody listeners ladies gentlemen friends dear there's that's it's here's let's don't can't won't isn't
  scorer scorers scorekeeper scorekeepers pencil pencils pen pens ink write writing written note jot read reads reading tell call calling hold hats hat ready keep keeping page line lines
  be been being is are was were am do did done have having had will would can could must may
  get gets getting got gone go goes going give gives giving gave take takes taking took make makes making made put puts bring brings bringing brought add adds adding hit hits hitting strike strikes struck
  move moves moving moved reach reaches reaching march marches marching tick ticks ticking climb climbs climbing trim trims trimming cut cuts cutting help helps helped stay stays staying remain remains remaining sit sits sitting stand stands standing rise rises slip slips slipping fall falls fell slide slides drop drops dropping
  batter batters
  leave leaves leaving left depart departs departed departing walk walks walking exit exits farewell goodbye bye end ends ended ending finish finished over final finally say says said word
  out dismissed dismisses dismissal removes removed claims claimed claiming scalp strikes trapped castled timber stumped caught bowled lbw run wicket wickets figures return returns
  task sum equation drama trouble blow story chapter show duel battle contest job done question answer answers reply round win wins won winning lose loses lost
  runs ball balls board total scoreboard scorebook book number numbers half dozen six sixes maximum boundary now just already moment news next up down on along away back off from into onto with without against after before between
  `.split(/\s+/).filter(Boolean),
]);

const NEEDING = /\b(need(s|ed|ing)?|required?|requires|to win|to get|chase|target|equation)\b/i;

/**
 * Why a fresh line can't be used, or null if it's fine. The names and the
 * numbers we sent are taken out first, only where they match exactly and in
 * wording that says what they are; whatever is left goes through the same
 * check as the ready-made lines, so any other digit or capitalised word is
 * something Gemini made up.
 */
export function problemWithFresh(line: string, facts: FreshFacts, extra: Extra): string | null {
  const isWicket = facts.outcome in KINDS;
  // "142/4" must not match inside "1142/45".
  const exact = (text: string) => new RegExp(`(?<![\\w./-])${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/-]|\\.\\d)`, 'g');
  const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

  const sent: string[] = [];
  if (extra.kind === 'score') sent.push(`${extra.runs}/${extra.wickets}`, `${extra.runs} for ${extra.wickets}`);
  if (extra.kind === 'bowler') sent.push(`${extra.wickets} for ${extra.runs}`, `${extra.wickets}/${extra.runs}`, count(extra.wickets, 'wicket'));
  if (extra.kind === 'batter' || extra.kind === 'needed') {
    const [r, b] = [count(extra.runs, 'run'), count(extra.balls, 'ball')];
    for (const x of [r, String(extra.runs)]) for (const y of [b, String(extra.balls)]) {
      sent.push(`${x} off ${y}`, `${x} from ${y}`);
      if (extra.kind === 'needed') sent.push(`${x} needed off ${y}`, `${x} needed from ${y}`);
    }
    sent.push(r, String(extra.runs));
  }
  if ('team' in extra) sent.push(extra.team, extra.team.split(' ')[0]!);

  let template = line
    .replace(/’/g, "'")
    .replace(exact(facts.batter), isWicket ? '{out}' : '{batter}')
    .replace(exact(facts.bowler), '{bowler}');
  // Longest first, so "41 off 27" goes before "41".
  for (const text of sent.sort((a, b) => b.length - a.length)) template = template.replace(exact(text), '_');

  // A number has to be used for what it is.
  if (NEEDING.test(template) && extra.kind !== 'needed') return 'talks about a chase we did not mention';
  if (extra.kind === 'needed' && /\d/.test(line) && !NEEDING.test(line)) return "does not say it's the runs needed";
  if (facts.outcome === 'run_out') {
    if (template.includes('{bowler}')) return 'credits the bowler with a run out';
    if (!/\brun[ -]out\b/i.test(template)) return 'does not say run out';
  }
  for (const [kind, words] of Object.entries(KINDS)) {
    if (kind !== facts.outcome && words.test(template)) return `says ${kind}, but it was ${facts.outcome}`;
  }
  if (!isWicket && /\b(wicket|dismiss\w*|departs?|walks? (off|back))\b/i.test(template)) return 'says someone is out';
  if (isWicket && /\bnot out\b|\bsurviv/i.test(template)) return 'says nobody is out';
  for (const [, opener] of template.matchAll(/(?:^|[.!?:]\s*)([A-Z][A-Za-z]*)/g)) {
    if (!OPENERS.has(opener!.toLowerCase())) return `"${opener}" could be a name we did not give`;
  }
  if (/\b(decision|verdict) (stay|stand|remain|hold)/i.test(template)) return 'suggests a review, which we know nothing about';
  if (isWicket && extra.kind === 'batter' && /\b(reach|mov|climb|march)/i.test(template)) return 'gives a run to the batter who is out';
  // Fair here, though not in a ready-made line: a side or player reaching a number we sent, a bowler striking, a chase we mentioned.
  let rest = template
    .replace(/^_/, 'The _')
    .replace(/\b(reach(es|ing)?|(stand|sit)s? at|(slip|slide|fall|drop)s?( down)? to|innings of|knock of|stay of) (?=_)/g, 'at ')
    .replace(/\{bowler\} strikes\b/g, '{bowler} gets it')
    .replace(/\b(leaves|leaving) (?=[_{])/g, 'makes ')
    .replace(facts.outcome === 'six' ? /\bhits?( a)? six\b/gi : /$^/, 'gets six')
    .replace(/\?/g, '.');
  if (extra.kind === 'needed') rest = rest.replace(new RegExp(NEEDING, 'gi'), '_').replace(/\b(still|left)\b/g, '_');
  const problem = problemWithLine(rest, facts.outcome);
  if (problem) return problem;
  for (const word of rest.replace(/\{\w+\}/g, ' ').toLowerCase().match(/[a-z']+/g) ?? []) {
    if (!VOCABULARY.has(word.replace(/^'+|'s?$/g, '')) && !VOCABULARY.has(word)) return `"${word}" is not on the list of safe words`;
  }
  return null;
}
