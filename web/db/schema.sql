-- Receipt splitter schema. Safe to run more than once.
-- Apply with: npm run db:setup  (reads DATABASE_URL)

create table if not exists roommates (
  id          serial primary key,
  name        text not null unique,
  venmo       text,
  color       text not null,
  created_at  timestamptz not null default now()
);

create table if not exists bills (
  id           uuid primary key default gen_random_uuid(),
  -- Tab-style share code, unique while the bill is open.
  code         text not null,
  payer_id     int not null references roommates(id),
  status       text not null default 'open' check (status in ('open', 'closed')),
  -- The reviewed receipt (lib/receipt.ts Receipt), edited only by the payer.
  receipt      jsonb not null,
  -- Bumped on every change to the bill or its claims, so phones can tell when to re-render.
  version      int not null default 1,
  photo        bytea,
  photo_type   text,
  created_at   timestamptz not null default now(),
  closed_at    timestamptz
);

create unique index if not exists bills_open_code on bills (code) where status = 'open';
create index if not exists bills_created on bills (created_at desc);

-- One row per person per item they claimed.
-- units null = an even share with the other null claimers; units n = n of the item's qty.
create table if not exists claims (
  bill_id      uuid not null references bills(id) on delete cascade,
  item_id      text not null,
  roommate_id  int not null references roommates(id),
  units        int check (units is null or units > 0),
  created_by   int references roommates(id),
  created_at   timestamptz not null default now(),
  primary key (bill_id, item_id, roommate_id)
);

-- Step 3: bill settings the payer controls.
-- birthday_ids: people whose share the others cover. alcohol_tip_pct: how much alcohol counts when splitting the tip (100 = like food, 0 = no tip on drinks).
alter table bills add column if not exists birthday_ids int[] not null default '{}';
alter table bills add column if not exists alcohol_tip_pct smallint not null default 100 check (alcohol_tip_pct between 0 and 100);

create table if not exists item_names (
  store       text not null,
  printed     text not null,
  name        text not null,
  updated_at  timestamptz not null default now(),
  primary key (store, printed)
);
create index if not exists item_names_printed on item_names (printed);
