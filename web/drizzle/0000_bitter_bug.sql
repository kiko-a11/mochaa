CREATE TYPE "public"."chat_billing_status" AS ENUM('reserved', 'confirmed', 'released', 'estimated');--> statement-breakpoint
CREATE TYPE "public"."chat_history_status" AS ENUM('success', 'failed', 'safety_rejected');--> statement-breakpoint
CREATE TYPE "public"."chat_processing_status" AS ENUM('processing', 'completed', 'failed', 'expired', 'budget_rejected');--> statement-breakpoint
CREATE TABLE "chat_histories" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"status" "chat_history_status" NOT NULL,
	"user_message" text,
	"assistant_reply" text,
	"rejection_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_histories_payload" CHECK (
    ("chat_histories"."status" = 'success' AND "chat_histories"."user_message" IS NOT NULL
      AND "chat_histories"."assistant_reply" IS NOT NULL AND "chat_histories"."rejection_reason" IS NULL)
    OR ("chat_histories"."status" = 'failed' AND "chat_histories"."user_message" IS NOT NULL
      AND "chat_histories"."assistant_reply" IS NULL AND "chat_histories"."rejection_reason" IS NULL)
    OR ("chat_histories"."status" = 'safety_rejected' AND "chat_histories"."rejection_reason" IS NOT NULL
      AND ("chat_histories"."user_message" IS NULL OR "chat_histories"."assistant_reply" IS NULL))
  )
);
--> statement-breakpoint
CREATE TABLE "chat_requests" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"year_month" varchar(7) NOT NULL,
	"processing_status" "chat_processing_status" NOT NULL,
	"billing_status" "chat_billing_status" NOT NULL,
	"reserved_amount" numeric(16, 9) NOT NULL,
	"actual_amount" numeric(16, 9),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "chat_requests_year_month_format" CHECK ("chat_requests"."year_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "chat_requests_amounts_nonnegative" CHECK (
    "chat_requests"."reserved_amount" >= 0 AND "chat_requests"."reserved_amount" <> 'NaN'::numeric
    AND ("chat_requests"."actual_amount" IS NULL OR ("chat_requests"."actual_amount" >= 0 AND "chat_requests"."actual_amount" <> 'NaN'::numeric))
  ),
	CONSTRAINT "chat_requests_confirmed_actual" CHECK (("chat_requests"."billing_status" = 'confirmed') = ("chat_requests"."actual_amount" IS NOT NULL)),
	CONSTRAINT "chat_requests_expiry" CHECK (
    ("chat_requests"."processing_status" <> 'processing' OR "chat_requests"."expires_at" IS NOT NULL)
    AND ("chat_requests"."expires_at" IS NULL OR "chat_requests"."expires_at" > "chat_requests"."created_at")
  ),
	CONSTRAINT "chat_requests_rejected_zero" CHECK (
    "chat_requests"."processing_status" <> 'budget_rejected'
    OR ("chat_requests"."billing_status" = 'released' AND "chat_requests"."reserved_amount" = 0 AND "chat_requests"."expires_at" IS NULL)
  )
);
