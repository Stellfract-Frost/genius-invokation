ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "username" text;
--> statement-breakpoint
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "passwordHash" text;
--> statement-breakpoint
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "avatarUrl" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "User_username_key" ON "User" USING btree ("username");
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "local_user_id_seq" INCREMENT BY -1 MAXVALUE -1 START WITH -1;
