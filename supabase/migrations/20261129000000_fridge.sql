-- Fridge mode. Each item gets the short name shown on the shelf and the drawing
-- used for it, and no longer needs a match in the food database. Fridge mode
-- never invents macros, so an unmatched item is kept by name only.
-- Nothing wrote to this table before, so the new required columns are safe.

create type public.inventory_shape as enum (
  'carton', 'bottle', 'jar', 'eggs', 'tub', 'produce', 'meat', 'box', 'can', 'bag'
);

alter table public.inventory_items
  add column name text not null check (name = trim(name) and char_length(name) between 1 and 80),
  add column shape public.inventory_shape not null,
  -- "6 eggs" is known without knowing what one weighs.
  add column pieces numeric(6, 2) check (pieces > 0),
  alter column food_id drop not null,
  drop constraint inventory_grams_or_level,
  add constraint inventory_one_amount check (num_nonnulls(quantity_g, level, pieces) = 1);

-- Reading a grocery haul has its own, smaller daily limit.
alter table public.ai_usage
  drop constraint ai_usage_kind_check,
  add constraint ai_usage_kind_check check (kind in ('transcribe', 'parse', 'fridge'));

create or replace function public.use_ai_call(p_kind text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  daily_limit constant integer := case when p_kind = 'fridge' then 5 else 10 end;
  me uuid := auth.uid();
  zone text;
  now_used integer;
begin
  if me is null or not public.is_approved() then
    return -1;
  end if;
  select timezone into zone from public.profiles where user_id = me;

  insert into public.ai_usage as u (user_id, day, kind, used)
  values (me, (now() at time zone coalesce(zone, 'UTC'))::date, p_kind, 1)
  on conflict (user_id, day, kind) do update set used = u.used + 1
    where u.used < daily_limit
  returning used into now_used;

  if now_used is null then
    return -1;
  end if;
  return daily_limit - now_used;
end;
$$;
