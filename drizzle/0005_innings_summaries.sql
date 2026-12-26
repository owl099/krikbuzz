CREATE TABLE IF NOT EXISTS "innings_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" text NOT NULL,
	"round" integer NOT NULL,
	"innings" integer NOT NULL,
	"seq" integer NOT NULL,
	"summary" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gemini_requests" ADD COLUMN "purpose" text DEFAULT 'line' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "innings_summaries" ADD CONSTRAINT "innings_summaries_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "innings_summaries_once" ON "innings_summaries" USING btree ("match_id","round","innings");