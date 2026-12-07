ALTER TABLE "trusted_devices" ADD COLUMN "device_pq_public_key" text;--> statement-breakpoint
ALTER TABLE "trusted_devices" ADD COLUMN "encrypted_cmk_pq" text;--> statement-breakpoint
ALTER TABLE "user_keys" ADD COLUMN "identity_pq_public_key" text;