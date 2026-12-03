begin;
create schema if not exists roma_rd;
revoke all on schema roma_rd from public, anon, authenticated;
create table if not exists roma_rd.access_log (
 revision bigint generated always as identity primary key,
 settings jsonb not null, actor uuid, recorded timestamptz default now()
);
insert into roma_rd.access_log(settings)
select jsonb_build_object('supervisor',defaults,'asst_supervisor',defaults)
from (values ('["dashboard","upcoming","ingredients","procedure","finish","trials","photos","print"]'::jsonb)) t(defaults)
where not exists(select from roma_rd.access_log);

create table if not exists roma_rd.products(
 id uuid primary key default gen_random_uuid(), version int default 1,
 approved int, archived boolean default false
);
create table if not exists roma_rd.versions(
 product uuid references roma_rd.products, version int, recipe jsonb not null,
 actor uuid, recorded timestamptz default now(), primary key(product,version)
);
create table if not exists roma_rd.events(
 id uuid primary key default gen_random_uuid(), product uuid, version int,
 action text not null, notes text, actor uuid, recorded timestamptz default now(),
 foreign key(product,version) references roma_rd.versions
);
create table if not exists roma_rd.images(
 id uuid primary key default gen_random_uuid(), product uuid, version int,
 section text, content text not null, actor uuid, recorded timestamptz default now(),
 foreign key(product,version) references roma_rd.versions
);
revoke all on all tables in schema roma_rd from public, anon, authenticated;
create or replace function public.roma_rd_request(p_role text,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog,roma_rd,pg_temp as $$
declare
 uid uuid := auth.uid();
 owner_access boolean := p_role='owner';
 policy access_log%rowtype;
 rights jsonb;
 item products%rowtype;
 target uuid := (p_data->>'id')::uuid;
 ver int := (p_data->>'version')::int;
 doc jsonb := p_data->'recipe';
 section_name text := p_data->>'section';
 result jsonb;
begin
 if uid is null or p_role is null or p_role not in ('owner','supervisor','asst_supervisor')
 or not exists(select from public.admin_users u where u.auth_user_id=uid and u.is_active
 and p_role=any(regexp_split_to_array(lower(concat_ws(',',u.role,u.extra_roles)), '\s*,\s*')))
 then raise exception 'R&D access denied'; end if;
 if p_action='permissions' and owner_access then lock table access_log in exclusive mode; end if;
 select * into policy from access_log order by revision desc limit 1;
 rights := policy.settings->p_role;
 if p_action='permissions' and owner_access then
   if policy.revision is distinct from (p_data->>'revision')::bigint then raise exception 'Permissions changed. Reload first.'; end if;
   if jsonb_typeof(p_data->'settings'->'supervisor') is distinct from 'array'
   or jsonb_typeof(p_data->'settings'->'asst_supervisor') is distinct from 'array' then raise exception 'Invalid settings'; end if;
   insert into access_log(settings,actor) values(p_data->'settings',uid);
   return 'true';
 end if;
 if not owner_access and not coalesce(rights ? 'dashboard',false) then raise exception 'R&D dashboard access disabled'; end if;
 if p_action='list' then
   select jsonb_agg(jsonb_build_object('id',p.id,'name',v.recipe->>'name','version',v.version,
    'approved',p.approved,'stage',v.recipe->>'stage','archived',p.archived) order by v.recipe->>'name') into result
   from products p join versions v on v.product=p.id and v.version=case when owner_access or rights ? 'upcoming' then p.version else p.approved end
   where owner_access or not p.archived;
   return jsonb_build_object('rights',rights,'products',coalesce(result,'[]')) ||
    case when owner_access then jsonb_build_object('settings',policy.settings,'revision',policy.revision,
    'history',(select jsonb_agg(h) from (select * from access_log order by revision desc limit 30) h)) else '{}' end;
 end if;
 if p_action='create' and (owner_access or rights ? 'create') then
   if nullif(trim(p_data->>'name'),'') is null then raise exception 'Enter a product name'; end if;
   insert into products default values returning id into target;
   insert into versions(product,version,recipe,actor) values(target,1,jsonb_build_object('name',trim(p_data->>'name'),'stage','Concept'),uid);
   return to_jsonb(target);
 end if;
 select * into item from products where id=target for update;
 if not found or (item.archived and not owner_access) or ver is null or ver<1 or ver>item.version
 or (not owner_access and not (rights ? 'upcoming') and ver is distinct from item.approved)
 then raise exception 'Product unavailable. Reload R&D.'; end if;
 if p_action='read' then
   select recipe into doc from versions where product=target and version=ver;
   if not owner_access then
     if not rights ? 'ingredients' then doc:=doc-'ingredients'; end if;
     if not rights ? 'procedure' then doc:=doc-'procedure'; end if;
     if not rights ? 'finish' then doc:=doc-'finish'; end if;
     if not rights ? 'cost' then doc:=doc-'cost'; end if;
   end if;
   return jsonb_build_object('recipe',doc,
    'events',(select coalesce(jsonb_agg(e order by recorded desc),'[]') from events e where product=target and version=ver and (owner_access or rights ? 'trials' or action<>'trials')),
    'images',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'section',section) order by recorded),'[]') from images where product=target and version=ver and (owner_access or rights ? section or (section='guide' and rights ?& array['ingredients','procedure','finish']))));
 end if;
 if p_action='image' then
   select to_jsonb(content) into result from images where id=(p_data->>'image')::uuid and product=target and version=ver
    and (owner_access or rights ? section or (section='guide' and rights ?& array['ingredients','procedure','finish']));
   if result is null then raise exception 'Image unavailable'; end if;
   return result;
 end if;
 if not owner_access and not coalesce(rights ? p_action,false) then raise exception 'Permission denied'; end if;
 if ver<>item.version and not (p_action in ('trials','photos') and ver=item.approved) then raise exception 'Version changed. Reload first.'; end if;
 if item.archived and p_action<>'archive' then raise exception 'Restore this product first'; end if;
 case p_action
 when 'edit' then
   if nullif(trim(doc->>'name'),'') is null or jsonb_typeof(doc)<>'object' then raise exception 'Enter a product name'; end if;
   if not owner_access and exists(select from jsonb_object_keys(doc) k where k not in ('name','stage') and (k not in ('ingredients','procedure','finish','cost') or not rights ? k)) then raise exception 'Restricted field'; end if;
   insert into versions(product,version,recipe,actor) select target,ver+1,recipe||doc,uid from versions where product=target and version=ver;
   update products set version=ver+1 where id=target;
 when 'approve' then
   if not exists(select from versions where product=target and version=ver and recipe->>'stage'='Ready for review'
    and trim(recipe->>'ingredients')<>'' and trim(recipe->>'procedure')<>'' and trim(recipe->>'finish')<>'')
    or not exists(select from events where product=target and version=ver and action='trials')
    then raise exception 'Complete ingredients, procedure, finish and a trial on this version. Set Ready for review before approval.'; end if;
   update products set approved=ver where id=target;
 when 'archive' then
   if item.archived is distinct from (p_data->>'archived')::boolean then raise exception 'Archive status changed. Reload.'; end if;
   update products set archived=not archived where id=target;
 when 'photos' then
   if section_name is null or section_name not in ('procedure','finish','trials') or (not owner_access and not rights ? section_name)
    or coalesce(length(p_data->>'content'),0)>1500000 or coalesce(p_data->>'content','') !~ '^data:image/webp;base64,[A-Za-z0-9+/=]+$' then raise exception 'Invalid photo or section'; end if;
   insert into images(product,version,section,content,actor) values(target,ver,section_name,p_data->>'content',uid);
 when 'trials' then
   if nullif(trim(p_data->>'notes'),'') is null then raise exception 'Enter trial observations'; end if;
 else raise exception 'Unknown operation';
 end case;
 insert into events(product,version,action,notes,actor) values(target,ver,p_action,case when p_action='trials' then p_data->>'notes' end,uid);
 return 'true';
end $$;
revoke all on function public.roma_rd_request(text,text,jsonb) from public, anon;
grant execute on function public.roma_rd_request(text,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
