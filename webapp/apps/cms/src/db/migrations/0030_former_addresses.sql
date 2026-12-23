CREATE TABLE "post_former_addresses" (
	"lang" text NOT NULL,
	"slug" text NOT NULL,
	"post_id" uuid NOT NULL,
	"moved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_former_addresses_lang_slug_pk" PRIMARY KEY("lang","slug")
);
--> statement-breakpoint
ALTER TABLE "post_former_addresses" ADD CONSTRAINT "post_former_addresses_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "post_former_addresses_post" ON "post_former_addresses" USING btree ("post_id");