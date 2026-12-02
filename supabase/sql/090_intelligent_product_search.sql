-- Indexed, typo-tolerant catalog search. Run after 089, then deploy the frontend.
-- Exact identifiers win. Numeric specifications are never fuzzy matched.
begin;
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
set local search_path = public, extensions;

create or replace function public.normalize_product_search_v90(p_text text)
returns text language sql immutable parallel safe as $$
  select trim(regexp_replace(
    regexp_replace(regexp_replace(lower(coalesce(p_text, '')),
      '([a-z])([0-9])', '\1 \2', 'g'), '([0-9])([a-z])', '\1 \2', 'g'),
    '[^a-z0-9]+', ' ', 'g'));
$$;

create table if not exists public.product_search_index_v90 (
  product_id uuid primary key references public.products(id) on delete cascade,
  search_text text not null,
  name_text text not null,
  code_key text not null,
  barcode_key text not null
);
create index if not exists product_search_text_v90_idx on public.product_search_index_v90 using gin(search_text gin_trgm_ops);
create index if not exists product_search_code_v90_idx on public.product_search_index_v90(code_key);
create index if not exists product_search_barcode_v90_idx on public.product_search_index_v90(barcode_key);
alter table public.product_search_index_v90 enable row level security;
revoke all on public.product_search_index_v90 from anon, authenticated;
grant select on public.product_search_index_v90 to authenticated;
grant all on public.product_search_index_v90 to service_role;
drop policy if exists "Authenticated catalog search" on public.product_search_index_v90;
create policy "Authenticated catalog search" on public.product_search_index_v90 for select to authenticated using (true);

create or replace function public.refresh_product_search_index_v90(p_product_id uuid default null)
returns void language sql security definer set search_path = public as $$
  insert into public.product_search_index_v90(product_id, search_text, name_text, code_key, barcode_key)
  select p.id,
    public.normalize_product_search_v90(concat_ws(' ', p.name, p.item_code, p.barcode, p.model_number, b.name, c.path, c.name)),
    public.normalize_product_search_v90(p.name),
    regexp_replace(lower(coalesce(p.item_code, '')), '[^a-z0-9]', '', 'g'),
    regexp_replace(lower(coalesce(p.barcode, '')), '[^a-z0-9]', '', 'g')
  from public.products p
  left join public.brands b on b.id = p.brand_id
  left join public.categories c on c.id = p.category_id
  where p_product_id is null or p.id = p_product_id
  on conflict(product_id) do update set search_text = excluded.search_text,
    name_text = excluded.name_text, code_key = excluded.code_key, barcode_key = excluded.barcode_key;
$$;

create or replace function public.sync_product_search_index_v90()
returns trigger language plpgsql security definer set search_path = public as $$
declare product_id_value uuid;
begin
  if tg_table_name = 'products' then
    perform public.refresh_product_search_index_v90(new.id);
  else
    for product_id_value in
      select id from public.products
      where (tg_table_name = 'brands' and brand_id = new.id)
         or (tg_table_name = 'categories' and category_id = new.id)
    loop
      perform public.refresh_product_search_index_v90(product_id_value);
    end loop;
  end if;
  return new;
end;
$$;
drop trigger if exists sync_product_search_v90 on public.products;
create trigger sync_product_search_v90 after insert or update of name, item_code, barcode, model_number, brand_id, category_id
on public.products for each row execute function public.sync_product_search_index_v90();
drop trigger if exists sync_brand_search_v90 on public.brands;
create trigger sync_brand_search_v90 after update of name on public.brands
for each row execute function public.sync_product_search_index_v90();
drop trigger if exists sync_category_search_v90 on public.categories;
create trigger sync_category_search_v90 after update of name, path on public.categories
for each row execute function public.sync_product_search_index_v90();
select public.refresh_product_search_index_v90();

create or replace function public.search_catalog_v90(
  p_query text default '',
  p_scope text default 'all',
  p_search_by text default 'any',
  p_category_ids uuid[] default null,
  p_uncategorized boolean default false,
  p_active_only boolean default true,
  p_track_inventory boolean default null,
  p_owner_id uuid default null,
  p_limit integer default 120
)
returns jsonb language plpgsql stable security invoker
set search_path = public, extensions
set pg_trgm.word_similarity_threshold = '0.3'
as $$
declare
  clean text := public.normalize_product_search_v90(left(coalesce(p_query, ''), 160));
  compact text := regexp_replace(lower(left(coalesce(p_query, ''), 160)), '[^a-z0-9]', '', 'g');
  tokens text[];
  seed text;
  result jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to search products'; end if;
  select coalesce(array_agg(distinct word), array[]::text[]) into tokens
  from unnest(string_to_array(clean, ' ')) word
  where word <> '' and word not in ('a', 'an', 'and', 'for', 'of', 'the', 'to', 'with');
  if cardinality(tokens) = 0 and clean <> '' then tokens := string_to_array(clean, ' '); end if;
  select token into seed from unnest(tokens) token order by length(token) desc, token limit 1;

  select coalesce(jsonb_agg(item order by rank_group, score desc, code), '[]'::jsonb) into result
  from (
    select to_jsonb(v) || jsonb_build_object('_search_match',
      case when (compact <> '' and (
        (p_search_by in ('any', 'code') and i.code_key like compact || '%')
        or (p_search_by in ('any', 'barcode') and i.barcode_key like compact || '%')))
        or coalesce(m.all_exact, true) then 'exact' else 'similar' end)
      as item,
      case when compact <> '' and i.barcode_key = compact then 0
           when compact <> '' and i.code_key = compact then 1
           when (compact <> '' and (
             (p_search_by in ('any', 'code') and i.code_key like compact || '%')
             or (p_search_by in ('any', 'barcode') and i.barcode_key like compact || '%')))
             or coalesce(m.all_exact, true) then 2 else 3 end rank_group,
      coalesce(m.score, 0) + case when i.name_text = clean then 100 else 0 end score,
      v.item_code code
    from public.product_search_index_v90 i
    join public.pos_product_catalog_v76 v on v.product_id = i.product_id
    cross join lateral (
      select case p_search_by when 'name' then i.name_text
        when 'code' then public.normalize_product_search_v90(v.item_code)
        when 'barcode' then public.normalize_product_search_v90(v.barcode)
        else i.search_text end text_value
    ) searchable
    cross join lateral (
      select bool_and(coalesce(token_score, -1) >= 0) all_match, bool_and(exact_match) all_exact, sum(token_score) score
      from (
        select token,
          exact_match,
          case when exact_match then 10 else (
            select max(similarity(token, word)) * 5
            from unnest(string_to_array(searchable.text_value, ' ')) word
            where p_search_by not in ('code', 'barcode')
              and token ~ '^[a-z]{4,}$' and word ~ '^[a-z]{4,}$'
              and abs(length(word) - length(token)) <= 2
              and similarity(token, word) >= 0.3
          ) end token_score
        from unnest(tokens) token
        cross join lateral (
          select exists (
            select 1 from unnest(string_to_array(searchable.text_value, ' ')) word
            where case when token ~ '^[0-9]+$' then word = token
              else word like token || '%' end
          ) exact_match
        ) e
      ) scored
    ) m
    where (not p_active_only or v.is_active)
      and (p_track_inventory is null or v.track_inventory = p_track_inventory)
      and (p_owner_id is null or v.consignment_owner_id = p_owner_id)
      and (p_category_ids is null or v.category_id = any(p_category_ids))
      and (not p_uncategorized or v.category_id is null)
      and (p_scope <> 'wholesale' or (v.is_wholesale_linked and v.wholesale_link_enabled))
      and (p_scope <> 'consignment' or v.inventory_ownership = 'consignment')
      and (clean = '' or (compact <> '' and (
        (p_search_by in ('any', 'code') and i.code_key like compact || '%')
        or (p_search_by in ('any', 'barcode') and i.barcode_key like compact || '%')))
        or (
          (i.search_text like '%' || seed || '%' or seed <% i.search_text)
          and coalesce(m.all_match, false)
        ))
    order by rank_group, score desc, v.item_code
    limit greatest(1, least(coalesce(p_limit, 120), 1000))
  ) ranked;
  return result;
end;
$$;

create or replace function public.search_pos_customers_v90(p_query text default '')
returns setof public.customers language sql stable security invoker set search_path = public as $$
  select c.* from public.customers c
  where auth.uid() is not null and not exists (
    select 1 from unnest(regexp_split_to_array(lower(trim(left(coalesce(p_query, ''), 120))), '\s+')) token
    where token <> ''
      and position(token in lower(concat_ws(' ', c.name, c.phone, c.party_code, c.address))) = 0
      and not (token ~ '^[0-9+()-]+$' and length(regexp_replace(token, '[^0-9]', '', 'g')) > 0
        and position(regexp_replace(token, '[^0-9]', '', 'g') in regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g')) > 0)
  )
  order by case when lower(c.name) = lower(trim(p_query)) then 0 else 1 end, c.name, c.id
  limit 80;
$$;

revoke all on function public.refresh_product_search_index_v90(uuid) from public;
revoke all on function public.sync_product_search_index_v90() from public;
revoke all on function public.search_catalog_v90(text,text,text,uuid[],boolean,boolean,boolean,uuid,integer) from public;
grant execute on function public.search_catalog_v90(text,text,text,uuid[],boolean,boolean,boolean,uuid,integer) to authenticated;
revoke all on function public.search_pos_customers_v90(text) from public;
grant execute on function public.search_pos_customers_v90(text) to authenticated;
notify pgrst, 'reload schema';
commit;
