ALTER TABLE "files" ADD COLUMN "name_hint" text;--> statement-breakpoint
ALTER TABLE "folders" ADD COLUMN "name_hint" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "content_revision" bigint DEFAULT 0 NOT NULL;