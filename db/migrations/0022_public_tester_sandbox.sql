-- Public Tester Sandbox: frozen read-only demo snapshot + isolated guest writes + guest pairing tokens.
-- All existing curated records default to DEMO_SNAPSHOT_PRINCIPAL_ID ('00000000-0000-4000-8000-000000000000').

ALTER TABLE "auth"."session"
  ADD COLUMN IF NOT EXISTS "role" text NOT NULL DEFAULT 'owner',
  ADD COLUMN IF NOT EXISTS "display_name" text,
  ADD COLUMN IF NOT EXISTS "last_seen_at" timestamptz NOT NULL DEFAULT now();
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'session_role_check') THEN
    ALTER TABLE "auth"."session"
      ADD CONSTRAINT "session_role_check" CHECK ("role" IN ('owner', 'guest'));
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "session_role_expires_idx" ON "auth"."session" USING btree ("role", "expires_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auth"."guest_capture_token" (
  "id" uuid PRIMARY KEY NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "principal_id" uuid NOT NULL,
  "display_name" text,
  "capture_count" integer NOT NULL DEFAULT 0,
  "max_captures" integer NOT NULL DEFAULT 25,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL,
  "revoked_at" timestamptz,
  CONSTRAINT "guest_capture_token_hash" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "guest_capture_token_counts" CHECK ("capture_count" >= 0 AND "max_captures" BETWEEN 1 AND 200),
  CONSTRAINT "guest_capture_token_expiry" CHECK ("expires_at" > "created_at")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "guest_capture_token_principal_idx"
  ON "auth"."guest_capture_token" USING btree ("principal_id", "revoked_at");
--> statement-breakpoint
ALTER TABLE "public"."object_ref"
  ADD COLUMN IF NOT EXISTS "owner_principal_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000000';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "object_ref_owner_tier_kind_idx"
  ON "public"."object_ref" USING btree ("owner_principal_id", "attention_tier", "kind", "id")
  WHERE "archived_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "public"."artifact"
  ADD COLUMN IF NOT EXISTS "owner_principal_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000000';
--> statement-breakpoint
DROP INDEX IF EXISTS "public"."artifact_urn_idx";
--> statement-breakpoint
ALTER TABLE "public"."artifact" DROP CONSTRAINT IF EXISTS "artifact_migration_key_unique";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "artifact_owner_urn_idx"
  ON "public"."artifact" USING btree ("owner_principal_id", "urn")
  WHERE "urn" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "artifact_owner_migration_key_idx"
  ON "public"."artifact" USING btree ("owner_principal_id", "migration_key")
  WHERE "migration_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "artifact_owner_principal_idx"
  ON "public"."artifact" USING btree ("owner_principal_id", "captured_at" DESC);
--> statement-breakpoint
ALTER TABLE "public"."person"
  ADD COLUMN IF NOT EXISTS "owner_principal_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000000';
--> statement-breakpoint
DROP INDEX IF EXISTS "public"."person_profile_url_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "person_owner_profile_url_idx"
  ON "public"."person" USING btree ("owner_principal_id", "profile_url")
  WHERE "profile_url" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "person_owner_principal_idx"
  ON "public"."person" USING btree ("owner_principal_id", "first_captured_at" DESC);
--> statement-breakpoint
ALTER TABLE "public"."source_identity"
  ADD COLUMN IF NOT EXISTS "owner_principal_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000000';
--> statement-breakpoint
ALTER TABLE "public"."source_identity" DROP CONSTRAINT IF EXISTS "source_identity_key_unique";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "source_identity_owner_key_unique"
  ON "public"."source_identity" USING btree ("owner_principal_id", "adapter_id", "identity_kind", "external_key");
--> statement-breakpoint
ALTER TABLE "public"."snapshot"
  ADD COLUMN IF NOT EXISTS "owner_principal_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000000';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "snapshot_owner_principal_idx"
  ON "public"."snapshot" USING btree ("owner_principal_id", "captured_at" DESC);
--> statement-breakpoint
ALTER TABLE "public"."capture_request"
  ADD COLUMN IF NOT EXISTS "owner_principal_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000000';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "capture_request_owner_principal_idx"
  ON "public"."capture_request" USING btree ("owner_principal_id", "received_at" DESC);
--> statement-breakpoint
ALTER TABLE "public"."note"
  ADD COLUMN IF NOT EXISTS "owner_principal_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000000';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_owner_principal_idx"
  ON "public"."note" USING btree ("owner_principal_id");
--> statement-breakpoint
ALTER TABLE "public"."saved_query"
  ADD COLUMN IF NOT EXISTS "owner_principal_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000000';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "saved_query_owner_principal_idx"
  ON "public"."saved_query" USING btree ("owner_principal_id");
