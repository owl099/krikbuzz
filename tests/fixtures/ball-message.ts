import type { BallMessage } from '../../src/server/matches/types.js';

export function ballMessage(seq: number, overrides: Partial<BallMessage> = {}): BallMessage {
  return {
    type: 'ball',
    seq,
    ts: new Date().toISOString(),
    round: 0,
    innings: 1,
    over: 0,
    ballInOver: seq,
    isLegal: true,
    extraType: null,
    batterRuns: 1,
    extraRuns: 0,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    batsman: 'Batter',
    bowler: 'Bowler',
    nonStriker: 'Non-striker',
    commentary: null,
    ...overrides,
  };
}
