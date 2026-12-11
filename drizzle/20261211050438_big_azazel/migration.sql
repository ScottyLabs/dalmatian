CREATE TABLE "poll_settings" (
	"guild_id" bigint PRIMARY KEY,
	"channel_id" bigint NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
