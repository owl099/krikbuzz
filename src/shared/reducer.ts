import type { TeamRoster } from './roster.js';

export type ExtraType = 'wide' | 'no_ball' | 'bye' | 'leg_bye' | null;
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped';

export interface Delivery {
  isLegal: boolean;
  extraType: ExtraType;
  batterRuns: number;
  extraRuns: number;
  isWicket: boolean;
  wicketType: WicketType | null;
}

export interface NewBall {
  round: number;
  seq: number;
  innings: number;
  over: number;
  ballInOver: number;
  isLegal: boolean;
  extraType: ExtraType;
  batterRuns: number;
  extraRuns: number;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  batsman: string;
  bowler: string;
  nonStriker: string;
  commentary: string | null;
}

export interface InningsState {
  nextBatterIndex: number;
  strikerIndex: number;
  nonStrikerIndex: number;
  outIndexes: Set<number>;
  bowlerOvers: Map<string, number>;
  currentBowler: string | null;
  lastOverBowler: string | null;
  ballsInCurrentOver: number;
  overNumber: number;
  runs: number;
  wickets: number;
  legalBalls: number;
}

export interface MatchSimState {
  round: number;
  innings: 1 | 2;
  oversLimit: number;
  target: number | null;
  battingTeam: TeamRoster;
  bowlingTeam: TeamRoster;
  current: InningsState;
  seq: number;
  firstInningsSummary: { runs: number; wickets: number } | null;
}

export interface MatchConfig {
  oversLimit: number;
  teamA: TeamRoster;
  teamB: TeamRoster;
}

export const MAX_OVERS_PER_BOWLER = 4;
const WICKET_TYPES: WicketType[] = ['bowled', 'caught', 'lbw', 'run_out', 'stumped'];

export function createInningsState(): InningsState {
  return {
    nextBatterIndex: 2,
    strikerIndex: 0,
    nonStrikerIndex: 1,
    outIndexes: new Set(),
    bowlerOvers: new Map(),
    currentBowler: null,
    lastOverBowler: null,
    ballsInCurrentOver: 0,
    overNumber: 0,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
  };
}

export function createInitialMatchState(round: number, config: MatchConfig, seq = 0): MatchSimState {
  return {
    round,
    innings: 1,
    oversLimit: config.oversLimit,
    target: null,
    battingTeam: config.teamA,
    bowlingTeam: config.teamB,
    current: createInningsState(),
    seq,
    firstInningsSummary: null,
  };
}

/**
 * Whoever has bowled fewest overs, in list order, but never the bowler of the
 * last over: sharing overs evenly means it can't be left with only someone
 * who has just bowled. Throws rather than break a law of the game.
 */
function pickNextBowler(current: InningsState, bowlers: string[]): string {
  const oversOf = (name: string) => current.bowlerOvers.get(name) ?? 0;
  const [next] = bowlers
    .filter((name) => oversOf(name) < MAX_OVERS_PER_BOWLER && name !== current.lastOverBowler)
    .sort((a, b) => oversOf(a) - oversOf(b));
  if (next === undefined) throw new Error(`No bowler may bowl over ${current.overNumber + 1}: ${bowlers.length} bowlers, ${MAX_OVERS_PER_BOWLER} overs each at most`);
  return next;
}

// Tuned (see tests/ball-odds.test.ts) to land around 8 runs/over and 6-7
// wickets/innings over many simulated matches, with no prediction bucket
// (0-5/6-10/11+) favored more than half the time.
export function decideOutcome(random: () => number = Math.random): Delivery {
  const r = random();

  if (r < 0.06) {
    return { isLegal: false, extraType: 'wide', batterRuns: 0, extraRuns: 1, isWicket: false, wicketType: null };
  }
  if (r < 0.07) {
    return { isLegal: false, extraType: 'no_ball', batterRuns: 0, extraRuns: 1, isWicket: false, wicketType: null };
  }
  if (r < 0.12) {
    const wicketType = WICKET_TYPES[Math.floor(random() * WICKET_TYPES.length)]!;
    return { isLegal: true, extraType: null, batterRuns: 0, extraRuns: 0, isWicket: true, wicketType };
  }

  const runRoll = random();
  let batterRuns: number;
  if (runRoll < 0.4) batterRuns = 0;
  else if (runRoll < 0.69) batterRuns = 1;
  else if (runRoll < 0.79) batterRuns = 2;
  else if (runRoll < 0.82) batterRuns = 3;
  else if (runRoll < 0.95) batterRuns = 4;
  else batterRuns = 6;

  return { isLegal: true, extraType: null, batterRuns, extraRuns: 0, isWicket: false, wicketType: null };
}

export interface OverEnded {
  round: number;
  innings: number;
  over: number;
}

/**
 * The single source of truth for match progression. Used both to advance the
 * live simulator and, on boot, to replay a round's saved balls back into the
 * same state (see simulator/rebuild.ts) — so a restart reconstructs strike,
 * bowler quotas, wickets and innings/round exactly as they were.
 */
export function applyDelivery(
  state: MatchSimState,
  delivery: Delivery,
): { state: MatchSimState; ball: NewBall; overEnded: OverEnded | null } {
  const current: InningsState = {
    ...state.current,
    outIndexes: new Set(state.current.outIndexes),
    bowlerOvers: new Map(state.current.bowlerOvers),
  };

  if (current.currentBowler === null) {
    current.currentBowler = pickNextBowler(current, state.bowlingTeam.bowlers);
  }

  const recordRound = state.round;
  const recordInnings = state.innings;
  const over = current.overNumber;
  const ballInOver = delivery.isLegal ? current.ballsInCurrentOver + 1 : current.ballsInCurrentOver;
  const batsman = state.battingTeam.battingOrder[current.strikerIndex]!;
  const nonStriker = state.battingTeam.battingOrder[current.nonStrikerIndex]!;
  const bowler = current.currentBowler;
  const dismissedPlayer = delivery.isWicket ? batsman : null;
  const seq = state.seq + 1;

  current.runs += delivery.batterRuns + delivery.extraRuns;

  if (delivery.isWicket) {
    current.outIndexes.add(current.strikerIndex);
    current.wickets += 1;
    current.strikerIndex = current.nextBatterIndex;
    current.nextBatterIndex += 1;
  } else if (delivery.batterRuns % 2 === 1) {
    const tmp = current.strikerIndex;
    current.strikerIndex = current.nonStrikerIndex;
    current.nonStrikerIndex = tmp;
  }

  let overCompleted = false;
  if (delivery.isLegal) {
    current.ballsInCurrentOver += 1;
    current.legalBalls += 1;

    if (current.ballsInCurrentOver === 6) {
      current.bowlerOvers.set(bowler, (current.bowlerOvers.get(bowler) ?? 0) + 1);
      current.lastOverBowler = bowler;
      current.currentBowler = null;
      current.ballsInCurrentOver = 0;
      current.overNumber += 1;
      overCompleted = true;

      const tmp = current.strikerIndex;
      current.strikerIndex = current.nonStrikerIndex;
      current.nonStrikerIndex = tmp;
    }
  }

  const ball: NewBall = {
    round: recordRound,
    seq,
    innings: recordInnings,
    over,
    ballInOver,
    isLegal: delivery.isLegal,
    extraType: delivery.extraType,
    batterRuns: delivery.batterRuns,
    extraRuns: delivery.extraRuns,
    isWicket: delivery.isWicket,
    wicketType: delivery.wicketType,
    dismissedPlayer,
    batsman,
    bowler,
    nonStriker,
    commentary: null,
  };

  const maxWickets = state.battingTeam.battingOrder.length - 1;
  const allOut = current.wickets >= maxWickets;
  const oversDone = current.legalBalls >= state.oversLimit * 6;
  const chaseDone = state.innings === 2 && state.target !== null && current.runs >= state.target;
  const inningsOver = allOut || oversDone || chaseDone;

  // An over is scored when it completes normally (6th legal ball) or when
  // the innings ends partway through it (all out / target chased mid-over).
  const overEnded: OverEnded | null =
    overCompleted || inningsOver ? { round: recordRound, innings: recordInnings, over } : null;

  let nextState: MatchSimState;

  if (!inningsOver) {
    nextState = { ...state, current, seq };
  } else if (state.innings === 1) {
    nextState = {
      round: state.round,
      innings: 2,
      oversLimit: state.oversLimit,
      target: current.runs + 1,
      battingTeam: state.bowlingTeam,
      bowlingTeam: state.battingTeam,
      current: createInningsState(),
      seq,
      firstInningsSummary: { runs: current.runs, wickets: current.wickets },
    };
  } else {
    nextState = createInitialMatchState(
      state.round + 1,
      { oversLimit: state.oversLimit, teamA: state.bowlingTeam, teamB: state.battingTeam },
      seq,
    );
  }

  return { state: nextState, ball, overEnded };
}
