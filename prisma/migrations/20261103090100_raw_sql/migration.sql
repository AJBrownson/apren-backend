-- Raw SQL that Prisma cannot express (see the notes at the bottom of prisma/schema.prisma).
-- Forward only.

-- Full text search: 'simple' config so English and Naija Pidgin both index.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Prisma created searchVector as a plain tsvector column. Replace it with a
-- generated column so it can never drift from the translation text.
ALTER TABLE "ListingTranslation" DROP COLUMN IF EXISTS "searchVector";
ALTER TABLE "ListingTranslation"
  ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce("name", '') || ' ' || coalesce("description", ''))
  ) STORED;
CREATE INDEX "ListingTranslation_search_idx" ON "ListingTranslation" USING GIN ("searchVector");
CREATE INDEX "ListingTranslation_name_trgm_idx" ON "ListingTranslation" USING GIN ("name" gin_trgm_ops);

-- Safety checks. These are the last line of defence behind the service layer.
ALTER TABLE "Guest" ADD CONSTRAINT "guest_points_nonnegative" CHECK ("pointsBalance" >= 0);
ALTER TABLE "RoomInventory" ADD CONSTRAINT "inv_room_bounds" CHECK ("bookedUnits" >= 0 AND "bookedUnits" <= "totalUnits");
ALTER TABLE "DiningSlot" ADD CONSTRAINT "inv_dining_bounds" CHECK ("bookedCovers" >= 0 AND "bookedCovers" <= "capacity");
ALTER TABLE "ExperienceSession" ADD CONSTRAINT "inv_session_bounds" CHECK ("bookedSeats" >= 0 AND "bookedSeats" <= "capacity");
ALTER TABLE "Booking" ADD CONSTRAINT "booking_money_nonnegative" CHECK ("subtotalKobo" >= 0 AND "cashAmountKobo" >= 0 AND "commissionKobo" >= 0 AND "partnerNetKobo" >= 0);
ALTER TABLE "Review" ADD CONSTRAINT "review_rating_range" CHECK ("rating" BETWEEN 1 AND 5);
ALTER TABLE "Listing" ADD CONSTRAINT "listing_points_percent" CHECK ("maxPointsPercent" BETWEEN 0 AND 100);

-- Row Level Security on every public table, with no policies. The backend connects
-- as a privileged role and bypasses RLS; the public anon key can read nothing.
-- Re-run this block in every later migration that adds a table.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename NOT LIKE '\_prisma%'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
  END LOOP;
END
$$;
