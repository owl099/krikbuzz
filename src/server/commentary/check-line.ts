import type { Outcome } from './outcomes.js';

const JOINING_WORDS = new Set('a an the is are it its that this there to of off from by for and as in on at with has have be been so but no _'.split(' '));

/** What a line says once blanks and joining words are gone: two lines with the same key are one line reworded. */
export function gist(line: string): string {
  const words = line.replace(/\{\w+\}/g, ' ').toLowerCase().replace(/'s\b/g, '').match(/[a-z]+/g) ?? [];
  return [...new Set(words.filter((w) => !JOINING_WORDS.has(w)))].sort().join(' ');
}

/**
 * A commentary line may only say what our data holds. We know who bowled,
 * who faced, who is out, the runs, and the kind of ball or wicket -- not the
 * shot, where the ball went, how fast it was, who fielded it, or how anyone
 * is playing. Returns why a line is unusable, or null if it's fine.
 */
export function problemWithLine(line: string, outcome: Outcome): string | null {
  if (line !== line.trim() || line.length < 15 || line.length > 110) return 'wrong length';
  if (!/[.!]$/.test(line)) return 'must end in . or !';
  if (!/^[A-Z{]/.test(line)) return 'must start with a capital or a name';

  const blanks = [...line.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]!);
  const unknown = blanks.find((b) => !['bowler', 'batter', 'out', 'runs'].includes(b));
  if (unknown !== undefined) return `unknown blank {${unknown}}`;
  if (new Set(blanks).size !== blanks.length) return 'blank used twice';
  const rest = line.replace(/\{\w+\}/g, '_');
  if (/[{}]/.test(rest)) return 'stray brace';
  if (/\d/.test(rest)) return 'digit';
  if (/[^A-Za-z_ .,!;:'’-]/.test(rest)) return 'odd character';

  const isWicket = WICKETS.has(outcome);
  if (isWicket ? !blanks.includes('out') : !blanks.includes('batter')) return `must name ${isWicket ? '{out}' : '{batter}'}`;
  if (isWicket && blanks.includes('batter')) return '{batter} in a wicket line';
  if (!isWicket && blanks.includes('out')) return '{out} without a wicket';
  if (blanks.includes('runs') && (isWicket || outcome === 'dot')) return '{runs} where there are none';
  // {runs} is filled with a number, so the noun after it has to agree.
  const single = outcome === 'one' || outcome === 'wide' || outcome === 'no_ball';
  if (single ? /\{runs\} (?!run\b|extra\b)/.test(line) : /\{runs\} (?!runs\b)/.test(line)) return '{runs} must be followed by "run" or "runs"';

  // Runs come 'off {bowler}', which we know; 'off stump' or 'off the edge' we don't.
  // A wide or no-ball is an extra: it goes to the total, not to the batter.
  if (single && outcome !== 'one' && /\{batter\} (gets|gains|takes|collects|receives|picks up|scores|is awarded)|runs? (goes )?(to|for) \{batter\}/.test(line)) return 'gives the batter an extra';

  const text = line.replace(/\boff (the bowling of )?\{bowler\}/g, '_').replace(/\{\w+\}/g, '_');
  return problemWithWords(outcome === 'stumped' ? text.replace('out of the ground', '_') : text, new Set(ALLOWED[outcome]));
}

/** The part every line shares, commentary or innings summary. In `text` the names and numbers we gave are already "_"; `allowed` are words true here though not elsewhere. */
export function problemWithWords(text: string, allowed: ReadonlySet<string>): string | null {
  if (FLIGHT.test(text)) return 'says how the ball travelled';
  if (SEEN_ONLY.test(text)) return 'says something only a person watching could know';
  for (const word of text.toLowerCase().replace(/[’]/g, "'").match(/[a-z']+/g) ?? []) {
    const bare = word.replace(/'s$/, '');
    if ((UNKNOWABLE.has(word) || UNKNOWABLE.has(bare)) && !allowed.has(bare)) return `"${bare}" isn't in our data`;
  }
  // A capital in mid-sentence would be a name we didn't supply.
  if (/[a-z_,;:] [A-Z][a-z]/.test(text)) return 'a name we did not give';
  return null;
}

/** How high, far, fast or hard the ball went is never stored; nor is a ball that gives a run something that "does not count". */
const FLIGHT = /\b(up it goes|in the air|all the way (to|for)|sends? it|out of the (playing area|ground)|clears|reach|rattl|shatter|smash|destr|disarray|knocks?|flash|jiffy|blink|launch|hoist|heav(es|ed|ing)|tonk|belts|bludgeon|dispatch|muscl|whack|wallop|bash|clobber|slams?\b|slamm|deposit|disappear|rocket|thunder|crack(s|ed|ing)?\b|skie[sd]|lifts?\b|lifted|upstairs|orbit|sky\b|creams|murder|crunch|not count|without a stroke|none to)/i;

/** Mistakes, looking for the ball, feelings and reactions: someone would have had to see them. */
const SEEN_ONLY = /\b(mistake|error|blunder|misjudg|lapse|careless|search|hunt|looks?\b|looking|stares?|glare|cheer|clap|laugh|smil|grin|frown|enjoy|party|rethink|relie[fv]|stunn|shock|disbelie|despair|confus|fool|deceiv|lured?\b|tempt|bamboozl|surpris|celebrat|delight|joy|proud|pride|sad|heartbr|pain|shak|nerv|wander|in style|with ease|trick|outsmart|outfox|outwit)/i;

const WICKETS = new Set<Outcome>(['bowled', 'caught', 'lbw', 'run_out', 'stumped']);

/** True by definition for that outcome, though not for others. */
const ALLOWED: Partial<Record<Outcome, string[]>> = {
  one: ['one', 'single'],
  two: ['two', 'couple', 'pair', 'twice'],
  three: ['three', 'thrice'],
  four: ['four', 'boundary', 'rope', 'ropes'],
  six: ['six', 'maximum', 'boundary', 'rope', 'ropes'],
  wide: ['one', 'wide', 'umpire', 'extra'],
  no_ball: ['one', 'umpire', 'extra'],
  bowled: ['stumps', 'stump', 'bails', 'timber', 'through'],
  caught: ['catch', 'catches', 'held', 'hands'],
  lbw: ['pads', 'pad', 'leg', 'umpire', 'front', 'finger', 'plumb'],
  run_out: ['short', 'crease', 'ground'],
  stumped: ['crease', 'ground', 'keeper', 'bails', 'stumps', 'gloves'],
};

const UNKNOWABLE = new Set(
  `
  one two three four five six seven eight nine ten zero first second third fourth fifth sixth once twice thrice double hat-trick single couple pair maximum hundred fifty century half-century milestone
  drive drives driven drove cut cuts pull pulls pulled sweep sweeps swept reverse hook hooks hooked flick flicks flicked glance glances loft lofts lofted slog slogs edge edges edged snick nick nicks inside outside defend defends defended defence defensive
  push pushes pushed punch punches punched tap taps tapped nudge nudges nudged block blocks blocked leaves left alone work works worked steer steers steered guide guides guided dab dabs chip chips chipped scoop clip clips clipped whip smash smashes smashed hammer hammered blast blasted crash crashes thump thumps thumped
  swing swings swung miss misses missed beaten beats beat timing timed time middle middled clean cleanly sweet sweetly power powerful powerfully crisp crisply elegant classy stylish confident solid solidly firm firmly soft softly hard gentle gently towering huge massive big biggest monster flat
  cover covers point leg off on-side offside mid midwicket mid-wicket long long-on long-off square straight fine slip slips gully deep ground gap gaps field fielder fielders fielding fielded infield outfield inner ring region side behind front past over-the-top turf grass stands stand seats tier row air rope ropes boundary
  yorker bouncer length full fuller short shorter good slower quick quicker fast faster pace pacy spin spins spinning swinging seam seams turn turns turning bounce bounces bounced googly doosra carrom cutter delivery's drift dip line tight wide-ish stump stumps bails timber pad pads crease
  crowd crowds fans roar roars roared cheer cheers cheering applause noise stadium spectators weather rain sun wind pitch surface wicketkeeper keeper gloves umpire umpires finger review reviewed appeal appeals drs replay free hit captain team teams side's dugout catch catches held diving dive brilliant stunning spectacular
  he she his her him hers himself herself they'll
  another again finally still yet next last previous earlier early late later start started already continues continue continuing pressure momentum chase target win winning lead partnership innings match game over overs strike strikes form set settled rhythm
  smart sharp clever patient careful cautious risky lazy tired nervous frustrated angry happy delighted smiles celebrates celebration
  throw throws thrown direct mix-up mixup confusion hesitation overthrow overstep oversteps overstepped overstepping foot height waist beamer
  plumb through
  stop stops stopped safe safely cheap cheaply cold dead room charges charging strays stray errs racing races soaring soars sails sailing flies flying powers more watchful watchfully watches watching closely quiet quietly care shot shots offers waits pass passes defense signaled appelation
  comfortable comfortably easy easily effortless lovely beautiful superb great perfect magnificent wonderful poor bad terrible costly expensive tidy accurate wayward loose disciplined tempting deserved well important crucial vital key big much-needed needed
  close narrow narrowly almost nearly tries trying attempts attempt wanted wants hopes hoping plan plans rushing rushes sprint sprints dash dashes dashing jog jogs stroll strolls hurry hurries scampers scamper steals steal quickly slowly
  `
    .split(/\s+/)
    .filter(Boolean),
);
