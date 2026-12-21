ALTER TABLE "matches" ADD COLUMN "dismiss_reason" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "hidden_companies" text[] DEFAULT '{}'::text[] NOT NULL;