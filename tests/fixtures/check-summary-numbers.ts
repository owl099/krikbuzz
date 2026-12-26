import { expect } from 'vitest';
import { DEMO_MATCH_CONFIG } from '../../src/shared/roster.js';
import { deriveInningsScorecard } from '../../src/shared/scorecardDetail.js';
import type { InningsSummary } from '../../src/shared/summary.js';
import type { BallRow } from '../../src/shared/types.js';

const { teamA, teamB } = DEMO_MATCH_CONFIG;
const total = (balls: BallRow[]) => balls.reduce((sum, b) => sum + b.batterRuns + b.extraRuns, 0);

/** Works every number in a summary out again from the Scorecard screen's own figures and the raw balls, without the summary's code. */
export function expectNumbersToMatch(summary: InningsSummary, roundBalls: BallRow[]): void {
  const balls = roundBalls.filter((b) => b.round === summary.round && b.innings === summary.innings);
  const [batting, bowling] = teamA.battingOrder.includes(balls[0]!.batsman) ? [teamA, teamB] : [teamB, teamA];
  const card = deriveInningsScorecard(balls, batting.battingOrder, bowling.bowlers);
  const overs = card.total.oversDisplay.replace(/\.0$/, '');
  expect([summary.team, summary.runs, summary.wickets, summary.seq]).toEqual([batting.name, card.total.runs, card.total.wickets, balls.at(-1)!.seq]);
  const first = total(roundBalls.filter((b) => b.round === summary.round && b.innings === 1));
  expect(summary.detail).toBe(
    `${overs} overs at ${card.total.runRate.toFixed(2)} an over. ${bowling.name} ${summary.innings === 1 ? `need ${first + 1}` : `made ${first}`}.`,
  );

  const names = [...batting.battingOrder, ...bowling.bowlers];
  const numbersIn = (text: string) => text.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
  const inOvers = (list: number[]) => balls.filter((b) => list.includes(b.over + 1));
  expect(summary.highlights.map((h) => h.kind).slice(0, 2)).toEqual(['top_score', 'best_bowling']);
  expect(summary.highlights).toHaveLength(3);
  for (const { kind, figure, text, source } of summary.highlights) {
    const named = names.filter((n) => text.includes(n));
    const from = numbersIn(source);
    const range = Array.from({ length: from.at(-1)! - from[0]! + 1 }, (_, i) => from[0]! + i);
    let allowed: number[] = [];
    if (kind === 'top_score') {
      const row = card.batting.find((r) => r.name === named[0])!;
      expect(Number(figure)).toBe(row.runs);
      expect(row.runs).toBe(Math.max(...card.batting.map((r) => r.runs)));
      expect(from).toEqual([row.balls]);
      if (/not out/.test(text)) expect(row.status.kind).toBe('not_out');
      allowed = [row.runs, row.balls];
    } else if (kind === 'best_bowling') {
      const row = card.bowling.find((r) => r.name === named[0])!;
      expect(figure).toBe(`${row.wickets}/${row.runsConceded}`);
      expect(row.wickets).toBe(Math.max(...card.bowling.map((r) => r.wickets)));
      expect(from).toEqual([...new Set(balls.filter((b) => b.bowler === row.name).map((b) => b.over + 1))]);
      allowed = [row.wickets, row.runsConceded, Number(row.oversDisplay)];
    } else if (kind === 'last_overs') {
      expect(range).toHaveLength(3);
      expect(range[2]).toBe(balls.at(-1)!.over + 1);
      expect(Number(figure)).toBe(total(inOvers(range)));
      allowed = [Number(figure)];
    } else if (kind === 'big_over') {
      const perOver = [...new Set(balls.map((b) => b.over + 1))].map((o) => total(inOvers([o])));
      expect(Number(figure)).toBe(total(inOvers(from)));
      expect(Number(figure)).toBe(Math.max(...perOver));
      allowed = [Number(figure), from[0]!];
    } else if (kind === 'stand') {
      const together = balls.filter((b) => named.includes(b.batsman) && named.includes(b.nonStriker));
      expect(named).toHaveLength(2);
      expect(Number(figure)).toBe(total(together));
      // All the stands together make the innings total, and this is the biggest.
      const stands = new Map<string, number>();
      for (const b of balls) {
        const pair = [b.batsman, b.nonStriker].sort().join(' and ');
        stands.set(pair, (stands.get(pair) ?? 0) + total([b]));
      }
      expect([...stands.values()].reduce((a, b) => a + b, 0)).toBe(summary.runs);
      expect(Number(figure)).toBe(Math.max(...stands.values()));
      expect([range[0], range.at(-1)]).toEqual([together[0]!.over + 1, together.at(-1)!.over + 1]);
      allowed = [Number(figure)];
    } else {
      const span = numbersIn(text)[0]!;
      const legal = balls.filter((b) => b.isLegal);
      expect(legal.some((_, i) => legal.slice(i, i + span).filter((b) => b.isWicket).length === Number(figure) && legal[i]!.isWicket)).toBe(true);
      allowed = [Number(figure), span];
    }
    for (const n of numbersIn(text)) expect(allowed).toContain(n);
  }
}
