-- =============================================================
-- CUSTOMER MEMBERSHIP
--
-- Per-restaurant members identified by normalized phone (digits only, see
-- lib/membership.ts). Table: RLS on, no policies — all access goes through
-- server actions running as the service role, same model as menu_images.
-- restaurants gets the superadmin switch + discount settings; payments records
-- which member a discount was for.
-- =============================================================

CREATE TABLE IF NOT EXISTS public.memberships (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  phone         text NOT NULL,
  name          text NOT NULL,
  email         text NOT NULL,
  address       text,
  notes         text,
  date_of_birth date,
  status        text NOT NULL CHECK (status IN ('pending', 'active', 'suspended', 'rejected')),
  applied_by    uuid REFERENCES public.restaurant_users(id),
  decided_by    uuid REFERENCES public.restaurant_users(id),
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (restaurant_id, phone)
);

CREATE INDEX IF NOT EXISTS memberships_restaurant_status_idx
  ON public.memberships (restaurant_id, status);

ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;

GRANT ALL ON public.memberships TO service_role;

ALTER TABLE public.restaurants
  ADD COLUMN IF NOT EXISTS membership_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS membership_discount_percent numeric(5,2) NOT NULL DEFAULT 10
    CHECK (membership_discount_percent > 0 AND membership_discount_percent <= 100),
  ADD COLUMN IF NOT EXISTS membership_auto_accept boolean NOT NULL DEFAULT false;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS membership_id uuid REFERENCES public.memberships(id) ON DELETE SET NULL;

-- Realtime: announce changes on topic "membership" (same generic notifier as
-- the other admin tables, see 20261011100000_realtime_admin_topics.sql).
DROP TRIGGER IF EXISTS rs_ev_memberships ON public.memberships;
CREATE TRIGGER rs_ev_memberships
  AFTER INSERT OR UPDATE OR DELETE ON public.memberships
  FOR EACH ROW EXECUTE FUNCTION rs_notify_change('membership');
