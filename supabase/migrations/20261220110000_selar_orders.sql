create table public.selar_orders (
  order_code text primary key,
  event_id text not null unique,
  user_id uuid not null references auth.users (id) on delete cascade,
  store_id text not null,
  product_id text not null,
  product_code text not null,
  product_name text not null,
  currency text not null check (char_length(currency) = 3),
  gross_amount numeric(14, 2) not null check (gross_amount >= 0),
  net_amount numeric(14, 2) check (net_amount >= 0),
  paid_at timestamptz not null,
  updated_at timestamptz not null default now()
);

alter table public.selar_orders enable row level security;

create policy "Users can view their own Selar orders"
  on public.selar_orders
  for select
  using (auth.uid() = user_id);
