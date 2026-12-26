import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { gist, problemWithLine } from '../src/server/commentary/check-line.js';
import { commentaryFor } from '../src/server/commentary/commentary.js';
import { LINES } from '../src/server/commentary/lines.js';
import { OUTCOMES } from '../src/server/commentary/outcomes.js';
import { applyDelivery, createInitialMatchState, decideOutcome, type NewBall } from '../src/shared/reducer.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';
import { balls } from '../src/server/db/schema.js';
import { bowlNextBall, ensureMatchRow } from '../src/server/simulator/bowl.js';
import { WsHub } from '../src/server/ws/hub.js';
import { getTestDb, truncateAll } from './setup/db.js';
import { FakeSocket } from './fixtures/fake-socket.js';
import { ballMessage } from './fixtures/ball-message.js';

describe('the commentary lines', () => {
  it.each(OUTCOMES)('%s: every line passes the check, and no two say the same', (outcome) => {
    expect(LINES[outcome].map((line) => [line, problemWithLine(line, outcome)]).filter(([, problem]) => problem)).toEqual([]);
    expect(new Set(LINES[outcome].map(gist)).size).toBe(LINES[outcome].length);
    expect(LINES[outcome].length).toBeGreaterThanOrEqual(15);
  });

  it('there are about 300', () => {
    expect(Object.values(LINES).flat().length).toBeGreaterThan(290);
  });
});

describe('checking a line', () => {
  it.each([
    ['Four! {batter} drives {bowler} to the rope!', 'four', 'drives'],
    ['Four! {batter} finds the gap at cover!', 'four', 'gap'],
    ['The crowd is on its feet for {batter}!', 'six', 'crowd'],
    ['{bowler} to {batter}, 4 runs to the total.', 'four', 'digit'],
    ['{bowler} to {batter}, and six to the total.', 'dot', 'six'],
    ['{bowler} to {batter} from the {end} end.', 'dot', 'unknown blank'],
    ['{bowler} to Kohli and then to {batter}.', 'dot', 'name'],
    ['Nothing at all from that ball.', 'dot', 'must name {batter}'],
    ['Gone! {batter} is bowled by {bowler}!', 'bowled', 'must name {out}'],
    ['{runs} runs to {batter} off {bowler}.', 'one', 'must be followed by'],
    ['Wide! {batter} gets a run from {bowler}.', 'wide', 'extra'],
    ['{bowler} beats the outside edge of {batter}.', 'dot', 'beats'],
    ['{out} is lured out by {bowler}, and stumped!', 'stumped', 'only a person watching'],
    ['A little mistake from {out}, and it is a catch!', 'caught', 'only a person watching'],
    ['Up it goes, and {out} is out!', 'caught', 'travelled'],
    ['No ball! That will not count, {batter}.', 'no_ball', 'travelled'],
    ['Yet another single for {batter}.', 'one', 'yet'],
  ] as const)('refuses "%s" for %s', (line, outcome, why) => expect(problemWithLine(line, outcome)).toContain(why));

  it('knows runs come off a bowler, but not off an edge', () => {
    expect(problemWithLine('A single to {batter} off {bowler}.', 'one')).toBeNull();
    expect(problemWithLine('A single to {batter} off the pads.', 'one')).not.toBeNull();
  });
});

describe('choosing a line', () => {
  it('fills every ball of 100 matches and never repeats a line within an over', () => {
    let state = createInitialMatchState(0, { oversLimit: 20, teamA: JAIPUR, teamB: KOCHI });
    let round: NewBall[] = [];
    let over: string[] = [];
    let overKey = '';
    while (state.round < 100) {
      const { state: next, ball } = applyDelivery(state, decideOutcome());
      if (round[0] && round[0].round !== ball.round) round = [];
      const text = commentaryFor(ball, round)!;
      expect(text).not.toMatch(/[{}]|undefined|null/);
      expect(text).toContain(ball.dismissedPlayer ?? ball.batsman);

      const key = `${ball.round}-${ball.innings}-${ball.over}`;
      if (key !== overKey) [overKey, over] = [key, []];
      // Compare the line itself, not the names filled into it.
      const template = [ball.bowler, ball.batsman].reduce((t, name) => t.replaceAll(name, '_'), text);
      if (over.includes(template)) throw new Error(`repeated in over ${key}: ${text}`);
      over.push(template);
      round.push(ball);
      state = next;
    }
  });

  // None of these come from the simulator today (see the test below).
  it.each([
    [{ extraType: 'bye', batterRuns: 0, extraRuns: 2 }, 'Bowler to Batter, 2 byes.'],
    [{ extraType: 'leg_bye', batterRuns: 0, extraRuns: 1 }, 'Bowler to Batter, 1 leg bye.'],
    [{ batterRuns: 5 }, 'Bowler to Batter, 5 runs.'],
    [{ isLegal: false, extraType: 'no_ball', batterRuns: 4, extraRuns: 1 }, 'Bowler to Batter, no ball and 4 runs.'],
    [{ isLegal: false, extraType: 'wide', batterRuns: 0, extraRuns: 5 }, 'Bowler to Batter, 5 wides.'],
    [{ isWicket: true, wicketType: 'run_out', dismissedPlayer: 'Batter', batterRuns: 1 }, 'Bowler to Batter, 1 run, run out. Batter is out.'],
    [{ isWicket: true, wicketType: 'hit_wicket', dismissedPlayer: 'Batter', batterRuns: 0 }, 'Bowler to Batter, hit wicket. Batter is out.'],
  ])('falls back to a plain, correct sentence: %j', (ball, text) => {
    expect(commentaryFor(ballMessage(1, ball), [])).toBe(text);
  });

  it('the simulator bowls only what the lines assume', () => {
    for (let i = 0; i < 20_000; i++) {
      const d = decideOutcome();
      if (!d.isLegal) expect([d.batterRuns, d.extraRuns]).toEqual([0, 1]);
      if (d.isWicket) expect([d.batterRuns, d.extraRuns]).toEqual([0, 0]);
      if (d.isLegal) expect(d.extraType).toBeNull();
    }
  });
});

describe('bowling', () => {
  const { db, close } = getTestDb();
  beforeEach(() => truncateAll(db));
  afterAll(close);

  it('saves the line with the ball and sends it in the same message', async () => {
    const config = { oversLimit: 20, teamA: JAIPUR, teamB: KOCHI };
    await ensureMatchRow(db, 'c1', config);
    const hub = new WsHub(async () => []);
    const socket = new FakeSocket();
    await hub.handleConnection(socket as any, 'c1', undefined);
    for (let i = 0; i < 12; i++) await bowlNextBall({ db, hub, matchId: 'c1', config });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const saved = (await db.select().from(balls).orderBy(balls.seq)).map((b) => b.commentary);
    expect(saved).toHaveLength(12);
    expect(saved.every((text) => text && text.length > 10)).toBe(true);
    const sent = socket.received.map((m) => JSON.parse(m)).filter((m) => m.type === 'ball');
    expect(sent.map((m) => m.commentary)).toEqual(saved);
  });
});
