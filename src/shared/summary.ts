export type HighlightKind = 'top_score' | 'best_bowling' | 'last_overs' | 'big_over' | 'stand' | 'quick_wickets';

export interface Highlight {
  kind: HighlightKind;
  /** The large number, e.g. "52" or "3/24". Always worked out by our code. */
  figure: string;
  text: string;
  /** Which balls it came from, e.g. "From overs 18 to 20". */
  source: string;
  /** True when AI worded `text`, false when it's our ready-made sentence. */
  ai: boolean;
}

/** What GET /api/matches/:id/summary returns, and what's sent over /ws when an innings ends. */
export interface InningsSummary {
  type: 'innings_summary';
  round: number;
  innings: number;
  /** The innings' last ball. A higher one is a newer summary. */
  seq: number;
  team: string;
  runs: number;
  wickets: number;
  /** "Jaipur finish on", or how the match ended. */
  heading: string;
  detail: string;
  highlights: Highlight[];
}
