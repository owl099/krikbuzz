export interface BallMessage {
  type: 'ball';
  seq: number;
  ts: string;
  round: number;
  innings: number;
  over: number;
  ballInOver: number;
  isLegal: boolean;
  extraType: string | null;
  batterRuns: number;
  extraRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
  batsman: string;
  bowler: string;
  nonStriker: string;
  commentary: string | null;
}

/** A fresh line for a ball already sent, replacing the one it came with. */
export interface CommentaryMessage {
  type: 'commentary';
  seq: number;
  text: string;
}

export interface BallRow {
  seq: number;
  round: number;
  innings: number;
  over: number;
  ballInOver: number;
  isLegal: boolean;
  extraType: string | null;
  batterRuns: number;
  extraRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  dismissedPlayer: string | null;
  batsman: string;
  bowler: string;
  nonStriker: string;
  commentary: string | null;
  createdAt: Date;
}

export function toBallMessage(row: BallRow): BallMessage {
  return {
    type: 'ball',
    seq: row.seq,
    ts: row.createdAt.toISOString(),
    round: row.round,
    innings: row.innings,
    over: row.over,
    ballInOver: row.ballInOver,
    isLegal: row.isLegal,
    extraType: row.extraType,
    batterRuns: row.batterRuns,
    extraRuns: row.extraRuns,
    isWicket: row.isWicket,
    wicketType: row.wicketType,
    dismissedPlayer: row.dismissedPlayer,
    batsman: row.batsman,
    bowler: row.bowler,
    nonStriker: row.nonStriker,
    commentary: row.commentary,
  };
}
