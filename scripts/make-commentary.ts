import 'dotenv/config';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { gist, problemWithLine } from '../src/server/commentary/check-line.js';
import { OUTCOMES, type Outcome } from '../src/server/commentary/outcomes.js';

/**
 * A one-off: asks Gemini for commentary lines (four requests, since one for
 * everything stops after the first list), keeps the raw answer, and writes
 * the ones that pass every check to a file for a person to read. Good ones
 * are then moved into src/server/commentary/lines.ts by hand.
 *
 *   tsx scripts/make-commentary.ts <raw-file> <out-file>    asks only if <raw-file> doesn't exist yet
 */
const TARGET: Record<Outcome, number> = { dot: 40, one: 40, two: 25, three: 15, four: 35, six: 30, wide: 25, no_ball: 15, bowled: 15, caught: 15, lbw: 15, run_out: 15, stumped: 15 };
const MODEL = process.env.COMMENTARY_LINES_MODEL ?? 'gemini-3.6-flash';

/** Asked together: a long list fills up on its own, short ones go together. */
const GROUPS: Outcome[][] = [['dot', 'one'], ['two', 'three', 'four'], ['six', 'wide', 'no_ball'], ['bowled', 'caught', 'lbw', 'run_out', 'stumped']];
const wanted = (o: Outcome) => Math.ceil(TARGET[o] * 1.6);

const prompt = (group: Outcome[]) => `Write short, lively lines of live cricket commentary, as templates that a program fills in.

Blanks: {bowler} = who bowled. {batter} = who faced the ball. {out} = the player who is out. {runs} = the runs as a number.
- Lines for dot, one, two, three, four, six, wide and no_ball must contain {batter}. Most should also contain {bowler}.
- Lines for bowled, caught, lbw, run_out and stumped must contain {out} and never {batter}. Most should also contain {bowler}, but run_out lines should not credit the bowler.
- Use each blank at most once in a line. {runs} is optional, never in dot or wicket lines, and must be followed by "runs" (or by "run" for one, wide and no_ball).

The program knows ONLY: the bowler, the batter, the runs, and the kind of ball or wicket. So a line must never say or hint at anything else:
- no shot types or how the ball was hit (no drive, pull, edge, defended, timed, smashed, missed, beaten)
- no direction, field position, gap or fielder; no speed, length, line, spin, swing or bounce
- no crowd, noise, weather, pitch, stadium, umpire signals, reviews or replays; no "free hit"; not why it was a no-ball
- nothing about before or after: no "another", "again", "finally", "still", "first", "next", "over", "pressure", "momentum"
- no judgements (no good, poor, lovely, costly, tidy, easy), no effort or intent (no steals, races, tries, wants), no moods, no "he", "she", "his" or "her"
- no digits and no number words, except that a four may say "four", a six "six", a one "single", a two "two", a three "three"
- no names other than the blanks

What it may do: talk about the duel between the two players, the score, the scoreboard, the total, the scorebook, who wins the ball, who has to walk off. Sound like a person on the radio, not a database. Natural British English, 25 to 90 characters, ending in "." or "!".

Every line must have its own idea and sentence shape. Swapping "takes" for "collects", or "off" for "from", is NOT a new line and will be thrown away. Do not start more than a third of the lines in a list with a blank.

Examples of the variety wanted:
dot: "Nothing doing for {batter} as {bowler} wins that one." / "The scoreboard stays exactly where it was. {bowler} to {batter}."
one: "Just the single to {batter}, and the total ticks along." / "{bowler} keeps {batter} down to a single."
four: "Four! {bowler} can only add it to the figures as {batter} finds the rope." / "Boundary for {batter}, and the scorers are busy!"
six: "Six! {batter} takes on {bowler} and gets the maximum!"
wide: "Too wide from {bowler}, and {batter} is gifted an extra."
bowled: "Bowled! {bowler} gets through {out} and the stumps are broken!"
run_out: "Run out! It is a long walk back for {out}."

Write this many for each: ${group.map((o) => `${o}: ${wanted(o)}`).join(', ')}. Fill every list.`;

/** The answer's text, wherever the response keeps it. */
function findJson(value: unknown): Partial<Record<Outcome, string[]>> | null {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && OUTCOMES.some((o) => Array.isArray(parsed[o])) ? parsed : null;
    } catch {
      return null;
    }
  }
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      const found = findJson(child);
      if (found) return found;
    }
  }
  return null;
}

async function ask(group: Outcome[]): Promise<unknown> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not set');
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    signal: AbortSignal.timeout(170_000),
    body: JSON.stringify({
      model: MODEL,
      input: prompt(group),
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: { type: 'object', properties: Object.fromEntries(group.map((o) => [o, { type: 'array', items: { type: 'string' }, minItems: wanted(o) }])), required: group },
      },
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Gemini: HTTP ${res.status} ${text.slice(0, 400)}`);
  return JSON.parse(text);
}

const [rawFile, outFile] = process.argv.slice(2);
if (!rawFile || !outFile) throw new Error('Usage: tsx scripts/make-commentary.ts <raw-file> <out-file>');
if (!existsSync(rawFile)) {
  const answers = await Promise.all(GROUPS.map(ask));
  mkdirSync(dirname(rawFile), { recursive: true });
  writeFileSync(rawFile, JSON.stringify(answers));
}
const raw = Object.assign({}, ...(JSON.parse(readFileSync(rawFile, 'utf8')) as unknown[]).map(findJson)) as Partial<Record<Outcome, string[]>>;

const seen = new Set<string>();
const kept = {} as Record<Outcome, string[]>;
for (const outcome of OUTCOMES) {
  kept[outcome] = [];
  for (const line of raw[outcome] ?? []) {
    const key = `${outcome} ${gist(line)}`;
    const problem = seen.has(key) ? 'says the same as an earlier line' : problemWithLine(line, outcome);
    if (problem) console.log(`  dropped ${outcome}: ${line}  <- ${problem}`);
    else if (kept[outcome].length < TARGET[outcome]) {
      seen.add(key);
      kept[outcome].push(line);
    }
  }
}
for (const o of OUTCOMES) console.log(`${o}: ${kept[o].length} of ${TARGET[o]} (asked for and got ${raw[o]?.length ?? 0})`);
console.log('total', Object.values(kept).flat().length);
writeFileSync(outFile, `${JSON.stringify(kept, null, 2)}\n`);
