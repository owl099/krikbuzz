import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { InningsSummary } from '../../shared/summary.js';

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  role: text('role').notNull().default('fan'), // 'fan' | 'admin'
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const matches = pgTable('matches', {
  id: text('id').primaryKey(),
  teamA: text('team_a').notNull(),
  teamB: text('team_b').notNull(),
  oversLimit: integer('overs_limit').notNull().default(20),
  status: text('status').notNull().default('live'), // 'scheduled' | 'live' | 'completed'
  innings: integer('innings').notNull().default(1),
  target: integer('target'),
  round: integer('round').notNull().default(0),
  /** The team lists this round is played with, see rosterOf in simulator/bowl.ts. */
  roster: text('roster'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const balls = pgTable(
  'balls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: text('match_id').notNull().references(() => matches.id),
    round: integer('round').notNull(),
    seq: integer('seq').notNull(),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    ballInOver: integer('ball_in_over').notNull(),
    isLegal: boolean('is_legal').notNull(),
    extraType: text('extra_type'), // 'wide' | 'no_ball' | 'bye' | 'leg_bye' | null
    batterRuns: integer('batter_runs').notNull().default(0),
    extraRuns: integer('extra_runs').notNull().default(0),
    isWicket: boolean('is_wicket').notNull().default(false),
    wicketType: text('wicket_type'),
    dismissedPlayer: text('dismissed_player'),
    batsman: text('batsman').notNull(),
    bowler: text('bowler').notNull(),
    nonStriker: text('non_striker').notNull(),
    commentary: text('commentary'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    matchSeqUnique: uniqueIndex('balls_match_seq_unique').on(table.matchId, table.seq),
  }),
);

// Same shape as `balls`, minus the FK to `matches` (an archived round can
// outlive nothing in particular — it's just cold storage) plus `archivedAt`.
// Rows move here from `balls` once their round falls outside the latest 5
// kept rounds; see `archiveOldRounds` in simulator/bowl.ts.
export const ballsArchive = pgTable(
  'balls_archive',
  {
    id: uuid('id').primaryKey(),
    matchId: text('match_id').notNull(),
    round: integer('round').notNull(),
    seq: integer('seq').notNull(),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    ballInOver: integer('ball_in_over').notNull(),
    isLegal: boolean('is_legal').notNull(),
    extraType: text('extra_type'),
    batterRuns: integer('batter_runs').notNull().default(0),
    extraRuns: integer('extra_runs').notNull().default(0),
    isWicket: boolean('is_wicket').notNull().default(false),
    wicketType: text('wicket_type'),
    dismissedPlayer: text('dismissed_player'),
    batsman: text('batsman').notNull(),
    bowler: text('bowler').notNull(),
    nonStriker: text('non_striker').notNull(),
    commentary: text('commentary'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    matchSeqUnique: uniqueIndex('balls_archive_match_seq_unique').on(table.matchId, table.seq),
  }),
);

export const predictions = pgTable(
  'predictions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: text('match_id').notNull().references(() => matches.id),
    round: integer('round').notNull(),
    userId: uuid('user_id').notNull().references(() => users.id),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    bucket: text('bucket').notNull(), // '0-5' | '6-10' | '11+'
    points: integer('points'),
    scoredAt: timestamp('scored_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    uniquePick: uniqueIndex('predictions_unique_pick').on(
      table.matchId,
      table.round,
      table.userId,
      table.innings,
      table.over,
    ),
  }),
);

// One per finished innings, deleted when the round's balls are archived.
export const inningsSummaries = pgTable(
  'innings_summaries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: text('match_id').notNull().references(() => matches.id),
    round: integer('round').notNull(),
    innings: integer('innings').notNull(),
    seq: integer('seq').notNull(),
    summary: jsonb('summary').$type<InningsSummary>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    oncePerInnings: uniqueIndex('innings_summaries_once').on(table.matchId, table.round, table.innings),
  }),
);

// One row per request to Gemini: what the limits count, separately for each
// purpose. Rows go after a week.
export const geminiRequests = pgTable(
  'gemini_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: text('match_id').notNull(),
    seq: integer('seq').notNull(),
    purpose: text('purpose').$type<'line' | 'summary'>().notNull().default('line'),
    askedAt: timestamp('asked_at', { withTimezone: true }).notNull().defaultNow(),
    outcome: text('outcome'), // 'used' | 'refused: why' | 'too slow' | 'failed: why'
    line: text('line'),
  },
  (table) => ({
    askedAt: index('gemini_requests_asked_at').on(table.askedAt),
  }),
);

// One per browser a fan turned alerts on in. For one round only: deleted when
// the next one starts, when turned off, or when the push service says it's gone.
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** No link to `matches`: checking one locks the row a ball needs. */
    matchId: text('match_id').notNull(),
    round: integer('round').notNull(),
    userId: uuid('user_id').notNull().references(() => users.id),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    wickets: boolean('wickets').notNull(),
    sixes: boolean('sixes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    oncePerBrowser: uniqueIndex('push_subscriptions_match_endpoint').on(table.matchId, table.endpoint),
    byUser: index('push_subscriptions_user').on(table.userId),
  }),
);

export const chat = pgTable(
  'chat',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    matchId: text('match_id').notNull().references(() => matches.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    text: text('text').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    latest: index('chat_match_created').on(table.matchId, table.createdAt),
  }),
);
