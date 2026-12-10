ALTER TABLE "redirection_instances"
ADD COLUMN IF NOT EXISTS "logging_channel_id" bigint;
