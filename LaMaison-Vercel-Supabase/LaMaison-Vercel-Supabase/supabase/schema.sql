-- La Maison database setup for Supabase
-- Run the whole file once in Supabase Dashboard > SQL Editor > New query.

create extension if not exists pgcrypto;

create table if not exists public.categories (
  id text primary key,
  name text not null unique,
  description text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.products (
  id text primary key,
  name text not null,
  description text not null default '',
  price numeric(12,2) not null check (price > 0),
  category_id text null references public.categories(id) on delete set null,
  image text not null default '',
  stock integer not null default 0 check (stock >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.orders (
  id text primary key,
  number text not null unique,
  customer jsonb not null,
  items jsonb not null,
  total numeric(12,2) not null check (total >= 0),
  status text not null default 'new' check (status in ('new', 'processing', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists products_category_id_idx on public.products(category_id);
create index if not exists products_active_stock_idx on public.products(active, stock);
create index if not exists orders_created_at_idx on public.orders(created_at desc);
create index if not exists orders_status_idx on public.orders(status);

-- The API uses the server-only Supabase secret key. Browser/anonymous clients get no table access.
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;

revoke all on table public.categories, public.products, public.orders from anon, authenticated;
grant all on table public.categories, public.products, public.orders to service_role;

-- Product photo bucket. Public read is intentional so customer-facing product images can load.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-images',
  'product-images',
  true,
  3145728,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Initial example sections and products. Safe to run again; existing IDs are not overwritten.
insert into public.categories (id, name, description) values
  ('cat-gifts', 'هدايا', 'تفاصيل صغيرة تصنع لحظات كبيرة'),
  ('cat-toys', 'ألعاب أطفال', 'وقت مليان لعب ومرح'),
  ('cat-accessories', 'إكسسوارات', 'لمسات جميلة لكل مناسبة')
on conflict (id) do nothing;

insert into public.products (id, name, description, price, category_id, image, stock, active) values
  ('p-gift-box', 'بوكس هدايا مميز', 'بوكس أنيق مناسب للمناسبات واللحظات الخاصة.', 450, 'cat-gifts', 'https://images.unsplash.com/photo-1513201099705-a9746e1e201f?w=900', 12, true),
  ('p-teddy', 'دبدوب ناعم', 'هدية لطيفة تضيف لمسة من البهجة.', 350, 'cat-toys', 'https://images.unsplash.com/photo-1559454403-b8fb88521f11?w=900', 8, true),
  ('p-wrapped', 'هدية بتغليف أنيق', 'اختيار جميل لمختلف المناسبات.', 300, 'cat-gifts', 'https://images.unsplash.com/photo-1549465220-1a8b9238cd48?w=900', 15, true),
  ('p-toy', 'لعبة أطفال ملونة', 'لعبة ممتعة تضيف وقتاً جميلاً للعب.', 250, 'cat-toys', 'https://images.unsplash.com/photo-1596461404969-9ae70f2830c1?w=900', 10, true)
on conflict (id) do nothing;

create or replace function public.place_la_maison_order(p_customer jsonb, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_line record;
  v_product public.products%rowtype;
  v_order_items jsonb := '[]'::jsonb;
  v_total numeric(12,2) := 0;
  v_order_id text;
  v_number text;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 50 then
    raise exception 'السلة فارغة أو تحتوي على عدد غير صالح من المنتجات.';
  end if;

  for v_line in
    select value->>'productId' as product_id,
           sum((value->>'quantity')::integer)::integer as quantity
    from jsonb_array_elements(p_items)
    group by value->>'productId'
    order by value->>'productId'
  loop
    if v_line.product_id is null or v_line.quantity < 1 or v_line.quantity > 99 then
      raise exception 'بيانات أحد المنتجات في السلة غير صحيحة.';
    end if;

    select * into v_product
      from public.products
      where id = v_line.product_id and active = true
      for update;

    if not found then
      raise exception 'أحد المنتجات لم يعد متاحاً. حدّث الصفحة وحاول مرة أخرى.';
    end if;
    if v_line.quantity > v_product.stock then
      raise exception 'الكمية المتاحة من % هي %.', v_product.name, v_product.stock;
    end if;

    update public.products
      set stock = stock - v_line.quantity,
          updated_at = now()
      where id = v_product.id;

    v_order_items := v_order_items || jsonb_build_array(jsonb_build_object(
      'productId', v_product.id,
      'name', v_product.name,
      'price', v_product.price,
      'quantity', v_line.quantity,
      'subtotal', v_product.price * v_line.quantity
    ));
    v_total := v_total + (v_product.price * v_line.quantity);
  end loop;

  v_order_id := 'ord_' || replace(gen_random_uuid()::text, '-', '');
  v_number := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.orders (id, number, customer, items, total, status)
  values (v_order_id, v_number, p_customer, v_order_items, v_total, 'new');

  return jsonb_build_object(
    'message', 'تم استلام طلبك بنجاح.',
    'order', jsonb_build_object('number', v_number, 'total', v_total)
  );
end;
$$;

create or replace function public.update_la_maison_order_status(p_order_id text, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_item record;
  v_product public.products%rowtype;
begin
  if p_status not in ('new', 'processing', 'completed', 'cancelled') then
    raise exception 'حالة الطلب غير صحيحة.';
  end if;

  select * into v_order
    from public.orders
    where id = p_order_id
    for update;

  if not found then
    raise exception 'الطلب غير موجود.';
  end if;

  if v_order.status <> 'cancelled' and p_status = 'cancelled' then
    for v_item in
      select value->>'productId' as product_id,
             (value->>'quantity')::integer as quantity
      from jsonb_array_elements(v_order.items)
    loop
      update public.products
        set stock = stock + v_item.quantity,
            updated_at = now()
        where id = v_item.product_id;
    end loop;
  elsif v_order.status = 'cancelled' and p_status <> 'cancelled' then
    for v_item in
      select value->>'productId' as product_id,
             value->>'name' as product_name,
             (value->>'quantity')::integer as quantity
      from jsonb_array_elements(v_order.items)
    loop
      select * into v_product
        from public.products
        where id = v_item.product_id
        for update;
      if not found then
        raise exception 'المنتج غير موجود لإعادة تفعيل الطلب: %.', v_item.product_name;
      end if;
      if v_product.stock < v_item.quantity then
        raise exception 'المخزون غير كافٍ لإعادة تفعيل الطلب بسبب المنتج: %.', v_item.product_name;
      end if;
      update public.products
        set stock = stock - v_item.quantity,
            updated_at = now()
        where id = v_product.id;
    end loop;
  end if;

  update public.orders
    set status = p_status,
        updated_at = now()
    where id = p_order_id;

  select * into v_order from public.orders where id = p_order_id;
  return to_jsonb(v_order);
end;
$$;

-- Only the server's secret key (service_role) may execute stock/order RPC functions.
revoke all on function public.place_la_maison_order(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.update_la_maison_order_status(text, text) from public, anon, authenticated;
grant execute on function public.place_la_maison_order(jsonb, jsonb) to service_role;
grant execute on function public.update_la_maison_order_status(text, text) to service_role;
