export interface AskAnswer {
  /** Complete on its own, numbers included. */
  answer: string;
  /** Where it comes from, like "From the scorecard, up to ball 16.3". */
  source: string;
  /** The number or name to show large; null for a plain sentence. */
  figure: string | null;
  usedAi: boolean;
}

export const ASK_MAX_LENGTH = 200;
export const ASK_SUGGESTIONS = ['Who took the last wicket?', 'Best bowler?', 'How many wides?'];
