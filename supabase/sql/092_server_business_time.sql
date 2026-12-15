-- Correct automatic dates independently of the browser/device clock.
-- Run in Retail Supabase after 091, then deploy the frontend.
-- Existing document dates and manually selected dates are not rewritten.
begin;

create or replace function public.get_business_time_v92()
returns jsonb
language sql
volatile
security invoker
set search_path = public
set timezone = 'UTC'
as $$
  with server_clock as (select clock_timestamp() as value)
  select jsonb_build_object(
    'server_time', value,
    'business_timezone', 'Asia/Colombo',
    'business_date', (value at time zone 'Asia/Colombo')::date
  ) from server_clock;
$$;

-- The public response contains only the clock; no staff or business data.
revoke all on function public.get_business_time_v92() from public;
grant execute on function public.get_business_time_v92() to anon, authenticated;

-- Use Sri Lanka's year for bill numbering and Sri Lanka's "today" for the
-- existing future-date check on authorized finalized-invoice corrections.
-- Preserve the function bodies, grants, stock/payment and Wholesale guards.
alter function public.next_document_no(text) set timezone = 'Asia/Colombo';
alter function public.replace_retail_wholesale_invoice_v83(uuid, jsonb, jsonb, jsonb) set timezone = 'Asia/Colombo';

notify pgrst, 'reload schema';
commit;
