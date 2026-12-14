BEGIN;
ALTER TABLE public.customer_pickup_locations ADD COLUMN IF NOT EXISTS pickup_only_enabled boolean NOT NULL DEFAULT false;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.customer_pickup_locations'::regclass AND conname='customer_pickup_only_verified') THEN
    ALTER TABLE public.customer_pickup_locations ADD CONSTRAINT customer_pickup_only_verified CHECK (
      NOT pickup_only_enabled OR (NOT is_active AND NULLIF(btrim(address),'') IS NOT NULL AND latitude IS NULL AND longitude IS NULL)
    );
  END IF;
END $$;
INSERT INTO public.customer_pickup_locations(name,address,is_active,pickup_only_enabled)
VALUES ('Dagupan City - Bonuan Gueset','Bonuan Gueset, in front of Mommy''s Kitchenette, Dagupan City, Pangasinan',false,true)
ON CONFLICT(name) DO NOTHING;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.customer_pickup_locations WHERE name='Dagupan City - Bonuan Gueset'
      AND address='Bonuan Gueset, in front of Mommy''s Kitchenette, Dagupan City, Pangasinan'
      AND pickup_only_enabled AND NOT is_active AND latitude IS NULL AND longitude IS NULL) THEN
    RAISE EXCEPTION 'Bonuan pickup row differs from approved configuration';
  END IF;
END $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
