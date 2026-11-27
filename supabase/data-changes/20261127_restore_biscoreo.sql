BEGIN;
DO $restore$
DECLARE
  original_id uuid;
BEGIN
  SELECT id INTO STRICT original_id FROM public.donut_variants
    WHERE lower(btrim(name)) = 'biscoreo' FOR UPDATE;
  UPDATE public.donut_variants SET is_active = true, selling_price = 28
    WHERE id = original_id AND (is_active IS DISTINCT FROM true OR selling_price IS DISTINCT FROM 28);
END $restore$;
COMMIT;
