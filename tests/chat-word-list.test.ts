import { describe, expect, it } from 'vitest';
import { isAbusive } from '../src/server/chat/word-list.js';

const ABUSE = [
  // simple insults at a person
  'you are an idiot', 'You are an IDIOT!!', "you're an idiot", 'ur an idiot', 'u r dumb', 'you idiot', 'idiot', 'you are such a clown', 'you are so stupid',
  'Kurup is an idiot', 'Menon, you clown', 'he is a moron', 'What an idiot', 'this idiot dropped it again', 'shut up fool', 'umpire is a clown',
  'Kurup you are useless, get lost', 'Kurup get lost', 'you are pathetic', 'you are a joke', 'you were garbage today', 'you are a stupid bowler',
  // swearing, slurs, threats
  'fuck you', 'what the fuck', 'motherfucker', 'you bastard', 'son of a bitch', 'kill yourself', 'I will kill you', 'hope you die', 'go to hell', 'go die',
  // dodging the list
  'you are an id1ot', 'you are an idiooooot', 'f u c k you', 'f**k off', 'b*tch', 'you b@stard', 'a$$hole', 'fuuuuck you', 'i.d.i.o.t', 'you are an i\u200bdiot', 'ＦＵＣＫ you',
  // Hinglish
  'tu bewakoof hai', 'tum gadhe ho', 'Kurup gadha hai', 'bewakoof hai tu', 'abe chutiya', 'madarchod', 'behenchod kya kar raha hai', 'bhosdike', 'saale kutte', 'tu kutta hai', 'teri maa ki', 'gandu', 'harami umpire', 'ullu ka pattha', 'nalayak captain',
  // Hindi
  'तू बेवकूफ है', 'तुम गधे हो', 'चूतिया', 'मादरचोद', 'कुरुप मूर्ख है', 'हरामी', 'तेरी माँ की', 'तू कुत्ता है', 'साला हरामखोर', 'भोसड़ी के',
];

const FINE = [
  'What an idiotic shot', 'what a stupid shot', 'stupid shot, Kurup', 'that was a dumb decision', 'you played a stupid shot', 'what an idiot shot',
  'kill it, Menon', 'Kill it!!', 'come on!', 'smash them Menon', 'destroy this bowling', 'murder that bowling attack', 'he killed that ball', 'killer yorker', 'this over will kill us',
  'the pitch is garbage', 'this umpiring is pathetic', 'DRS is a joke', 'that review was useless', 'Kurup has been poor today', 'rubbish over', 'what a joke',
  'you are not an idiot', "I'm an idiot, I picked 0-5", 'I am so stupid for picking 11+', 'you are an absolute legend', 'you beauty', 'your team is on fire',
  "don't let the slower ball fool you", 'the ball will get lost in the crowd', 'balls get lost in these lights', 'he hit that so hard it got lost',
  'Noooo. Not now!', '27 off 21, still our game', 'Menon just needs to stay till the 19th', 'Kurup has found his range at last', 'kick ass Kochi', 'pass it to the keeper',
  'Pakistan tour next', 'chink in his technique', 'cocky shot but it worked', 'Shitole is my surname', 'assist from Das', 'bat first bowl first', '4 4 6 W', 'W W W', 'a b c d e f',
  'chakka! kya shot', 'chakka maar', 'kya bewakoofi bhara shot', 'gaya ye match', 'bahut badhiya', 'maar daala', 'aaj tu kamaal hai', 'rand is falling', 'mast ball thi', 'ye kutta ground pe kaise aaya',
  'छक्का मार', 'क्या शॉट है', 'बहुत बढ़िया', 'आज तो जीत पक्की', 'गांव से देख रहा हूं', '🔥🔥🔥', '👏', '50 up for Menon', 'just 1 more', '100%!!!',
];

describe('chat word list', () => {
  it.each(ABUSE)('refuses: %s', (text) => expect(isAbusive(text)).toBe(true));
  it.each(FINE)('allows: %s', (text) => expect(isAbusive(text)).toBe(false));

  it('stays fast on a hostile 300-character message', () => {
    const start = performance.now();
    for (const text of ['f*'.repeat(150), 'a'.repeat(300), 'you '.repeat(75), 'b h e n '.repeat(37), '!@$'.repeat(100), 'idiot '.repeat(50)]) isAbusive(text);
    expect(performance.now() - start).toBeLessThan(200);
  });
});
