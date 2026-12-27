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

export function BallChip({ ball, small = false }: { ball: Pick<BallMessage, 'isWicket' | 'isLegal' | 'extraType' | 'batterRuns'>; small?: boolean }) {
  return (
    <span
      className={`flex flex-none items-center justify-center rounded-full font-khand font-bold leading-none ${small ? 'h-[30px] w-[30px] text-[17px]' : 'h-[34px] w-[34px] text-[19px]'} ${ballChipClasses(ball)}`}
    >
      {ballChipLabel(ball)}
    </span>
  );
}
