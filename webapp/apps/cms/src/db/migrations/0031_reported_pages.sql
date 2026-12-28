CREATE TABLE "reported_pages" (
	"path" text PRIMARY KEY NOT NULL,
	"lastmod" text,
	"missing_since" timestamp with time zone
);
