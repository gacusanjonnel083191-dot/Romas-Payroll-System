-- Align payment authorization with the permission used by staff-pay.
-- Preserve the installed payment, receipt, and idempotency logic and its grants.
do $migration$
declare
  definition text := pg_get_functiondef('public.customer_record_paid_sale(uuid,text,text,uuid)'::regprocedure);
  previous_guard text := $guard$select 1 from public.admin_users a where a.id = p_actor_admin_user_id
      and a.is_active = true and lower(a.role) in ('owner','supervisor','asst_supervisor')$guard$;
  ordering_guard text := $guard$select 1 from public.admin_users a
    join public.customer_order_staff_permissions p on p.admin_user_id = a.id
    where a.id = p_actor_admin_user_id and a.is_active and a.auth_user_id is not null
      and p.access_level = 'full'$guard$;
begin
  if strpos(definition, previous_guard) > 0 then
    execute replace(definition, previous_guard, ordering_guard);
  elsif strpos(definition, ordering_guard) = 0 then
    raise exception 'Unrecognized payment authorization check. Review the installed function.';
  end if;
end $migration$;
