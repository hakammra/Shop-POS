-- Rank literal names and whole words ahead of partial and typo matches.
-- Run in Retail Supabase after 092 (requires the search index from 090).
-- Keeps the existing RPC signature, index, scopes and permissions.
-- No frontend or Edge Function deployment is required.
begin;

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

  select coalesce(jsonb_agg(item order by rank_group, score desc, code, product_id), '[]'::jsonb) into result
  from (
    select to_jsonb(v) || jsonb_build_object('_search_match',
      case when identifiers.prefix_match or coalesce(m.all_exact, true) then 'exact' else 'similar' end) as item,
      case
        when compact <> '' and p_search_by in ('any', 'barcode') and i.barcode_key = compact then 0
        when compact <> '' and p_search_by in ('any', 'code') and i.code_key = compact then 1
        when clean <> '' and p_search_by in ('any', 'name') and i.name_text = clean then 2
        -- Word boundaries matter: "500 w" is a name phrase in "500W PSU",
        -- but not in "500GB drive (warranty)". Normalization handles spacing.
        when clean <> '' and p_search_by in ('any', 'name') and position(' ' || clean || ' ' in ' ' || i.name_text || ' ') > 0 then 3
        when p_search_by in ('any', 'name') and m.all_name_whole then 4
        when clean <> '' and position(' ' || clean || ' ' in ' ' || searchable.text_value || ' ') > 0 then 5
        when m.all_whole then 6
        when identifiers.prefix_match then 7
        when p_search_by in ('any', 'name') and m.all_name_prefix then 8
        when coalesce(m.all_exact, true) then 9
        else 10
      end rank_group,
      coalesce(m.score, 0) score,
      v.item_code code,
      v.product_id
    from public.product_search_index_v90 i
    join public.pos_product_catalog_v76 v on v.product_id = i.product_id
    cross join lateral (
      select case p_search_by when 'name' then i.name_text
        when 'code' then public.normalize_product_search_v90(v.item_code)
        when 'barcode' then public.normalize_product_search_v90(v.barcode)
        else i.search_text end text_value
    ) searchable
    cross join lateral (
      select compact <> '' and (
        (p_search_by in ('any', 'code') and i.code_key like compact || '%')
        or (p_search_by in ('any', 'barcode') and i.barcode_key like compact || '%')) prefix_match
    ) identifiers
    cross join lateral (
      select bool_and(coalesce(token_score, -1) >= 0) all_match,
        bool_and(exact_match) all_exact,
        bool_and(whole_match) all_whole,
        bool_and(name_whole) all_name_whole,
        bool_and(name_prefix) all_name_prefix,
        sum(token_score + case when p_search_by not in ('any', 'name') then 0
          when name_whole then 4 when name_prefix then 2 else 0 end) score
      from (
        select token, exact_match, whole_match, name_whole, name_prefix,
          case when whole_match then 20 when exact_match then 10 else (
            select max(similarity(token, word)) * 5
            from unnest(string_to_array(searchable.text_value, ' ')) word
            where p_search_by not in ('code', 'barcode')
              and token ~ '^[a-z]{4,}$' and word ~ '^[a-z]{4,}$'
              and abs(length(word) - length(token)) <= 2
              and similarity(token, word) >= 0.3
          ) end token_score
        from unnest(tokens) token
        cross join lateral (
          select coalesce(bool_or(case when token ~ '^[0-9]+$' then word = token else word like token || '%' end), false) exact_match,
            coalesce(bool_or(word = token), false) whole_match
          from unnest(string_to_array(searchable.text_value, ' ')) word
        ) e
        cross join lateral (
          select coalesce(bool_or(word = token), false) name_whole,
            coalesce(bool_or(case when token ~ '^[0-9]+$' then word = token else word like token || '%' end), false) name_prefix
          from unnest(string_to_array(i.name_text, ' ')) word
        ) n
      ) scored
    ) m
    where (not p_active_only or v.is_active)
      and (p_track_inventory is null or v.track_inventory = p_track_inventory)
      and (p_owner_id is null or v.consignment_owner_id = p_owner_id)
      and (p_category_ids is null or v.category_id = any(p_category_ids))
      and (not p_uncategorized or v.category_id is null)
      and (p_scope <> 'wholesale' or (v.is_wholesale_linked and v.wholesale_link_enabled))
      and (p_scope <> 'consignment' or v.inventory_ownership = 'consignment')
      and (clean = '' or identifiers.prefix_match or (
        -- Explicit threshold avoids requiring permission to SET pg_trgm settings.
        (i.search_text like '%' || seed || '%' or word_similarity(seed, i.search_text) >= 0.3)
        and coalesce(m.all_match, false)
      ))
    order by rank_group, score desc, v.item_code, v.product_id
    limit greatest(1, least(coalesce(p_limit, 120), 1000))
  ) ranked;
  return result;
end;
$$;

revoke all on function public.search_catalog_v90(text,text,text,uuid[],boolean,boolean,boolean,uuid,integer) from public;
grant execute on function public.search_catalog_v90(text,text,text,uuid[],boolean,boolean,boolean,uuid,integer) to authenticated;
notify pgrst, 'reload schema';
commit;
