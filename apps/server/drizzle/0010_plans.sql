CREATE TABLE "plan_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"team_id" uuid,
	"plan" text NOT NULL,
	"expires_at" timestamp with time zone,
	"note" text DEFAULT '' NOT NULL,
	"granted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_grants_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "plan_grants_team_id_unique" UNIQUE("team_id"),
	CONSTRAINT "plan_grant_target_check" CHECK (("plan_grants"."user_id" is not null and "plan_grants"."team_id" is null and "plan_grants"."plan" = 'PRO')
        or ("plan_grants"."user_id" is null and "plan_grants"."team_id" is not null and "plan_grants"."plan" = 'TEAM'))
);
--> statement-breakpoint
CREATE TABLE "plan_limit_hits" (
	"day" date DEFAULT current_date NOT NULL,
	"plan" text NOT NULL,
	"limit_key" text NOT NULL,
	"hits" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "plan_limit_hits_day_plan_limit_key_pk" PRIMARY KEY("day","plan","limit_key")
);
--> statement-breakpoint
ALTER TABLE "plan_grants" ADD CONSTRAINT "plan_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_grants" ADD CONSTRAINT "plan_grants_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_grants" ADD CONSTRAINT "plan_grants_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;