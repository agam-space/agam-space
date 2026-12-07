ALTER TABLE "public_shares" ADD COLUMN "is_active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "public_shares" ADD COLUMN "max_access" integer;--> statement-breakpoint
ALTER TABLE "public_shares" ADD COLUMN "access_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "public_shares" ADD COLUMN "last_accessed_at" timestamp;--> statement-breakpoint
ALTER TABLE "public_shares" ADD COLUMN "last_ip" text;