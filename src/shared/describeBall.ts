export interface DescribableBall {
  bowler: string;
  batsman: string;
  isWicket: boolean;
  isLegal: boolean;
  extraType: string | null;
  batterRuns: number;
  extraRuns: number;
  wicketType: string | null;
  dismissedPlayer: string | null;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function extras(ball: DescribableBall): string | null {
  switch (ball.extraType) {
    case 'wide':
      return ball.extraRuns > 1 ? `${ball.extraRuns} wides` : 'wide';
    case 'no_ball':
      return 'no ball';
    case 'bye':
      return count(ball.extraRuns, 'bye');
    case 'leg_bye':
      return count(ball.extraRuns, 'leg bye');
    default:
      return null;
  }
}

/** A plain, correct sentence for any ball at all, from its own data. */
export function describePlainly(ball: DescribableBall): string {
  const extra = extras(ball);
  const runs = ball.batterRuns > 0 ? count(ball.batterRuns, 'run') : null;
  const scored = extra && runs ? `${extra} and ${runs}` : (extra ?? runs);
  const how = ball.isWicket ? (ball.wicketType?.replace('_', ' ') ?? 'out') : null;
  const what = [scored, how].filter(Boolean).join(', ') || 'no run';
  return `${ball.bowler} to ${ball.batsman}, ${what}.${ball.isWicket ? ` ${ball.dismissedPlayer ?? ball.batsman} is out.` : ''}`;
}

/** The ball's own commentary, or a plain sentence for one saved without any. */
export function describeBall(ball: DescribableBall & { commentary?: string | null }): string {
  return ball.commentary || describePlainly(ball);
}
