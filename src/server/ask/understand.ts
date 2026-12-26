import type { MatchConfig } from '../../shared/reducer.js';
import type { Lookup, Question } from './lookups.js';

/** What a question turned out to be about, before anything is looked up. */
export type Understood = Question | { refuse: 'weather' | 'not_in_data' | 'unknown_player' };

/** Lower case words, without accents, nuktas (ज़ = ज), punctuation or a trailing 's. */
export function wordsOf(question: string): string[] {
  return question
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u093c\u200b-\u200d]/g, '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/['’]/g, '')
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

// ---------------------------------------------------------------- players

/** Surnames in Hindi, and usual other spellings. वर्मा is both Verma and Varma. */
const SURNAME_ALIASES: Record<string, string[]> = {
  शाह: ['shah'], वर्मा: ['verma', 'varma'], अय्यर: ['iyer'], अइयर: ['iyer'], जोशी: ['joshi'], रावत: ['rawat'], सोलंकी: ['solanki'], नायर: ['nair'], सिंह: ['singh'], दास: ['das'], भाटी: ['bhati'], राव: ['rao'],
  मेनन: ['menon'], पॉल: ['paul'], कुरुप: ['kurup'], पिल्लई: ['pillai'], कृष्णन: ['krishnan'], नंबियार: ['nambiar'], नाम्बियार: ['nambiar'], थॉमस: ['thomas'], मैथ्यू: ['mathew'], जैकब: ['jacob'],
  mathews: ['mathew'], matthew: ['mathew'], pillay: ['pillai'], aiyer: ['iyer'], ayyar: ['iyer'],
};
const ALIASES = new Map(Object.entries(SURNAME_ALIASES).map(([k, v]) => [wordsOf(k)[0]!, v]));

/** One letter added, dropped, changed, or two swapped. */
function oneSlip(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

const surname = (name: string) => name.replace(/^\S+ /, '').toLowerCase();

/** Players of this match named in the question, and where their names are. Only ever names from the roster. */
export function findPlayers(words: string[], config: MatchConfig): { players: string[]; used: Set<number> } {
  const roster = [...config.teamA.battingOrder, ...config.teamB.battingOrder];
  const surnames = new Set(roster.map(surname));
  const players = new Set<string>();
  const used = new Set<number>();
  words.forEach((word, i) => {
    let hits = surnames.has(word) ? [word] : (ALIASES.get(word) ?? []);
    if (hits.length === 0 && word.length >= 5 && !KNOWN.has(word)) hits = [...surnames].filter((s) => s.length >= 5 && oneSlip(word, s));
    if (hits.length === 0) return;
    let named = roster.filter((name) => hits.includes(surname(name)));
    const initial = words[i - 1];
    if (initial?.length === 1 && named.some((n) => n[0]!.toLowerCase() === initial)) {
      named = named.filter((n) => n[0]!.toLowerCase() === initial);
      used.add(i - 1);
    }
    used.add(i);
    for (const name of named) players.add(name);
  });
  return { players: [...players], used };
}

export function findTeam(words: string[], config: MatchConfig): string | null {
  const hindi: Record<string, string> = { जयपुर: 'jaipur', कोच्चि: 'kochi', कोचि: 'kochi' };
  const said = words.map((w) => hindi[w] ?? w);
  const named = [config.teamA.name, config.teamB.name].filter((name) => said.includes(name.split(' ')[0]!.toLowerCase()));
  return named.length === 1 ? named[0]! : null;
}

const INNINGS = '(?:innings?|paari|pari|पारी)';
const TEAM = '(?:jaipur|kochi(?: tides)?|जयपुर|कोच्चि|कोचि)';
const said = (words: string[]) => PHRASES.reduce((text, [phrase, word]) => text.replace(phrase, word), ` ${words.join(' ')} `);

/** Which innings a best over, partnership or economical bowler is asked for. "Jaipur's bowlers" bowl in the other side's innings; "the Jaipur innings" is their own. */
export function findInnings(lookup: Lookup, words: string[]): Pick<Question, 'innings' | 'teamBowls'> {
  const text = said(words);
  const innings = text.includes(' firstinnings ') ? 1 : text.includes(' secondinnings ') ? 2 : null;
  const batting = new RegExp(` ${TEAM}(?: ki| ke| ka| की)? ${INNINGS} | ${INNINGS} (?:of|by) ${TEAM} | against ${TEAM} | ${TEAM} (?:ke|के) (?:khilaf|खिलाफ) `).test(text);
  const bowling = lookup === 'economical_bowler' || text.trim().split(' ').some((w) => WORD_CONCEPT.get(w) === 'BOWLER');
  return { innings, teamBowls: bowling && !batting };
}
export const ABOUT_ONE_INNINGS: Lookup[] = ['best_over', 'biggest_over', 'best_partnership', 'economical_bowler'];

const ORDINALS: Record<string, number> = { first: 1, pehla: 1, pehle: 1, pahla: 1, पहला: 1, पहले: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, one: 1, two: 2, three: 3, five: 5, ten: 10 };

/** The only number a lookup uses, always read from the question by us. Null if there isn't exactly one. */
export function findNumber(words: string[]): number | null {
  const found = words.map((w) => (/^\d{1,3}(st|nd|rd|th)?$/.test(w) ? parseInt(w, 10) : ORDINALS[w])).filter((n): n is number => n !== undefined);
  return found.length === 1 ? found[0]! : null;
}

// ---------------------------------------------------------------- words

const CONCEPTS = {
  SCORE: 'score scores skor total स्कोर',
  RUN: 'run runs scored रन रनों रंस',
  WICKET: 'wicket wickets wkt wkts विकेट विकेटें विकेटों',
  LAST: 'last latest recent recently akhri aakhri akhiri aakhiri pichla pichhla pichle pichhle pichli आखिरी आखरी पिछला पिछले पिछली',
  THIS: 'this इस',
  BEST: 'best top highest most leading leader sabse badhiya सबसे बेस्ट टॉप',
  BIG: 'biggest largest bada badi bade बड़ा बड़ी बड़े',
  EXPENSIVE: 'expensive costliest mehnga mehenga mahanga mehanga mahnga महंगा महँगा',
  FEW: 'fewest least lowest kam कम',
  ECONOMICAL: 'economical tightest cheapest kifayati kanjoos sasta किफायती कंजूस सस्ता',
  BATTER: 'scorer batter batters batsman batsmen ballebaaz ballebaz बल्लेबाज बल्लेबाजों',
  BOWLER: 'bowler bowlers bowling bowled bowls gendbaaz gendbaz bowlar गेंदबाज गेंदबाजी बॉलर बोलर बॉलिंग',
  BATTING: 'batting bat bats ballebaazi ballebazi crease khel बल्लेबाजी बैटिंग क्रीज खेल',
  WIDE: 'wide wides वाइड',
  NOBALL: 'noball noballs नोबॉल',
  EXTRA: 'extra extras एक्स्ट्रा',
  FOUR: 'four fours 4s chauka chauke chouka chouke chowka chowke चौका चौके चौकों',
  SIX: 'six sixes 6s chhakka chakka chhakke chakke chhake chake छक्का छक्के छक्कों',
  BOUNDARY: 'boundary boundaries बाउंड्री',
  OVER: 'over overs ओवर ओवरों',
  BALL: 'ball balls gend गेंद गेंदें गेंदों बॉल',
  LEFT: 'left remaining remain baki baaki bache bacha bachi बाकी बचे बचा बची',
  TARGET: 'target lakshya टारगेट लक्ष्य',
  NEED: 'need needs needed require required chahiye chahie chaiye चाहिए',
  CHASE: 'winning wins won win jeet jeeta jeeti jeete ahead aage जीत जीता जीती',
  WILL: 'will would jeetega jeetegi jeetenge going banega banegi जीतेगा जीतेगी जीतेंगे',
  RUNRATE: 'runrate rr crr rrr रनरेट',
  STRIKERATE: 'strikerate स्ट्राइकरेट',
  OUT: 'out dismissed आउट',
  FIRSTINNINGS: 'firstinnings',
  SECONDINNINGS: 'secondinnings',
  YETTOBAT: 'yettobat',
  PARTNERSHIP: 'partnership partnerships stand saajhedari sajhedari sajhedaari saajhedaari साझेदारी पार्टनरशिप',
  PLAYING: 'teams team playing vs टीम टीमें',
  WEATHER: 'rain rains raining rainy weather forecast baarish barish mausam बारिश मौसम',
  STAR: 'kohli virat dhoni rohit bumrah sachin tendulkar hardik jadeja gill pant ashwin warner stokes babar sehwag ganguly dravid कोहली विराट धोनी रोहित बुमराह सचिन',
} as const;
type Concept = keyof typeof CONCEPTS;

const FILLER = new Set(
  wordsOf(`a an the of in on at to by for from has have had are was were be been do does did doing with so far what whats who whos whom which how many much
    tell me please show give say now currently current right today tonight match game it they he she his her their and i can you know let us get gets got make made makes hit hits hitting take takes taken took taker takers fall fallen fell conceded given bowl hai there more side innings till until yet still
    kya kaun kon kaunsa kisne kiska kiski kiske kitna kitne kitni kaise kab ka ki ke ko ne se mein me par pe hai hain ho hua hue hui raha rahe rahi tha the thi gaya gaye gayi liya liye li diya diye banaya banaye bana bane maara maare mara mare laga lage lagi lagaya lagaye abhi ab tak aaj is iss us mere bhai batao bata btao do na yaar zyada jyada jyaada accha acha achha kar karta wala wale wali gira gire ek sa si kis kaunsi konsa konsi achhi acchi achi
    क्या कौन कौनसा किसने किसका किसकी किसके कितना कितने कितनी कैसे कब का की के को ने से में पर है हैं हो हुआ हुए हुई रहा रहे रही था थे थी गया गए गये गई लिया लिए लिये ली दिया दिए बनाया बनाए बनाये बने मारा मारे लगा लगे लगी लगाए लगाये अभी अब तक आज बताओ बताइए बता ज्यादा अच्छा अच्छी कर मैच गिरा गिरे सा सी से किस एक वाला वाली वाले कौनसी`),
);

const WORD_CONCEPT = new Map<string, Concept>(
  (Object.entries(CONCEPTS) as [Concept, string][]).flatMap(([concept, words]) => wordsOf(words).map((w) => [w, concept] as [string, Concept])),
);
const KNOWN = new Set([...WORD_CONCEPT.keys(), ...FILLER, ...Object.keys(ORDINALS)]);

/** Said as several words, understood as one. */
const PHRASES: [RegExp, string][] = [
  [/ no balls? /g, ' noball '],
  [/ नो (बॉल|बाल) /g, ' नोबॉल '],
  [/ (run|रन) (rate|रेट) /g, ' runrate '],
  [/ (strike|स्ट्राइक) (rate|रेट) /g, ' strikerate '],
  [/ (first|1st|pehli|pahli|पहली) (innings?|inning|paari|pari|पारी) /g, ' firstinnings '],
  [/ (second|2nd|doosri|dusri|दूसरी) (innings?|inning|paari|pari|पारी) /g, ' secondinnings '],
  [/ innings? (1|one) (?!overs? )/g, ' firstinnings '],
  [/ innings? (2|two) (?!overs? )/g, ' secondinnings '],
  [/ (batted|batting|bat) first /g, ' firstinnings '],
  // Who bowled most is another question, so this word is left strange.
  [/ (most|highest|maximum|sabse (?:zyada|jyada|jyaada)|सबसे ज्यादा) (overs?|ओवर|ओवरों) /g, ' mostovers '],
  [/ (highest|most) scoring over /g, ' biggest over '],
  // Low is good for an economy rate. "Highest economy" stays strange.
  [/ (?:best|lowest|sabse (?:achhi|acchi|achi|accha|acha|achha|kam)|सबसे (?:अच्छी|कम)) (?:bowling )?(?:economy|इकॉनमी|इकोनॉमी)(?: rate| रेट)? /g, ' economical '],
  [/ (?:economy|इकॉनमी|इकोनॉमी)(?: rate| रेट)? (?:sabse (?:achhi|acchi|achi|kam)|सबसे (?:अच्छी|कम)) /g, ' economical '],
  [/ (yet|left|still|remaining) to bat /g, ' yettobat '],
];

const EITHER_INNINGS: Concept[] = ['THIS', 'FIRSTINNINGS', 'SECONDINNINGS'];

/** Which words mean which lookup. `needs`: one from every group. Anything not listed, beyond filler, means it isn't this one. */
const RULES: { lookup: Lookup; needs: Concept[][]; may?: Concept[]; number?: 'must' | 'may' }[] = [
  { lookup: 'yet_to_bat', needs: [['YETTOBAT']], may: ['BATTER'] },
  { lookup: 'strike_rate', needs: [['STRIKERATE']] },
  { lookup: 'run_rate', needs: [['RUNRATE']], may: ['NEED', 'THIS'] },
  { lookup: 'best_partnership', needs: [['BIG', 'BEST'], ['PARTNERSHIP']], may: ['RUN', 'BATTER', ...EITHER_INNINGS] },
  { lookup: 'best_over', needs: [['FEW'], ['OVER']], may: ['BEST', 'RUN', 'BOWLER', 'EXPENSIVE', ...EITHER_INNINGS] },
  { lookup: 'best_over', needs: [['ECONOMICAL'], ['OVER']], may: ['BEST', 'BOWLER', ...EITHER_INNINGS] },
  { lookup: 'best_over', needs: [['BEST'], ['OVER']], may: ['BOWLER', ...EITHER_INNINGS] },
  { lookup: 'biggest_over', needs: [['BIG', 'EXPENSIVE'], ['OVER']], may: ['BEST', 'RUN', 'BOWLER', ...EITHER_INNINGS] },
  { lookup: 'biggest_over', needs: [['BEST'], ['OVER'], ['RUN']], may: ['BOWLER', ...EITHER_INNINGS] },
  { lookup: 'economical_bowler', needs: [['ECONOMICAL']], may: ['BEST', 'BOWLER', ...EITHER_INNINGS] },
  { lookup: 'economical_bowler', needs: [['FEW'], ['BOWLER'], ['RUN']], may: ['BEST', ...EITHER_INNINGS] },
  { lookup: 'partnership', needs: [['PARTNERSHIP']], may: ['RUN', 'THIS'] },
  { lookup: 'runs_in_over', needs: [['OVER']], may: ['RUN', 'WICKET', 'SCORE'], number: 'must' },
  { lookup: 'last_overs', needs: [['LAST'], ['OVER']], may: ['RUN', 'WICKET', 'SCORE'], number: 'may' },
  { lookup: 'overs_left', needs: [['OVER', 'BALL'], ['LEFT']], may: ['THIS'] },
  { lookup: 'this_over', needs: [['THIS'], ['OVER']], may: ['RUN', 'WICKET'] },
  { lookup: 'last_wicket', needs: [['LAST'], ['WICKET', 'OUT']], may: ['OUT', 'WICKET', 'BOWLER', 'BATTER'] },
  { lookup: 'best_bowler', needs: [['BEST'], ['BOWLER', 'WICKET']], may: ['BOWLER', 'WICKET'] },
  { lookup: 'top_scorer', needs: [['BEST'], ['BATTER', 'RUN', 'SCORE', 'BATTING']], may: ['BATTER', 'RUN', 'SCORE', 'BATTING'] },
  { lookup: 'fours', needs: [['BEST'], ['FOUR']] },
  { lookup: 'sixes', needs: [['BEST'], ['SIX']] },
  { lookup: 'target', needs: [['TARGET']], may: ['RUN', 'SCORE'] },
  { lookup: 'chase', needs: [['NEED', 'CHASE']], may: ['RUN', 'BALL', 'LEFT', 'PLAYING', 'NEED', 'CHASE'] },
  { lookup: 'wides', needs: [['WIDE']], may: ['BALL', 'EXTRA'] },
  { lookup: 'no_balls', needs: [['NOBALL']], may: ['EXTRA'] },
  { lookup: 'extras', needs: [['EXTRA']], may: ['RUN'] },
  { lookup: 'boundaries', needs: [['BOUNDARY']] },
  { lookup: 'boundaries', needs: [['FOUR'], ['SIX']] },
  { lookup: 'fours', needs: [['FOUR']] },
  { lookup: 'sixes', needs: [['SIX']] },
  { lookup: 'first_innings', needs: [['FIRSTINNINGS']], may: ['SCORE', 'RUN', 'PLAYING'] },
  { lookup: 'wickets', needs: [['WICKET']], may: ['OUT'] },
  { lookup: 'at_crease', needs: [['BATTING']], may: ['BATTER'] },
  { lookup: 'current_bowler', needs: [['BOWLER']], may: ['THIS'] },
  { lookup: 'score', needs: [['SCORE', 'RUN']], may: ['SCORE', 'RUN'] },
  { lookup: 'teams', needs: [['PLAYING']] },
];

/** With a player named, these words choose between how they batted, bowled and got out. */
const PLAYER_RULES: typeof RULES = [
  { lookup: 'strike_rate', needs: [['STRIKERATE']] },
  { lookup: 'how_out', needs: [['OUT']] },
  { lookup: 'player_bowling', needs: [['WICKET', 'BOWLER', 'OVER']], may: ['WICKET', 'BOWLER', 'OVER', 'RUN'] },
  { lookup: 'player_batting', needs: [['RUN', 'SCORE', 'FOUR', 'SIX', 'BATTING', 'BALL']], may: ['RUN', 'SCORE', 'FOUR', 'SIX', 'BATTING', 'BALL'] },
];

function match(rules: typeof RULES, concepts: Set<Concept>, hasNumber: boolean): Lookup | null {
  const rule = rules.find(
    ({ needs, may = [], number }) =>
      (number === 'may' || (number === 'must') === hasNumber) &&
      needs.every((group) => group.some((c) => concepts.has(c))) &&
      [...concepts].every((c) => may.includes(c) || needs.some((group) => group.includes(c))),
  );
  return rule?.lookup ?? null;
}

/**
 * The common questions, in English, Hindi and Hinglish, with no AI. Every
 * word has to be one we know: a single strange one ("not", "yesterday")
 * could change the meaning, so then it's null and the AI has a go.
 */
export function understand(question: string, config: MatchConfig): Understood | null {
  const words = said(wordsOf(question)).trim().split(/\s+/);
  const concepts = new Set(words.map((w) => WORD_CONCEPT.get(w)).filter((c): c is Concept => c !== undefined));
  if (concepts.has('WEATHER')) return { refuse: 'weather' };

  const { players, used } = findPlayers(words, config);
  const team = findTeam(words, config);
  const teamWords = new Set(wordsOf(`${config.teamA.name} ${config.teamB.name} जयपुर कोच्चि कोचि`));
  const number = findNumber(words);
  const strange = words.some((w, i) => !used.has(i) && !KNOWN.has(w) && !teamWords.has(w) && !/^\d+(st|nd|rd|th)?$/.test(w));
  if (strange) return null;

  if (concepts.has('STAR')) return { refuse: 'unknown_player' };
  if (concepts.has('WILL') && [...concepts].every((c) => ['WILL', 'CHASE', 'PLAYING', 'THIS'].includes(c))) return { refuse: 'not_in_data' };
  const numbers = words.filter((w) => /^\d+(st|nd|rd|th)?$/.test(w) || Object.hasOwn(ORDINALS, w)).length;
  if (numbers > 1 || (numbers === 1 && number === null)) return null;

  const lookup = players.length > 0 ? match(PLAYER_RULES, concepts, numbers === 1) : match(RULES, concepts, numbers === 1);
  // A strike rate belongs to a player, and we were given none.
  if (lookup === null || (lookup === 'strike_rate' && players.length === 0)) return null;
  // Only the score is kept apart by team; "how many wides" gives both anyway.
  if (team && !['score', 'wickets', 'wides', 'no_balls', 'extras', 'fours', 'sixes', 'chase', 'yet_to_bat', 'target', 'run_rate', ...ABOUT_ONE_INNINGS].includes(lookup)) return null;
  return { lookup, players, team, number, ...(ABOUT_ONE_INNINGS.includes(lookup) ? findInnings(lookup, wordsOf(question)) : {}) };
}
