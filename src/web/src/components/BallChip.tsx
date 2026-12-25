import type { BallMessage } from '../../../shared/types.js';

const EXTRA_LABEL: Record<string, string> = { wide: 'wd', no_ball: 'nb', bye: 'b', leg_bye: 'lb' };

export function ballChipLabel(ball: Pick<BallMessage, 'isWicket' | 'isLegal' | 'extraType' | 'batterRuns'>): string {
  if (ball.isWicket) return 'W';
  if (!ball.isLegal) return EXTRA_LABEL[ball.extraType ?? ''] ?? '•';
  return String(ball.batterRuns);
}

function ballChipClasses(ball: Pick<BallMessage, 'isWicket' | 'isLegal' | 'batterRuns'>): string {
  if (ball.isWicket) return 'bg-wicket text-white';
  if (ball.isLegal && ball.batterRuns === 6) return 'bg-champagne text-ink';
  if (ball.isLegal && ball.batterRuns === 4) return 'bg-four text-white';
  return 'bg-chip text-ink';
}

export function BallChip({ ball }: { ball: Pick<BallMessage, 'isWicket' | 'isLegal' | 'extraType' | 'batterRuns'> }) {
  return (
    <span
      className={`flex h-[34px] w-[34px] flex-none items-center justify-center rounded-full font-khand text-[19px] font-bold leading-none ${ballChipClasses(ball)}`}
    >
      {ballChipLabel(ball)}
    </span>
  );
}
