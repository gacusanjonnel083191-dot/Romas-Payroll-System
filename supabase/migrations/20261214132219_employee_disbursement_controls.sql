begin;

alter table public.final_pay_records enable row level security;
alter table public.payroll_periods enable row level security;
revoke all on public.final_pay_records,public.payroll_periods from public,anon,authenticated;
grant select on public.final_pay_records to authenticated;
grant select,insert,update on public.payroll_periods to authenticated;
create policy settlement_staff_read on public.final_pay_records for select to authenticated
 using (private.cash_advance_admin_has_role(array['owner','payroll']));
create policy period_staff_read on public.payroll_periods for select to authenticated
 using (private.cash_advance_admin_has_role(array['owner','payroll']));
create policy period_staff_insert on public.payroll_periods for insert to authenticated
 with check (private.cash_advance_admin_has_role(array['owner','payroll']));
create policy period_staff_update on public.payroll_periods for update to authenticated
 using (private.cash_advance_admin_has_role(array['owner','payroll']))
 with check (private.cash_advance_admin_has_role(array['owner','payroll']));

-- New releases only. Historical signed cash receipts remain available.
alter table public.sil_manual_releases add constraint sil_new_release_cashless
 check (payment_method='online') not valid;

create table private.employee_payment_obligations(
 id uuid primary key default gen_random_uuid(),
 employee_id uuid not null references public.employees(id),
 advance_request bigint not null unique references public.cash_advance_requests(id),
 amount numeric(14,2) not null check(amount>0 and amount<'Infinity'::numeric),
 credited numeric(14,2) not null default 0 check(credited between 0 and amount),
 installments integer not null check(installments>0),
 computation jsonb not null,
 approved_bank jsonb not null,
 approved_by uuid not null,
 approved_at timestamptz not null default now(),
 ledger_id uuid unique references public.cash_advances(id)
);
create index employee_payments_employee on private.employee_payment_obligations(employee_id,approved_at);
create table private.employee_payment_attempts(
 id uuid primary key, obligation_id uuid not null references private.employee_payment_obligations(id),
 state text not null check(state in ('generated','submitted','failed','credited','void')),
 exported numeric(14,2) not null check(exported>0),
 credited numeric(14,2) not null default 0 check(credited between 0 and exported),
 bank_snapshot jsonb not null, created_at timestamptz not null default now(),
 submitted_ref text, credit_ref text, payment_date date
);
create unique index employee_payment_open_attempt on private.employee_payment_attempts(obligation_id)
 where state in ('generated','submitted');
create index employee_payment_attempt_history on private.employee_payment_attempts(obligation_id,created_at desc);
create unique index employee_bank_credit_reference on private.employee_payment_attempts(lower(btrim(credit_ref))) where credit_ref is not null;
create table private.employee_payment_events(
 id bigint generated always as identity primary key, obligation_id uuid not null references private.employee_payment_obligations(id),
 attempt_id uuid references private.employee_payment_attempts(id), actor uuid not null default auth.uid(),
 occurred_at timestamptz not null default now(), action text not null, before_state jsonb, after_state jsonb, evidence text
);
create index employee_payment_event_history on private.employee_payment_events(obligation_id,id);
create table private.employee_bank_changes(
 id bigint generated always as identity primary key, employee_id uuid not null,
 actor uuid not null default auth.uid(), occurred_at timestamptz not null default now(),
 old_bank jsonb, new_bank jsonb not null
);
create index employee_bank_change_latest on private.employee_bank_changes(employee_id,id desc);
alter table private.employee_payment_obligations enable row level security;
alter table private.employee_payment_attempts enable row level security;
alter table private.employee_payment_events enable row level security;
alter table private.employee_bank_changes enable row level security;
revoke all on private.employee_payment_obligations,private.employee_payment_attempts,private.employee_payment_events,
 private.employee_bank_changes from public,anon,authenticated;

create function private.bank_fields(e public.employees) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('bank',btrim(e.bank_name),'account',regexp_replace(coalesce(e.bank_account_number,''),'[[:space:]-]','','g'),
 'holder',btrim(e.bank_account_name))
$$;
create function private.authorize_employee_bank_change() returns trigger language plpgsql security definer set search_path='' as $$
declare previous jsonb; replacement jsonb:=private.bank_fields(new);
begin
 if tg_op='UPDATE' then previous:=private.bank_fields(old);
 elsif coalesce(replacement->>'bank','')='' and coalesce(replacement->>'account','')='' and coalesce(replacement->>'holder','')='' then return new;
 end if;
 if previous is not distinct from replacement then return new; end if;
 if not private.cash_advance_admin_has_role(array['owner']) then raise exception 'Owner authorization required for bank details'; end if;
 if coalesce(replacement->>'account','')<>'' and coalesce(replacement->>'bank','')<>'' then
  perform pg_advisory_xact_lock(hashtextextended(lower(replacement->>'bank')||':'||(replacement->>'account'),0));
  if exists(select 1 from public.employees other where other.id<>new.id
    and lower(btrim(other.bank_name))=lower(replacement->>'bank')
    and regexp_replace(other.bank_account_number,'[[:space:]-]','','g')=replacement->>'account') then
   raise exception 'Another employee is assigned this bank account';
  end if;
 end if;
 insert into private.employee_bank_changes(employee_id,old_bank,new_bank) values(new.id,previous,replacement);
 return new;
end $$;
create trigger authorize_employee_bank_change before insert or update of bank_name,bank_account_name,bank_account_number
 on public.employees for each row execute function private.authorize_employee_bank_change();

-- Disable the old browser sequence that created a collectible ledger at approval.
revoke insert,delete on public.cash_advances from authenticated,anon,public;
revoke update on public.cash_advance_requests from authenticated,anon,public;
-- Existing owner corrections on legacy requests still use these three columns.
grant update(amount,request_installments_total,request_per_payroll_deduction) on public.cash_advance_requests to authenticated;

create function private.lock_bank_funded_advance() returns trigger language plpgsql security definer set search_path='' as $$
begin
 -- The invoker trigger condition restricts this guard to application roles.
 if tg_table_name='cash_advances' then
  if exists(select 1 from private.employee_payment_obligations where ledger_id=old.id) then
   raise exception 'Bank-funded advances require a traceable adjustment';
  end if;
 else
  if exists(select 1 from private.employee_payment_obligations where advance_request=old.id) then
   raise exception 'Approved payment terms are locked';
  end if;
 end if;
 return new;
end $$;
create trigger lock_bank_funded_advance before update on public.cash_advances for each row
 when (current_user in ('authenticated','anon')) execute function private.lock_bank_funded_advance();
create trigger lock_approved_advance_request before update on public.cash_advance_requests for each row
 when (current_user in ('authenticated','anon')) execute function private.lock_bank_funded_advance();

create function private.review_cashless_advance(p_request bigint,p_installments integer,p_reason text,p_expected numeric) returns uuid
language plpgsql security definer set search_path='' as $$
declare r public.cash_advance_requests; o private.employee_payment_obligations; e public.employees;
begin
 if not private.cash_advance_admin_has_role(array['owner']) then raise exception 'Owner access required'; end if;
 select * into strict r from public.cash_advance_requests where id=p_request for update;
 select * into o from private.employee_payment_obligations where advance_request=r.id;
 if o.id is not null and p_reason is null and o.installments=p_installments then return o.id; end if;
 if r.status is distinct from 'pending' or r.ca_ledger_id is not null or exists(
  select 1 from public.cash_advances where source_request_id=r.id::text) then raise exception 'Request already processed or needs reconciliation'; end if;
 if p_reason is not null then
  if btrim(p_reason)='' then raise exception 'Enter a reason'; end if;
  update public.cash_advance_requests set status='disapproved',admin_reason=p_reason,disapproved_at=now(),processed_at=now(),processed_by=auth.uid()::text where id=r.id;
  insert into public.notifications(employee_id,employee_name,type,title,message) values(r.employee_id::uuid,r.employee_name,'cash_advance','Cash advance declined',p_reason);
  return null;
 end if;
 if r.amount is distinct from p_expected then raise exception 'Request amount changed. Refresh before approving.'; end if;
 if r.amount is null or r.amount<>round(r.amount,2) then raise exception 'Invalid request amount'; end if;
 select * into strict e from public.employees where id=r.employee_id::uuid for share;
 insert into private.employee_payment_obligations(employee_id,advance_request,amount,installments,approved_by,approved_bank,computation)
 values(r.employee_id::uuid,r.id,r.amount,p_installments,auth.uid(),private.bank_fields(e),jsonb_build_object('amount',r.amount,'reason',r.reason,'installments',p_installments)) returning * into o;
 update public.cash_advance_requests set status='approved',approved_at=now(),approved_by=auth.uid()::text,processed_at=now(),
 processed_by=auth.uid()::text,request_installments_total=p_installments,request_per_payroll_deduction=ceil(r.amount*100/p_installments)/100 where id=r.id;
 insert into private.employee_payment_events(obligation_id,action,after_state) values(o.id,'approved',o.computation);
 insert into public.notifications(employee_id,employee_name,type,title,message)
 values(o.employee_id,r.employee_name,'cash_advance','Cash advance approved','Pending bank disbursement. Payroll deductions begin after confirmed credit.');
 return o.id;
end $$;

create function private.cashless_advance_event(p_obligation uuid,p_attempt uuid,p_action text,p_reference text,
 p_evidence text,p_credit numeric,p_date date,p_installments integer,p_revision bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o private.employee_payment_obligations; a private.employee_payment_attempts; e public.employees;
 snapshot jsonb; old_state text; new_state text; outstanding numeric; ca public.cash_advances;
begin
 if not private.cash_advance_admin_has_role(array['owner']) then raise exception 'Owner access required'; end if;
 select * into strict o from private.employee_payment_obligations where id=p_obligation for update;
 select * into strict e from public.employees where id=o.employee_id for share;
 snapshot:=private.bank_fields(e)||jsonb_build_object('revision',coalesce((select max(id) from private.employee_bank_changes where employee_id=e.id),0));
 select * into a from private.employee_payment_attempts where id=p_attempt and obligation_id=o.id for update;
 old_state:=a.state;
 if p_action='export' then
  if p_revision is distinct from (snapshot->>'revision')::bigint then raise exception 'Beneficiary changed. Refresh and review the bank account.'; end if;
  if a.id is not null and a.state<>'generated' then raise exception 'Attempt already processed'; end if;
  if o.amount=o.credited then raise exception 'Already paid'; end if;
  if lower(coalesce(snapshot->>'bank','')) not in ('rcbc','rizal commercial banking corporation') or
    snapshot->>'account' !~ '^([0-9]{10}|[0-9]{16})$' or coalesce(snapshot->>'holder','')='' then raise exception 'Resolve the employee RCBC account and account holder first'; end if;
  if exists(select 1 from public.employees other where other.id<>e.id and lower(btrim(other.bank_name)) in ('rcbc','rizal commercial banking corporation')
    and regexp_replace(other.bank_account_number,'[[:space:]-]','','g')=snapshot->>'account') then raise exception 'Duplicate beneficiary account requires review'; end if;
  if a.id is null then
   insert into private.employee_payment_attempts(id,obligation_id,state,exported,bank_snapshot)
    values(p_attempt,o.id,'generated',o.amount-o.credited,snapshot) returning * into a;
  elsif a.bank_snapshot<>snapshot then raise exception 'Account changed. Void the unsubmitted file and approve a new export.'; end if;
  insert into private.employee_payment_events(obligation_id,attempt_id,action,after_state) values(o.id,a.id,'export',jsonb_build_object('amount',a.exported,'revision',snapshot->'revision'));
  return jsonb_build_object('bankAccount',snapshot->>'account','bankAccountName',snapshot->>'holder','netPay',a.exported);
 end if;
 if a.id is null then raise exception 'Unknown attempt'; end if;
 if nullif(btrim(p_reference),'') is null or nullif(btrim(p_evidence),'') is null then raise exception 'Reference and evidence are required'; end if;
 if exists(select 1 from private.employee_payment_events h where h.attempt_id=a.id and h.action=p_action
  and h.after_state->>'reference'=p_reference and h.evidence=p_evidence
  and h.after_state->'credit' is not distinct from coalesce(to_jsonb(p_credit),'null'::jsonb)
  and h.after_state->'installments' is not distinct from coalesce(to_jsonb(p_installments),'null'::jsonb)
  and (p_action<>'credit' or a.payment_date=p_date)) then return jsonb_build_object('state',a.state); end if;
 if p_action='submit' and a.state='generated' then
  -- Submission records an external event against the frozen file. A subsequent
  -- master edit must never conceal an actual submission or invite a retry.
  new_state:='submitted';
  update private.employee_payment_attempts set state=new_state,submitted_ref=btrim(p_reference) where id=a.id;
 elsif p_action='void' and a.state='generated' then new_state:='void';
 elsif p_action='fail' and a.state='submitted' then new_state:='failed';
 elsif p_action='credit' and a.state='submitted' then
  if p_credit is null or p_credit<=0 or p_credit>a.exported or p_credit<>round(p_credit,2) or p_date is null or
   p_date>(now() at time zone 'Asia/Manila')::date or p_date<(a.created_at at time zone 'Asia/Manila')::date then raise exception 'Invalid credited amount or date'; end if;
  if p_installments is null or p_installments<1 then raise exception 'Review the repayment schedule'; end if;
  if o.ledger_id is null then
   insert into public.cash_advances(employee_id,employee_code,employee_name,source_request_id,advance_date,amount,amount_paid,balance,
     installments_total,installments_remaining,per_payroll_deduction,status,approved_by,approved_at,notes)
    values(e.id,e.employee_code,e.full_name,o.advance_request::text,p_date,p_credit,0,p_credit,p_installments,p_installments,
     ceil(p_credit*100/p_installments)/100,'Unpaid',o.approved_by::text,o.approved_at,'Verified bank credit') returning * into ca;
  else
   select * into strict ca from public.cash_advances where id=o.ledger_id for update;
   outstanding:=ca.balance+p_credit;
   update public.cash_advances set amount=amount+p_credit,balance=outstanding,installments_total=installments_total-installments_remaining+p_installments,
    installments_remaining=p_installments,per_payroll_deduction=ceil(outstanding*100/p_installments)/100 where id=ca.id returning * into ca;
  end if;
  update public.cash_advance_requests set ca_ledger_id=ca.id::text where id=o.advance_request;
  update private.employee_payment_obligations set credited=credited+p_credit,ledger_id=ca.id where id=o.id;
  new_state:='credited';
  update private.employee_payment_attempts set state=new_state,credit_ref=btrim(p_reference),credited=p_credit,payment_date=p_date where id=a.id;
  insert into public.notifications(employee_id,employee_name,type,title,message) values(e.id,e.full_name,'cash_advance','Bank credit confirmed',
   format('Verified credit PHP %s. Remaining repayment balance PHP %s across %s installment(s), up to PHP %s per payroll.',p_credit,ca.balance,p_installments,ca.per_payroll_deduction));
 else raise exception 'Invalid payment transition. Refresh payment history.'; end if;
 if new_state in ('failed','void') then
  update private.employee_payment_attempts set state=new_state where id=a.id;
  if new_state='failed' then insert into public.notifications(employee_id,employee_name,type,title,message)
   values(e.id,e.full_name,'cash_advance','Transfer failed','The bank transfer failed. Payroll will not deduct the failed amount.'); end if;
 end if;
 insert into private.employee_payment_events(obligation_id,attempt_id,action,before_state,after_state,evidence) values(o.id,a.id,p_action,
 jsonb_build_object('state',old_state,'credited',o.credited),jsonb_build_object('state',new_state,'reference',p_reference,'credit',p_credit,'installments',p_installments),p_evidence);
 return jsonb_build_object('state',new_state);
end $$;

create table private.employee_bank_repayments(
 id uuid primary key default gen_random_uuid(), obligation_id uuid not null references private.employee_payment_obligations(id),
 amount numeric(14,2) not null check(amount>0 and amount<'Infinity'::numeric),
 reference text not null unique, evidence text not null, credit_date date not null,
 actor uuid not null default auth.uid(), recorded_at timestamptz not null default now()
);
alter table private.employee_bank_repayments enable row level security;
revoke all on private.employee_bank_repayments from public,anon,authenticated;
create function private.record_advance_repayment(p_obligation uuid,p_amount numeric,p_reference text,p_evidence text,p_date date)
returns uuid language plpgsql security definer set search_path='' as $$
declare o private.employee_payment_obligations; ca public.cash_advances; receipt private.employee_bank_repayments; remainder numeric;
begin
 if not private.cash_advance_admin_has_role(array['owner']) then raise exception 'Owner access required'; end if;
 select * into strict o from private.employee_payment_obligations where id=p_obligation for update;
 select * into strict ca from public.cash_advances where id=o.ledger_id for update;
 if p_date is null or p_date<ca.advance_date or p_date>(now() at time zone 'Asia/Manila')::date or
    nullif(btrim(p_reference),'') is null or nullif(btrim(p_evidence),'') is null then raise exception 'Verify credit date, bank reference and evidence'; end if;
 select * into receipt from private.employee_bank_repayments where reference=lower(btrim(p_reference));
 if found then
  if (receipt.obligation_id,receipt.amount,receipt.credit_date,receipt.evidence) is not distinct from
    (o.id,p_amount,p_date,btrim(p_evidence)) then return receipt.id; end if;
  raise exception 'Repayment reference already recorded';
 end if;
 if p_amount is null or p_amount<=0 or p_amount>ca.balance or p_amount<>round(p_amount,2) then raise exception 'Invalid repayment amount'; end if;
 remainder:=ca.balance-p_amount;
 insert into private.employee_bank_repayments(obligation_id,amount,reference,evidence,credit_date)
 values(o.id,p_amount,lower(btrim(p_reference)),btrim(p_evidence),p_date) returning * into receipt;
 update public.cash_advances set balance=remainder,amount_paid=amount_paid+p_amount,
  installments_remaining=least(installments_remaining,ceil(remainder/per_payroll_deduction)::integer) where id=ca.id;
 insert into private.employee_payment_events(obligation_id,action,before_state,after_state,evidence)
 values(o.id,'bank repayment',jsonb_build_object('balance',ca.balance),
  jsonb_build_object('balance',remainder,'amount',p_amount,'reference',p_reference,'payment_date',p_date),p_evidence);
 insert into public.notifications(employee_id,employee_name,type,title,message)
 values(o.employee_id,ca.employee_name,'cash_advance','Bank repayment recorded',format('Repayment PHP %s. Remaining balance PHP %s.',p_amount,remainder));
 return receipt.id;
end $$;
create function public.record_advance_repayment(p_obligation uuid,p_amount numeric,p_reference text,p_evidence text,p_date date)
returns uuid language sql security invoker set search_path='' as $$
select private.record_advance_repayment(p_obligation,p_amount,p_reference,p_evidence,p_date) $$;

create function private.cashless_advance_page(p_offset integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not private.cash_advance_admin_has_role(array['owner','payroll']) then raise exception 'Payroll access required'; end if;
 return coalesce((select jsonb_agg(to_jsonb(q) order by q.approved_at desc,q.id) from (
  select o.id,o.approved_at,o.amount,o.credited,o.installments,ca.balance as collectible,ca.installments_remaining,e.full_name,e.employee_code,
    coalesce((select max(id) from private.employee_bank_changes where employee_id=e.id),0) as bank_revision,
    right(e.bank_account_number,4) as last_four,e.bank_name,e.bank_account_name,a.id as attempt,a.state,a.created_at as attempt_at,
    a.exported,a.credit_ref,a.submitted_ref,a.payment_date
  from private.employee_payment_obligations o join public.employees e on e.id=o.employee_id
  left join public.cash_advances ca on ca.id=o.ledger_id
  left join lateral(select * from private.employee_payment_attempts where obligation_id=o.id order by created_at desc,id limit 1)a on true
  order by o.approved_at desc,o.id limit 50 offset greatest(p_offset,0)
 ) q),'[]'::jsonb);
end $$;
create function private.cashless_advance_totals() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare totals jsonb;
begin
 if not private.cash_advance_admin_has_role(array['owner','payroll']) then raise exception 'Payroll access required'; end if;
 select jsonb_build_object('approved',coalesce(sum(o.amount),0),'credited',coalesce(sum(o.credited),0),
  'outstanding',coalesce(sum(o.amount-o.credited),0),'employees',count(distinct o.employee_id),
  'outstanding_count',count(*) filter(where o.amount>o.credited),'receivable',coalesce(sum(ca.balance),0),
  'repaid',coalesce(sum(ca.amount_paid),0)) into totals
 from private.employee_payment_obligations o left join public.cash_advances ca on ca.id=o.ledger_id;
 return totals;
end $$;
create function public.cashless_advance_totals() returns jsonb language sql stable security invoker set search_path='' as $$
 select private.cashless_advance_totals() $$;

create function private.cashless_advance_history(p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not private.cash_advance_admin_has_role(array['owner','payroll']) then raise exception 'Payroll access required'; end if;
 return coalesce((select jsonb_agg(to_jsonb(h) order by h.id) from private.employee_payment_events h where obligation_id=p_id),'[]'::jsonb);
end $$;

create function public.approve_cashless_advance(p_request bigint,p_installments integer,p_expected numeric) returns uuid
 language sql security invoker set search_path='' as $$ select private.review_cashless_advance(p_request,p_installments,null,p_expected) $$;
create function public.decline_cashless_advance(p_request bigint,p_reason text) returns uuid
 language sql security invoker set search_path='' as $$ select private.review_cashless_advance(p_request,null,p_reason,null) $$;
create function public.cashless_advance_event(p_obligation uuid,p_attempt uuid,p_action text,p_reference text default null,
 p_evidence text default null,p_credit numeric default null,p_date date default null,p_installments integer default null,p_revision bigint default null)
 returns jsonb language sql security invoker set search_path='' as $$
 select private.cashless_advance_event(p_obligation,p_attempt,p_action,p_reference,p_evidence,p_credit,p_date,p_installments,p_revision) $$;
create function public.cashless_advance_page(p_offset integer default 0) returns jsonb language sql stable security invoker set search_path='' as $$
 select private.cashless_advance_page(p_offset) $$;
create function public.cashless_advance_history(p_id uuid) returns jsonb language sql stable security invoker set search_path='' as $$
 select private.cashless_advance_history(p_id) $$;

revoke all on function private.bank_fields(public.employees),private.authorize_employee_bank_change(),private.lock_bank_funded_advance() from public,anon,authenticated;
do $permissions$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('private','public')
 and p.proname in ('cashless_advance_totals','record_advance_repayment','review_cashless_advance','approve_cashless_advance','decline_cashless_advance','cashless_advance_event','cashless_advance_page','cashless_advance_history') loop
  execute format('revoke all privileges on function %s from public,anon,authenticated',f);
  execute format('grant execute on function %s to authenticated',f);
 end loop;
end $permissions$;
notify pgrst,'reload schema';
commit;
