CREATE TABLE "diagram_docs" (
	"diagram_id" uuid PRIMARY KEY NOT NULL,
	"state" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "diagram_shares" (
	"diagram_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "diagram_shares_diagram_id_user_id_pk" PRIMARY KEY("diagram_id","user_id"),
	CONSTRAINT "share_role_check" CHECK ("diagram_shares"."role" in ('VIEWER', 'COMMENTER', 'EDITOR'))
);
--> statement-breakpoint
CREATE TABLE "diagrams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"general_access" text DEFAULT 'RESTRICTED' NOT NULL,
	"general_role" text DEFAULT 'VIEWER' NOT NULL,
	"entity_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "general_access_check" CHECK ("diagrams"."general_access" in ('RESTRICTED', 'LINK', 'PUBLIC')),
	CONSTRAINT "general_role_check" CHECK ("diagrams"."general_role" in ('VIEWER', 'COMMENTER'))
);
--> statement-breakpoint
ALTER TABLE "diagram_docs" ADD CONSTRAINT "diagram_docs_diagram_id_diagrams_id_fk" FOREIGN KEY ("diagram_id") REFERENCES "public"."diagrams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagram_shares" ADD CONSTRAINT "diagram_shares_diagram_id_diagrams_id_fk" FOREIGN KEY ("diagram_id") REFERENCES "public"."diagrams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagram_shares" ADD CONSTRAINT "diagram_shares_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagrams" ADD CONSTRAINT "diagrams_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "diagram_shares_user_id_index" ON "diagram_shares" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "diagrams_owner_id_updated_at_index" ON "diagrams" USING btree ("owner_id","updated_at");