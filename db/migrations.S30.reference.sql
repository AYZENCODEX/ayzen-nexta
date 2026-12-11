-- REFERENCE ONLY (not run, not in db/migrations). The real file comes from `npm run db:generate`; it should create the same objects.
CREATE TYPE "public"."vote_choice" AS ENUM('fire', 'keep');
CREATE TYPE "public"."vote_status" AS ENUM('awaiting_ceo', 'open', 'closed_fire', 'closed_keep', 'tied');
CREATE TABLE "votes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "subject_user_id" uuid NOT NULL,
  "reason" text NOT NULL,
  "status" "vote_status" DEFAULT 'awaiting_ceo' NOT NULL,
  "started_by" uuid NOT NULL,
  "ceo_approved_by" uuid,
  "closes_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE "vote_ballots" (
  "vote_id" uuid NOT NULL,
  "voter_id" uuid NOT NULL,
  "choice" "vote_choice" NOT NULL,
  "weight" numeric(12, 2) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "vote_ballots_vote_id_voter_id_pk" PRIMARY KEY("vote_id","voter_id")
);
ALTER TABLE "votes" ADD CONSTRAINT "votes_subject_user_id_users_id_fk" FOREIGN KEY ("subject_user_id") REFERENCES "public"."users"("id");
ALTER TABLE "votes" ADD CONSTRAINT "votes_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id");
ALTER TABLE "votes" ADD CONSTRAINT "votes_ceo_approved_by_users_id_fk" FOREIGN KEY ("ceo_approved_by") REFERENCES "public"."users"("id");
ALTER TABLE "vote_ballots" ADD CONSTRAINT "vote_ballots_vote_id_votes_id_fk" FOREIGN KEY ("vote_id") REFERENCES "public"."votes"("id") ON DELETE cascade;
ALTER TABLE "vote_ballots" ADD CONSTRAINT "vote_ballots_voter_id_users_id_fk" FOREIGN KEY ("voter_id") REFERENCES "public"."users"("id");
CREATE UNIQUE INDEX "votes_one_active_uq" ON "votes" ("subject_user_id") WHERE "votes"."status" in ('awaiting_ceo', 'open');
CREATE INDEX "votes_status_idx" ON "votes" ("status","created_at");
