/**
 * "2.1" as the feed shows it. A wide or no-ball isn't a legal ball, so
 * `ballInOver` stays at the number of legal balls already bowled; it takes
 * the number of the ball being bowled instead -- a wide straight after 1.6
 * is 2.1, and so is the legal ball that follows it.
 */
export function ballNumber(ball: { over: number; ballInOver: number; isLegal: boolean }): string {
  return `${ball.over}.${ball.isLegal ? ball.ballInOver : ball.ballInOver + 1}`;
}
