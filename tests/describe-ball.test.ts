import { describe, expect, it } from 'vitest';
import { describeBall } from '../src/shared/describeBall.js';

function ball(overrides: Partial<Parameters<typeof describeBall>[0]>) {
  return {
    bowler: 'Solanki',
    batsman: 'Kurup',
    isWicket: false,
    isLegal: true,
    extraType: null,
    batterRuns: 0,
    extraRuns: 0,
    wicketType: null,
    dismissedPlayer: null,
    ...overrides,
  };
}

describe('describeBall', () => {
  it("uses the ball's own commentary when it has some", () => {
    expect(describeBall(ball({ commentary: 'Nothing doing for Kurup.' }))).toBe('Nothing doing for Kurup.');
    expect(describeBall(ball({ commentary: null }))).toBe('Solanki to Kurup, no run.');
  });

  it('describes a dot ball', () => {
    expect(describeBall(ball({}))).toBe('Solanki to Kurup, no run.');
  });

  it('describes runs scored', () => {
    expect(describeBall(ball({ batterRuns: 1 }))).toBe('Solanki to Kurup, 1 run.');
    expect(describeBall(ball({ batterRuns: 4 }))).toBe('Solanki to Kurup, 4 runs.');
  });

  it('describes a wide and a no-ball', () => {
    expect(describeBall(ball({ isLegal: false, extraType: 'wide' }))).toBe('Solanki to Kurup, wide.');
    expect(describeBall(ball({ isLegal: false, extraType: 'no_ball' }))).toBe('Solanki to Kurup, no ball.');
  });

  it('describes a wicket using only the ball\'s own fields', () => {
    const out = describeBall(ball({ isWicket: true, wicketType: 'run_out', dismissedPlayer: 'Menon' }));
    expect(out).toBe('Solanki to Kurup, run out. Menon is out.');
  });
});
