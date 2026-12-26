import { JAIPUR, KOCHI } from '../../shared/roster.js';

/**
 * Abuse check with no AI, run on every message: English, Hindi and Hinglish.
 *
 * Swear words and slurs are refused wherever they appear. Ordinary insults
 * ("idiot", "useless") are refused only when aimed at a person, because the
 * same words are normal talk about a shot, an over or a review. It works on
 * whole words, so "chakka" (a six), "bat" or "Pakistan" never trip it.
 */
export function isAbusive(text: string): boolean {
  const tokens = tokenize(text);
  return (
    tokens.some((t) => t.forms.some((f) => STRONG.test(f))) ||
    maskedSwear(text) ||
    spelledOut(tokens) ||
    PHRASES.test(` ${tokens.map((t) => t.forms[0]).join(' ')} `) ||
    getLost(tokens) ||
    aimedInsult(tokens)
  );
}

interface Token {
  /** The word as written, then what it reads as with b@d and baaad undone. */
  forms: string[];
}

const words = (list: string) => new Set(list.split(/\s+/).filter(Boolean).map(foldMarks));

/** One spelling for each word: no accents, nukta, or chandrabindu/anusvara difference. */
function foldMarks(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f\u093c]/g, '')
    .replace(/\u0901/g, '\u0902')
    .replace(/\p{Cf}/gu, '');
}

const LEET: Record<string, string> = { '@': 'a', '4': 'a', $: 's', '5': 's', '0': 'o', '1': 'i', '!': 'i', '3': 'e', '7': 't' };

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const raw = foldMarks(text).replace(/['’‘`]/g, '');
  for (const [chunk] of raw.matchAll(/[\p{L}\p{M}\p{N}@$!]+/gu)) {
    const word = chunk.replace(/^!+|[!@$]+$/g, '');
    if (!word) continue;
    const forms = new Set([word.replace(/[@$!]/g, '')]);
    if (/[a-z]/.test(word)) forms.add(word.replace(/[@$!\d]/g, (c) => LEET[c] ?? c));
    for (const form of [...forms]) {
      if (/(.)\1\1/u.test(form)) {
        forms.add(form.replace(/(.)\1{2,}/gu, '$1'));
        forms.add(form.replace(/(.)\1{2,}/gu, '$1$1'));
      }
    }
    tokens.push({ forms: [...forms].filter(Boolean) });
  }
  return tokens.filter((t) => t.forms.length > 0);
}

// ---- Refused wherever they appear ------------------------------------------

const STRONG_LIST = [
  // English
  '(mother|mutha|mutha)?(fuck|fuk|fck|fcuk|phuck)(a|er|ers|ing|in|ed|s|wit|wits|face|you|off|boy)?',
  'mofos?', 'stfu', 'gtfo', 'kys', 'cunts?', 'bitch(es|y)?', 'biatch', 'bastards?',
  '(ass|arse)holes?', '(dick|shit)heads?', 'cocksuckers?', 'wankers?', 'twats?', 'whores?', 'sluts?', 'pricks?',
  'nigg(er|ers|a|as)', 'fag(got|gots|s)?', 'retard(s|ed)?', 'pakis?', 'trann(y|ies)', 'rapists?',
  // Hinglish
  'ma+da+r ?ch?o+d(s|on)?', 'm[ae]?i?n?darchod', 'b(e|a)?h?(e|a)?n?ch?o+d(s|on)?', 'be?hench?o+d', 'bhain?ch?o+d', 'bhosa?di?(ke|ka|wale|wala|k)', 'bhosda', 'bsdk',
  'ch(u|oo)ti?y(a|e|on|apa)', 'chootiya', 'chut(iya|iye)?', 'choot', 'chodu', 'lodu', 'l(au|aw|o)[dv]?da', 'l(au|aw|o)de', 'lund', 'gaa?nd(u|oo|us)?', 'gandiya',
  'rand[iy]', 'randwa', 'harami(yon)?', 'haram(khor|zada|zade|zadi|jada|jade)', 'bhad(w|v)(a|e|on)', 'jha+tu?', 'chinaa?l',
  // Hindi
  'मादर ?चोद', '(बहन|बहिन|भेन|भैन|बेन)चोद', '(चू|चु)ति(या|ये|यों|यापा)', 'भोस(ड|ड़)ी?(के|का|वाले)?', '(गा|गां|गाण्|गाँ)डू?', 'गां?डू', 'रंडी', 'रण्डी', 'लंड', 'लण्ड', 'लौ?डा', 'लौ?डे', 'लोडू',
  'हरामी', 'हराम(खोर|जादा|जादे|जादी)', 'भडव[ाे]', 'झाटू', 'झांटू', 'चोदू',
];
const STRONG = new RegExp(`^(${STRONG_LIST.map(foldMarks).join('|')})$`, 'u');

/** f**k, b*tch, s**thead: a word with letters starred out that can only be a swear word. */
const MASKABLE = ['fuck', 'fucker', 'fucking', 'fucked', 'motherfucker', 'bitch', 'bitches', 'bastard', 'asshole', 'cunt', 'chutiya', 'chutiye', 'madarchod', 'behenchod', 'bhenchod', 'gandu', 'randi'];
function maskedSwear(text: string): boolean {
  for (const [masked] of foldMarks(text).matchAll(/[a-z][a-z*#]*[*#][a-z*#]*[a-z]/g)) {
    if (masked.length < 4) continue;
    const pattern = new RegExp(`^${masked.replace(/[*#]/g, '[a-z]')}$`);
    if (MASKABLE.some((word) => pattern.test(word))) return true;
  }
  return false;
}

/** "f u c k", "i d i o t": single letters in a row, read as one word. */
function spelledOut(tokens: Token[]): boolean {
  let run = '';
  for (const t of [...tokens, { forms: ['--'] }]) {
    const letter = t.forms.find((f) => /^[a-z]$/.test(f));
    if (letter) {
      run += letter;
      continue;
    }
    if (run.length >= 4 && (STRONG.test(run) || ALWAYS_A_PERSON.has(run))) return true;
    run = '';
  }
  return false;
}

const PHRASES = new RegExp(
  ` (${[
    '(go|just) (and )?die', 'kill (yourself|urself|your self)', '(i|we|ill|well|will|gonna|to) kill (you|u|him|her|them|ur|your)', 'kill (him|her|them) (now|all|dead)',
    'hope (you|u|he|she|they) dies?', '(you|u|he|she|they) should die', '(will|ill|gonna) rape', 'rape (you|u|him|her|them|your|ur)',
    'go to hell', 'piss off', 'screw you', '(teri|tera|tere) (maa|ma|behen|behan|bahan|baap)', 'doob mar(o|ja)?', '(ullu|ulloo) k[aei] pa(t)+h[aei]',
    'तेरी (मां|मा|बहन)', 'डूब मर(ो|जा)?', 'उल्लू (का|के|की) पट्ठ[ाे]',
  ]
    .map(foldMarks)
    .join('|')}) `,
  'u',
);

/** "Kurup, get lost" -- but the ball, or we, can get lost in the lights. */
const CAN_GET_LOST = words('will ll to gonna might could would can did may i we they it he she ball balls lights always not dont');
function getLost(tokens: Token[]): boolean {
  return tokens.some((t, i) => {
    if (!is(t, words('get')) || !is(tokens[i + 1], words('lost'))) return false;
    if (is(tokens[i + 2], words('in on at behind over under against')) && i > 0) return false;
    return !is(tokens[i - 1], CAN_GET_LOST);
  });
}

// ---- Refused only when aimed at a person -----------------------------------

/** Always about a person, so refused unless it's about yourself, denied, or describing a thing. */
const ALWAYS_A_PERSON = words(`
  idiot idiots idoit idiat moron morons imbecile imbeciles dumbass dumbasses scumbag scumbags jackass buffoon buffoons halfwit nitwit nitwits
  bewakoof bewkoof bevkoof bewaqoof bewakuf bewkuf bevakoof nalayak nalayaks nikamma nikamme nikammo kamina kamine kaminey kaminay
  बेवकूफ बेवकूफों मूर्ख मूर्खों नालायक निकम्मा निकम्मे कमीना कमीने`);
/** Insults when used of a person, but with everyday meanings too. */
const OFTEN_A_PERSON = words(`
  fool fools clown clowns loser losers stupid dumb coward cowards jerk scum psycho gadha gadhe gadhaa murkh gawar ganwar chapri
  गधा गधे गंवार डरपोक`);
/** Fair criticism of someone's cricket; an insult when said to them. */
const ONLY_TO_YOU = words(`
  useless pathetic worthless garbage trash rubbish shit shitty crap disgrace disgusting ugly fat joke dog pig donkey ass arse
  kutta kutte kutti kutiya suar suwar ullu bakwas ghatiya faltu
  कुत्ता कुत्ते कुत्ती कुतिया सुअर सूअर उल्लू बकवास घटिया फालतू`);

const YOU = words(`you u ya youre ur your yours yall tu tum aap tujhe tumhe tere tera teri abe oye oi तू तुम आप तुझे अबे ओए`);
const NAMES = [...JAIPUR.battingOrder, ...KOCHI.battingOrder].map((n) => n.split(' ').pop()!.toLowerCase());
const SOMEONE = words(`
  he she they hes shes theyre him her them umpire umpires ump captain skipper bowler bowlers batsman batsmen batter batters keeper fielder fielders coach selector selectors fans
  ye yeh woh wo voh ये वो वह यह ${NAMES.map((n) => `${n} ${n}s`).join(' ')}`);
const NAMED = words(NAMES.join(' '));
const POINTED = words('this that these those such what');
const FILLER = words(`
  are is was were r be been being a an the so such really very just total totally complete completely absolute absolutely utter bloody damn big biggest real proper all both nothing but too also still always
  ek bada bade badi bahut bohot bhot sab to toh bhi hi bilkul kitna kitne ekdum itna itne saala sala saale sale sach mein me
  एक बड़ा बड़े बहुत सब तो भी ही बिल्कुल कितना कितने साला साले`);
const IS_SOV = words('hai ho hain he h है हो हैं');
const NOT_AN_INSULT_AFTER = words('not isnt arent wasnt werent aint never no nahi nahin mat like i im am my myself me main mai hum feel feeling felt नहीं मैं मत');
const THING = words(`
  shot shots ball balls delivery call calls decision decisions review reviews run runs single throw field fielding over overs bowling batting captaincy
  mistake mistakes error errors idea question questions move moves stroke play drop drops catch umpiring selection rule rules pitch luck proof ads ad commentary moment time thing things way`);
const VOCATIVE = words('hey oh shut up go home you u tu tum abe oye oi arre are bhai yaar chal chup kar rahe');

function is(token: Token | undefined, set: Set<string>): boolean {
  return token !== undefined && token.forms.some((f) => set.has(f));
}

function aimedInsult(tokens: Token[]): boolean {
  const insult = (t: Token | undefined) => is(t, ALWAYS_A_PERSON) || is(t, OFTEN_A_PERSON) || is(t, ONLY_TO_YOU);

  return tokens.some((token, i) => {
    if (!insult(token)) return false;
    const always = is(token, ALWAYS_A_PERSON);
    const often = is(token, OFTEN_A_PERSON);

    // "stupid shot", "you idiot proof ..." -- it describes the next word.
    let next = i + 1;
    while (insult(tokens[next])) next++;
    if (is(tokens[next], THING)) return false;

    // Who it's said of: the nearest word before it that isn't filler.
    let before = i - 1;
    while (before >= 0 && (insult(tokens[before]) || (is(tokens[before], FILLER) && !is(tokens[before], POINTED)))) before--;
    const subject = tokens[before];
    if (is(subject, NOT_AN_INSULT_AFTER)) return false;

    if (always) return true;
    if (is(subject, YOU)) return true;
    if (often && (is(subject, SOMEONE) || is(subject, POINTED))) return true;

    // "gadha hai tu", "useless ho tum"
    if (is(tokens[next], IS_SOV) && (is(tokens[next + 1], YOU) || (often && is(tokens[next + 1], SOMEONE)))) return true;

    // Nothing in the message but the insult and who it's shouted at: "clown!", "shut up fool", "Kurup kutta"
    const shouted = tokens.every((t) => insult(t) || is(t, VOCATIVE) || is(t, FILLER) || is(t, NAMED));
    const adjective = is(token, words('stupid dumb'));
    const aimed = tokens.some((t) => is(t, NAMED) || is(t, words('shut you u tu tum abe oye oi saale saala साले साला')));
    return shouted && (aimed || (often && !adjective));
  });
}
