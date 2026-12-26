CREATE TABLE IF NOT EXISTS "gemini_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" text NOT NULL,
	"seq" integer NOT NULL,
	"asked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" text,
	"line" text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gemini_requests_asked_at" ON "gemini_requests" USING btree ("asked_at");