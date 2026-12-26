import { describe, expect, it } from 'vitest';
import { deriveInningsTabs } from '../src/shared/inningsTabs.js';
import { JAIPUR, KOCHI } from '../src/shared/roster.js';

const ball = (seq: number, innings: number, batsman: string) => ({ seq, innings, batsman });
const teams = (balls: ReturnType<typeof ball>[]) => deriveInningsTabs(balls, JAIPUR, KOCHI).map((t) => t.battingTeam.name);

describe('deriveInningsTabs', () => {
  it('puts Kochi first when Kochi actually batted first', () => {
    const [first, second] = deriveInningsTabs([ball(1, 1, 'V. Menon'), ball(2, 2, 'R. Shah')], JAIPUR, KOCHI);
    expect(first).toMatchObject({ innings: 1, battingTeam: { name: 'Kochi Tides' }, bowlingTeam: { name: 'Jaipur' } });
    expect(second).toMatchObject({ innings: 2, battingTeam: { name: 'Jaipur' }, bowlingTeam: { name: 'Kochi Tides' } });
    expect(first.balls.map((b) => b.seq)).toEqual([1]);
    expect(second.balls.map((b) => b.seq)).toEqual([2]);
  });

  it('names the second tab after the other side before innings 2 has a ball', () => {
    expect(teams([ball(1, 1, 'V. Menon')])).toEqual(['Kochi Tides', 'Jaipur']);
    expect(teams([ball(1, 1, 'R. Shah')])).toEqual(['Jaipur', 'Kochi Tides']);
  });

  it('falls back to teamA first before any ball', () => {
    expect(teams([])).toEqual(['Jaipur', 'Kochi Tides']);
  });
});
