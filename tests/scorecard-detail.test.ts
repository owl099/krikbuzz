import { describe, expect, it } from 'vitest';
import { deriveInningsScorecard, type InningsBallLike } from '../src/shared/scorecardDetail.js';

const BATTING_ORDER = ['A1', 'A2', 'A3', 'A4'];
const BOWLERS = ['B1', 'B2'];

function ball(overrides: Partial<InningsBallLike> & { batsman: string; nonStriker: string; bowler: string }): InningsBallLike {
  return {
    seq: 0,
    isLegal: true,
    batterRuns: 0,
    extraRuns: 0,
    extraType: null,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    ...overrides,
  };
}

describe('deriveInningsScorecard', () => {
  it('batting runs plus extras always equal the total (invariant)', () => {
    const balls: InningsBallLike[] = [
      ball({ seq: 1, batsman: 'A1', nonStriker: 'A2', bowler: 'B1', batterRuns: 4 }),
      ball({ seq: 2, batsman: 'A1', nonStriker: 'A2', bowler: 'B1', isLegal: false, extraType: 'wide', extraRuns: 1 }),
      ball({ seq: 3, batsman: 'A1', nonStriker: 'A2', bowler: 'B1', batterRuns: 1 }),
      ball({ seq: 4, batsman: 'A2', nonStriker: 'A1', bowler: 'B2', batterRuns: 0, extraRuns: 4, extraType: 'bye' }),
      ball({
        seq: 5,
        batsman: 'A2',
        nonStriker: 'A1',
        bowler: 'B2',
        isWicket: true,
        wicketType: 'bowled',
        dismissedPlayer: 'A2',
      }),
    ];

    const card = deriveInningsScorecard(balls, BATTING_ORDER, BOWLERS);
    const battingTotal = card.batting.reduce((sum, row) => sum + row.runs, 0);
    expect(battingTotal + card.extras).toBe(card.total.runs);
  });

  it('marks a batter who never appeared as "yet to bat", one who appeared and wasn\'t dismissed as "not out"', () => {
    const balls: InningsBallLike[] = [ball({ seq: 1, batsman: 'A1', nonStriker: 'A2', bowler: 'B1', batterRuns: 1 })];
    const card = deriveInningsScorecard(balls, BATTING_ORDER, BOWLERS);
    const byName = Object.fromEntries(card.batting.map((r) => [r.name, r]));

    expect(byName.A1!.status).toEqual({ kind: 'not_out' });
    expect(byName.A2!.status).toEqual({ kind: 'not_out' }); // never faced a ball, but is the non-striker -- still "appeared"
    expect(byName.A3!.status).toEqual({ kind: 'yet_to_bat' });
  });

  it('a never-faced not-out partner shows 0 runs, 0 balls, blank strike rate', () => {
    const balls: InningsBallLike[] = [ball({ seq: 1, batsman: 'A1', nonStriker: 'A2', bowler: 'B1', batterRuns: 1 })];
    const card = deriveInningsScorecard(balls, BATTING_ORDER, BOWLERS);
    const a2 = card.batting.find((r) => r.name === 'A2')!;
    expect(a2).toMatchObject({ runs: 0, balls: 0, strikeRate: null });
  });

  describe('dismissal text', () => {
    it('bowled and lbw use real notation, no fielder needed', () => {
      const bowled = deriveInningsScorecard(
        [ball({ seq: 1, batsman: 'A1', nonStriker: 'A2', bowler: 'B1', isWicket: true, wicketType: 'bowled', dismissedPlayer: 'A1' })],
        BATTING_ORDER,
        BOWLERS,
      );
      expect(bowled.batting.find((r) => r.name === 'A1')!.status).toEqual({ kind: 'out', text: 'b B1' });

      const lbw = deriveInningsScorecard(
        [ball({ seq: 1, batsman: 'A1', nonStriker: 'A2', bowler: 'B1', isWicket: true, wicketType: 'lbw', dismissedPlayer: 'A1' })],
        BATTING_ORDER,
        BOWLERS,
      );
      expect(lbw.batting.find((r) => r.name === 'A1')!.status).toEqual({ kind: 'out', text: 'lbw b B1' });
    });

    it('caught and stumped read in plain English since no fielder is ever recorded', () => {
      const caught = deriveInningsScorecard(
        [ball({ seq: 1, batsman: 'A1', nonStriker: 'A2', bowler: 'B1', isWicket: true, wicketType: 'caught', dismissedPlayer: 'A1' })],
        BATTING_ORDER,
        BOWLERS,
      );
      expect(caught.batting.find((r) => r.name === 'A1')!.status).toEqual({ kind: 'out', text: 'caught off B1' });

      const stumped = deriveInningsScorecard(
        [ball({ seq: 1, batsman: 'A1', nonStriker: 'A2', bowler: 'B1', isWicket: true, wicketType: 'stumped', dismissedPlayer: 'A1' })],
        BATTING_ORDER,
        BOWLERS,
      );
      expect(stumped.batting.find((r) => r.name === 'A1')!.status).toEqual({ kind: 'out', text: 'stumped off B1' });
    });

    it('names the bowler by surname', () => {
      const dismissal = (wicketType: string) =>
        deriveInningsScorecard(
          [ball({ seq: 1, batsman: 'A1', nonStriker: 'A2', bowler: 'D. Solanki', isWicket: true, wicketType, dismissedPlayer: 'A1' })],
          BATTING_ORDER,
          BOWLERS,
        ).batting[0]!.status;
      expect(dismissal('caught')).toEqual({ kind: 'out', text: 'caught off Solanki' });
      expect(dismissal('bowled')).toEqual({ kind: 'out', text: 'b Solanki' });
    });

    it('run out names no bowler, and can dismiss the striker or the non-striker', () => {
      const strikerRunOut = deriveInningsScorecard(
        [ball({ seq: 1, batsman: 'A1', nonStriker: 'A2', bowler: 'B1', isWicket: true, wicketType: 'run_out', dismissedPlayer: 'A1' })],
        BATTING_ORDER,
        BOWLERS,
      );
      expect(strikerRunOut.batting.find((r) => r.name === 'A1')!.status).toEqual({ kind: 'out', text: 'run out' });
      expect(strikerRunOut.batting.find((r) => r.name === 'A2')!.status).toEqual({ kind: 'not_out' });

      // The ball's own "batsman" (on strike) is A1, but dismissedPlayer names
      // the non-striker A2 -- the dismissal must follow dismissedPlayer, not
      // assume it's always whoever faced the ball.
      const nonStrikerRunOut = deriveInningsScorecard(
        [ball({ seq: 1, batsman: 'A1', nonStriker: 'A2', bowler: 'B1', isWicket: true, wicketType: 'run_out', dismissedPlayer: 'A2' })],
        BATTING_ORDER,
        BOWLERS,
      );
      expect(nonStrikerRunOut.batting.find((r) => r.name === 'A2')!.status).toEqual({ kind: 'out', text: 'run out' });
      expect(nonStrikerRunOut.batting.find((r) => r.name === 'A1')!.status).toEqual({ kind: 'not_out' });
    });
  });

  it('bowling rows exclude a bowler from the roster who never bowled this innings', () => {
    const balls: InningsBallLike[] = [ball({ seq: 1, batsman: 'A1', nonStriker: 'A2', bowler: 'B1', batterRuns: 2 })];
    const card = deriveInningsScorecard(balls, BATTING_ORDER, BOWLERS);
    expect(card.bowling.map((r) => r.name)).toEqual(['B1']); // B2 never bowled -> not listed
  });
});
