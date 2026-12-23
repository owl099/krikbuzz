import {
  boolean,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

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

export const chat = pgTable('chat', {
  id: uuid('id').primaryKey().defaultRandom(),
  matchId: text('match_id').notNull().references(() => matches.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  text: text('text').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
