-- Keep the historical PAMMA row and saved order snapshots intact.
-- Bonuan Gueset is pickup-only until a dispatch map pin is verified.
BEGIN;
INSERT INTO public.customer_pickup_locations (name, address, is_active)
VALUES ('Dagupan City - Bonuan Gueset', 'In front of Mommy''s Kitchenette, Bonuan Gueset, Dagupan City, Pangasinan', true)
ON CONFLICT (name) DO UPDATE SET address = EXCLUDED.address, is_active = true, updated_at = now();
UPDATE public.customer_pickup_locations SET is_active = false, updated_at = now()
WHERE name = 'Dagupan City - Perez Blvd. (PAMMA)' AND is_active;
COMMIT;
