CREATE TABLE "poll_votes" (
	"poll_id" integer,
	"user_id" bigint,
	"answer_index" integer,
	CONSTRAINT "poll_votes_pkey" PRIMARY KEY("poll_id","user_id","answer_index")
);
--> statement-breakpoint
CREATE TABLE "polls" (
	"id" serial PRIMARY KEY,
	"guild_id" bigint NOT NULL,
	"channel_id" bigint NOT NULL,
	"message_id" bigint,
	"question" text NOT NULL,
	"answers" text[] NOT NULL,
	"allow_multiselect" boolean DEFAULT false NOT NULL,
	"anonymous" boolean DEFAULT false NOT NULL,
	"created_by" bigint NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "poll_votes" ADD CONSTRAINT "poll_votes_poll_id_polls_id_fkey" FOREIGN KEY ("poll_id") REFERENCES "polls"("id") ON DELETE CASCADE;