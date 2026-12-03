-- Only explicitly delegated users may post physical counts immediately.
create schema if not exists private;
create table if not exists private.crate_direct_count_users (
  admin_user_id uuid primary key references public.admin_users(id) on delete cascade,
  granted_at timestamptz not null default now()
);
alter table private.crate_direct_count_users enable row level security;
revoke all on private.crate_direct_count_users from public, anon, authenticated;
do $migration$
declare
  definition text := pg_get_functiondef('public.crate_inventory_save(uuid,text,uuid,integer,integer,date,text,text,text,uuid,uuid)'::regprocedure);
begin
  if strpos(definition, 'st:=case when owner_role then ''approved'' else ''pending'' end;') = 0
     or strpos(definition, 'if owner_role then') = 0 then
    raise exception 'Unexpected crate inventory function definition';
  end if;
  definition := replace(definition, 'owner_role boolean;', 'owner_role boolean; direct_count boolean;');
  definition := replace(definition, 'owner_role := public.business_control_has_role(array[''owner'']);',
    'owner_role := public.business_control_has_role(array[''owner'']);
 direct_count := owner_role or exists (
   select 1 from private.crate_direct_count_users g
   join public.admin_users au on au.id=g.admin_user_id
   where au.auth_user_id=auth.uid() and au.is_active
 );');
  definition := replace(definition, 'st:=case when owner_role then ''approved'' else ''pending'' end;', 'st:=case when direct_count then ''approved'' else ''pending'' end;');
  definition := replace(definition, 'if owner_role then', 'if direct_count then');
  if strpos(definition, 'direct_count := owner_role or exists') = 0 then
    raise exception 'Direct count permission was not installed';
  end if;
  execute definition;
end
$migration$;
