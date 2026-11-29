ALTER TABLE "post_renditions" ADD COLUMN "card" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "image" text DEFAULT '' NOT NULL;