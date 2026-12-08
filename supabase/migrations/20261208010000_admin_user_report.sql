-- Relatório de um usuário gerado pelo admin.
-- all_transactions_of é "security invoker": chamada direto por um usuário, o RLS só devolve o que é dele.
-- Só admin_report (security definer, restrita a admin) enxerga os dados de outra pessoa.

create or replace function public.all_transactions_of(p_user uuid, p_from date, p_to date)
returns table (
  key           text,
  id            uuid,
  recurring_id  uuid,
  description   text,
  amount_cents  integer,
  type          text,
  occurred_on   date,
  created_at    timestamptz,
  tag_ids       uuid[],
  installment   integer,
  installments  integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    t.id::text,
    t.id,
    null::uuid,
    t.description,
    t.amount_cents,
    t.type,
    t.occurred_on,
    t.created_at,
    coalesce((select array_agg(tt.tag_id) from public.transaction_tags tt where tt.transaction_id = t.id), '{}'::uuid[]),
    null::integer,
    null::integer
  from public.transactions t
  where t.user_id = p_user
    and t.occurred_on between p_from and p_to

  union all

  select
    r.id::text || ':' || o.occ::text,
    null::uuid,
    r.id,
    coalesce(ov.description, r.description),
    coalesce(
      ov.amount_cents,
      case
        -- última parcela: total informado menos o que as anteriores somam
        when r.total_cents is not null and o.inst is not null and o.inst = o.tot
          then r.total_cents - r.amount_cents * (o.tot - 1)
        else r.amount_cents
      end
    ),
    coalesce(ov.type, r.type),
    coalesce(ov.occurred_on, o.occ),
    r.created_at,
    coalesce(
      ov.tag_ids,
      (select array_agg(rt.tag_id) from public.recurring_transaction_tags rt where rt.recurring_id = r.id),
      '{}'::uuid[]
    ),
    o.inst,
    o.tot
  from public.recurring_transactions r
  cross join lateral (
    select
      (m::date + (least(
         r.day_of_month,
         extract(day from (m::date + interval '1 month' - interval '1 day'))::integer
       ) - 1)) as occ,
      case when r.end_date is null then null else
        ((extract(year from m) - extract(year from r.start_date)) * 12
          + extract(month from m) - extract(month from r.start_date))::integer + 1
      end as inst,
      case when r.end_date is null then null else
        ((extract(year from r.end_date) - extract(year from r.start_date)) * 12
          + extract(month from r.end_date) - extract(month from r.start_date))::integer + 1
      end as tot
    from generate_series(
           date_trunc('month', greatest(r.start_date, p_from)::timestamp),
           date_trunc('month', p_to::timestamp),
           interval '1 month'
         ) as m
  ) o
  left join public.recurring_overrides ov
    on ov.recurring_id = r.id
   and ov.ref_month = date_trunc('month', o.occ::timestamp)::date
  where r.user_id = p_user
    and o.occ between greatest(r.start_date, p_from) and least(coalesce(r.end_date, p_to), p_to)
    and not coalesce(ov.is_skipped, false);
$$;

revoke execute on function public.all_transactions_of(uuid, date, date) from public, anon;
grant execute on function public.all_transactions_of(uuid, date, date) to authenticated;

create or replace function public.all_transactions(p_from date, p_to date)
returns table (
  key           text,
  id            uuid,
  recurring_id  uuid,
  description   text,
  amount_cents  integer,
  type          text,
  occurred_on   date,
  created_at    timestamptz,
  tag_ids       uuid[],
  installment   integer,
  installments  integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  select * from public.all_transactions_of((select auth.uid()), p_from, p_to);
$$;

-- Devolve um único JSON, para não esbarrar no limite de 1000 linhas da API.
create or replace function public.admin_report(p_user uuid, p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Apenas administradores podem gerar este relatório';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to >= p_from + interval '12 months' then
    raise exception 'O período deve ter no máximo 12 meses';
  end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'description', a.description,
        'amount_cents', a.amount_cents,
        'type', a.type,
        'occurred_on', a.occurred_on,
        'installment', a.installment,
        'installments', a.installments,
        'tags', coalesce((
          select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'color', g.color) order by g.name)
          from public.tags g where g.id = any (a.tag_ids)
        ), '[]'::jsonb)
      )
      order by a.occurred_on, a.created_at, a.key
    )
    from public.all_transactions_of(p_user, p_from, p_to) a
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.admin_report(uuid, date, date) from public, anon;
grant execute on function public.admin_report(uuid, date, date) to authenticated;
