ALTER TABLE "appointments" ADD COLUMN "deposit_cop" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "paid_cop" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE "appointments" SET "paid_cop" = "price_cop" WHERE "payment_status" = 'pagado';
