-- Rename the existing seasonal boxes in place. IDs, prices, stock, and production quantities stay intact.
-- Historical invoice and sale item snapshots keep the names printed when they were issued.
begin;
select pg_advisory_xact_lock(hashtext('romas_christmas_donut_boxes_20261205'));
do $catalog$
declare
  box record;
  variant_id uuid;
begin
  for box in select * from (values
    ('Spooky Donuts - 6-piece box','Christmas Donuts - 6-piece box','SPOOKY-6','CHRISTMAS-6',160),
    ('Spooky Donuts - 12-piece box','Christmas Donuts - 12-piece box','SPOOKY-12','CHRISTMAS-12',315)
  ) as b(old_name,new_name,old_sku,new_sku,price)
  loop
    if (select count(*) from public.donut_variants
        where name in (box.old_name,box.new_name)) <> 1
      or (select count(*) from public.donut_variants
        where name in (box.old_name,box.new_name) and category='Seasonal Boxes'
          and selling_price=box.price and pieces_per_batch=1 and is_active is true) <> 1 then
      raise exception 'Seasonal master product is missing or differs from approved setup: %',box.old_name;
    end if;
    select id into variant_id from public.donut_variants
      where name in (box.old_name,box.new_name) and category='Seasonal Boxes';
    if (select count(*) from public.recipe_vault where linked_variant_id=variant_id
        and recipe_code in (box.old_sku||'-2026',box.new_sku||'-2026')
        and selling_price=box.price) <> 1 then
      raise exception 'Seasonal recipe is missing or differs from approved setup: %',box.old_name;
    end if;
    if not exists (select 1 from public.pos_products
        where sku in (box.old_sku,box.new_sku))
      or exists (select 1 from public.pos_products
        where sku in (box.old_sku,box.new_sku)
          and (product_name not in (box.old_name,box.new_name) or selling_price<>box.price)) then
      raise exception 'Seasonal POS product is missing or differs from approved setup: %',box.old_name;
    end if;

    update public.donut_variants
      set name=box.new_name,
          cost_override_notes=replace(cost_override_notes,'Halloween','Christmas')
      where id=variant_id;
    update public.pos_products
      set product_name=box.new_name,sku=box.new_sku
      where sku in (box.old_sku,box.new_sku);
    update public.recipe_vault
      set product_name=box.new_name,recipe_code=box.new_sku||'-2026',
          procedure=replace(procedure,'Halloween','Christmas'),
          finishing_instructions=replace(finishing_instructions,'Halloween','Christmas')
      where linked_variant_id=variant_id;
  end loop;
end $catalog$;
commit;
