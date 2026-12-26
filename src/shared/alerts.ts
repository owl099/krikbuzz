/** What a fan asked to be told about, and for which match (round). It ends with that round. */
export interface AlertChoices {
  wickets: boolean;
  sixes: boolean;
}

export interface SavedAlerts extends AlertChoices {
  round: number;
}

/** What the service worker (src/web/public/sw.js) gets. */
export interface AlertPayload {
  title: string;
  body: string;
  /** A new alert replaces the old one with the same tag. */
  tag: string;
  seq: number;
}
