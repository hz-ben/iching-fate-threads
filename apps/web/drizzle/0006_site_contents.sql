CREATE TABLE IF NOT EXISTS "site_contents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "slug" text NOT NULL,
  "content_type" text NOT NULL,
  "status" text DEFAULT 'draft' NOT NULL,
  "category" text,
  "title_zh" text,
  "title_en" text,
  "summary_zh" text,
  "summary_en" text,
  "body_zh" text,
  "body_en" text,
  "cover_image_url" text,
  "video_url" text,
  "cta_label_zh" text,
  "cta_label_en" text,
  "cta_url" text,
  "is_pinned" boolean DEFAULT false NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "publish_at" timestamp with time zone,
  "expire_at" timestamp with time zone,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "site_contents_type_chk" CHECK ("content_type" IN ('notice', 'guide', 'promo')),
  CONSTRAINT "site_contents_status_chk" CHECK ("status" IN ('draft', 'published', 'archived'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "site_contents_slug_uq" ON "site_contents" USING btree ("slug");
CREATE INDEX IF NOT EXISTS "site_contents_type_status_idx" ON "site_contents" USING btree ("content_type", "status", "sort_order");
