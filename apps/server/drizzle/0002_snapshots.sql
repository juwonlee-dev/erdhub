CREATE TABLE "diagram_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"diagram_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"state" "bytea" NOT NULL,
	"entity_count" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "snapshot_kind_check" CHECK ("diagram_snapshots"."kind" in ('MANUAL', 'AUTO'))
);
--> statement-breakpoint
ALTER TABLE "diagram_snapshots" ADD CONSTRAINT "diagram_snapshots_diagram_id_diagrams_id_fk" FOREIGN KEY ("diagram_id") REFERENCES "public"."diagrams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagram_snapshots" ADD CONSTRAINT "diagram_snapshots_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "diagram_snapshots_diagram_id_kind_created_at_index" ON "diagram_snapshots" USING btree ("diagram_id","kind","created_at");