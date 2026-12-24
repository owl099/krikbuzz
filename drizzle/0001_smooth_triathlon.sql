CREATE TABLE IF NOT EXISTS "balls_archive" (
	"id" uuid PRIMARY KEY NOT NULL,
	"match_id" text NOT NULL,
	"round" integer NOT NULL,
	"seq" integer NOT NULL,
	"innings" integer NOT NULL,
	"over" integer NOT NULL,
	"ball_in_over" integer NOT NULL,
	"is_legal" boolean NOT NULL,
	"extra_type" text,
	"batter_runs" integer DEFAULT 0 NOT NULL,
	"extra_runs" integer DEFAULT 0 NOT NULL,
	"is_wicket" boolean DEFAULT false NOT NULL,
	"wicket_type" text,
	"dismissed_player" text,
	"batsman" text NOT NULL,
	"bowler" text NOT NULL,
	"non_striker" text NOT NULL,
	"commentary" text,
	"created_at" timestamp with time zone NOT NULL,
	"archived_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "balls_archive_match_seq_unique" ON "balls_archive" USING btree ("match_id","seq");