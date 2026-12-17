-- Add only the already-approved ₱270 Christmas 20-piece box to the invoice catalog.
-- Does not touch online orders, historical invoices, POS products, or existing prices.
begin;
select pg_advisory_xact_lock(hashtext('romas_christmas_20_manual_invoice_catalog'));
insert into public.donut_variants (name, category, selling_price, pieces_per_batch, is_active)
select 'Christmas Donut Box · 20 pcs', 'Seasonal Boxes', 270, 1, true
where not exists (
  select 1 from public.donut_variants where name = 'Christmas Donut Box · 20 pcs'
);
do $check$
begin
  if (select count(*) from public.donut_variants where name='Christmas Donut Box · 20 pcs') <> 1
    or not exists (select 1 from public.donut_variants
      where name='Christmas Donut Box · 20 pcs' and category='Seasonal Boxes'
      and selling_price=270 and pieces_per_batch=1 and is_active is true) then
    raise exception 'Unexpected Christmas 20-piece box catalog setup; review before changing it.';
  end if;
end $check$;
commit;
