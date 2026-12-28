begin;
create function private.confidential_hr_actor_id(required_role text)
returns uuid language sql stable security definer set search_path = ''
as $$
 select case when count(*)=1 then (array_agg(id))[1] else null end
 from public.admin_users
 where is_active and auth_user_id=(select auth.uid()) and role=required_role
$$;
revoke all on function private.confidential_hr_actor_id(text) from public, anon;
grant execute on function private.confidential_hr_actor_id(text) to authenticated;
create function private.is_confidential_hr_supervisor(viewer uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
 select exists(select 1 from public.admin_users where id=viewer and is_active and auth_user_id is not null and role='supervisor')
$$;
revoke all on function private.is_confidential_hr_supervisor(uuid) from public, anon;
grant execute on function private.is_confidential_hr_supervisor(uuid) to authenticated;
create table public.confidential_hr_pdfs (
 id uuid primary key default gen_random_uuid(),
 file_name text not null check (char_length(file_name) between 5 and 180 and file_name ~* '\.pdf$' and file_name !~ '[[:cntrl:]/]'),
 viewer_id uuid references public.admin_users(id),
 print_requested boolean not null default false check (not print_requested or viewer_id is not null),
 ready boolean not null default false,
 created_at timestamptz not null default now()
);
alter table public.confidential_hr_pdfs enable row level security;
revoke all on public.confidential_hr_pdfs from public, anon, authenticated;
grant select, insert, delete on public.confidential_hr_pdfs to authenticated;
grant update (viewer_id,print_requested,ready) on public.confidential_hr_pdfs to authenticated;
create policy confidential_hr_metadata_read on public.confidential_hr_pdfs for select to authenticated
 using ((select private.confidential_hr_actor_id('owner')) is not null or (ready and viewer_id=(select private.confidential_hr_actor_id('supervisor'))));
create policy confidential_hr_metadata_stage on public.confidential_hr_pdfs for insert to authenticated
 with check ((select private.confidential_hr_actor_id('owner')) is not null and not ready and (viewer_id is null or private.is_confidential_hr_supervisor(viewer_id)));
create policy confidential_hr_metadata_change on public.confidential_hr_pdfs for update to authenticated
 using ((select private.confidential_hr_actor_id('owner')) is not null)
 with check ((select private.confidential_hr_actor_id('owner')) is not null and (viewer_id is null or private.is_confidential_hr_supervisor(viewer_id)));
create policy confidential_hr_metadata_cleanup on public.confidential_hr_pdfs for delete to authenticated
 using ((select private.confidential_hr_actor_id('owner')) is not null and not ready);
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values ('confidential-hr-pdfs','confidential-hr-pdfs',false,5242880,array['application/pdf']);
create policy confidential_hr_file_read on storage.objects for select to authenticated
 using (bucket_id='confidential-hr-pdfs' and exists (select 1 from public.confidential_hr_pdfs d where name=d.id::text||'.pdf'));
create policy confidential_hr_file_upload on storage.objects for insert to authenticated
 with check (bucket_id='confidential-hr-pdfs' and (select private.confidential_hr_actor_id('owner')) is not null
 and exists (select 1 from public.confidential_hr_pdfs d where not d.ready and name=d.id::text||'.pdf'));
create policy confidential_hr_file_cleanup on storage.objects for delete to authenticated
 using (bucket_id='confidential-hr-pdfs' and (select private.confidential_hr_actor_id('owner')) is not null
 and exists (select 1 from public.confidential_hr_pdfs d where not d.ready and name=d.id::text||'.pdf'));
create function public.list_confidential_hr_pdf_viewers()
returns table(id uuid,full_name text) language sql stable security definer set search_path=''
as $$
 select au.id, au.full_name from public.admin_users au
 where (select private.confidential_hr_actor_id('owner')) is not null
 and au.role='supervisor' and au.is_active and au.auth_user_id is not null order by au.full_name
$$;
revoke all on function public.list_confidential_hr_pdf_viewers() from public, anon;
grant execute on function public.list_confidential_hr_pdf_viewers() to authenticated;
create function public.has_confidential_hr_print_request()
returns boolean language sql stable security invoker set search_path=''
as $$
 select exists (select 1 from public.confidential_hr_pdfs
 where ready and print_requested and viewer_id=(select private.confidential_hr_actor_id('supervisor')))
$$;
revoke all on function public.has_confidential_hr_print_request() from public, anon;
grant execute on function public.has_confidential_hr_print_request() to authenticated;
commit;
