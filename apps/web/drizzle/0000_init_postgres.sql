-- IF NOT EXISTS: the migration runner makes this schema first, to hold its
-- own record of which migrations have run (maps_enhancement_suite.__drizzle_migrations).
CREATE SCHEMA IF NOT EXISTS "maps_enhancement_suite";
--> statement-breakpoint
CREATE TABLE "maps_enhancement_suite"."criteria" (
	"id" text PRIMARY KEY NOT NULL,
	"type_id" text NOT NULL,
	"label" text NOT NULL,
	"low_label" text NOT NULL,
	"high_label" text NOT NULL,
	"weight" double precision DEFAULT 1 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."criteria" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "maps_enhancement_suite"."extension_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"label" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "extension_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."extension_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "maps_enhancement_suite"."origins" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"emoji" text DEFAULT '🏠' NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."origins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "maps_enhancement_suite"."place_type_tags" (
	"place_id" text NOT NULL,
	"type_id" text NOT NULL,
	CONSTRAINT "place_type_tags_place_id_type_id_pk" PRIMARY KEY("place_id","type_id")
);
--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."place_type_tags" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "maps_enhancement_suite"."place_types" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"emoji" text NOT NULL,
	"color" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"google_list_name" text,
	"note_shows_ratings" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."place_types" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "maps_enhancement_suite"."places" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"address" text,
	"notes" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"osm_id" text,
	"google_fid" text,
	"google_name" text,
	"google_place_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."places" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "maps_enhancement_suite"."ratings" (
	"place_id" text NOT NULL,
	"criterion_id" text NOT NULL,
	"value" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ratings_place_id_criterion_id_pk" PRIMARY KEY("place_id","criterion_id")
);
--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."ratings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "maps_enhancement_suite"."settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "maps_enhancement_suite"."travel_times" (
	"origin_id" text NOT NULL,
	"place_id" text NOT NULL,
	"mode" text NOT NULL,
	"seconds" integer NOT NULL,
	"meters" integer NOT NULL,
	"provider" text NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "travel_times_origin_id_place_id_mode_pk" PRIMARY KEY("origin_id","place_id","mode")
);
--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."travel_times" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "maps_enhancement_suite"."visits" (
	"id" text PRIMARY KEY NOT NULL,
	"place_id" text NOT NULL,
	"type_id" text,
	"visited_at" timestamp with time zone NOT NULL,
	"rating" integer,
	"note" text
);
--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."visits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."criteria" ADD CONSTRAINT "criteria_type_id_place_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "maps_enhancement_suite"."place_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."place_type_tags" ADD CONSTRAINT "place_type_tags_place_id_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "maps_enhancement_suite"."places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."place_type_tags" ADD CONSTRAINT "place_type_tags_type_id_place_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "maps_enhancement_suite"."place_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."ratings" ADD CONSTRAINT "ratings_place_id_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "maps_enhancement_suite"."places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."ratings" ADD CONSTRAINT "ratings_criterion_id_criteria_id_fk" FOREIGN KEY ("criterion_id") REFERENCES "maps_enhancement_suite"."criteria"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."travel_times" ADD CONSTRAINT "travel_times_origin_id_origins_id_fk" FOREIGN KEY ("origin_id") REFERENCES "maps_enhancement_suite"."origins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."travel_times" ADD CONSTRAINT "travel_times_place_id_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "maps_enhancement_suite"."places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."visits" ADD CONSTRAINT "visits_place_id_places_id_fk" FOREIGN KEY ("place_id") REFERENCES "maps_enhancement_suite"."places"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maps_enhancement_suite"."visits" ADD CONSTRAINT "visits_type_id_place_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "maps_enhancement_suite"."place_types"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "criteria_type_id_idx" ON "maps_enhancement_suite"."criteria" USING btree ("type_id");--> statement-breakpoint
CREATE INDEX "place_type_tags_type_id_idx" ON "maps_enhancement_suite"."place_type_tags" USING btree ("type_id");--> statement-breakpoint
CREATE INDEX "ratings_criterion_id_idx" ON "maps_enhancement_suite"."ratings" USING btree ("criterion_id");--> statement-breakpoint
CREATE INDEX "travel_times_place_id_idx" ON "maps_enhancement_suite"."travel_times" USING btree ("place_id");--> statement-breakpoint
CREATE INDEX "visits_place_id_idx" ON "maps_enhancement_suite"."visits" USING btree ("place_id");--> statement-breakpoint
CREATE INDEX "visits_type_id_idx" ON "maps_enhancement_suite"."visits" USING btree ("type_id");