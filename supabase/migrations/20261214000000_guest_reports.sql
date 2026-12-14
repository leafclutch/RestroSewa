-- =============================================================
-- GUEST REPORTS ("Report a problem" on the QR menu)
--
-- A guest at a table/room sends a complaint; admins see it in Admin → Reports
-- with a red count of the `new` ones (spec: docs/superpowers/specs/2026-12-14-guest-reports-design.md).
-- RLS on, no policies: all access goes through server actions as the service role,
-- the same model as `memberships`.
-- =============================================================

CREATE TABLE IF NOT EXISTS public.guest_reports (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id  uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  table_id       uuid REFERENCES public.restaurant_tables(id) ON DELETE SET NULL,
  room_id        uuid REFERENCES public.rooms(id) ON DELETE SET NULL,
  -- "Table 5" / "Room 101", snapshotted at submit so a later rename or delete of the
  -- table cannot change (or blank) where an old complaint came from.
  location_label text NOT NULL,
  message        text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 1000),
  name           text CHECK (name IS NULL OR char_length(name) <= 80),
  phone          text CHECK (phone IS NULL OR char_length(phone) <= 20),
  status         text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'resolved')),
  resolved_by    uuid REFERENCES public.restaurant_users(id) ON DELETE SET NULL,
  resolved_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- The admin list + the red count (status = 'new').
CREATE INDEX IF NOT EXISTS guest_reports_restaurant_status_idx
  ON public.guest_reports (restaurant_id, status, created_at DESC);
-- The per-table / per-room rate limit (3 per hour).
CREATE INDEX IF NOT EXISTS guest_reports_table_created_idx
  ON public.guest_reports (table_id, created_at) WHERE table_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS guest_reports_room_created_idx
  ON public.guest_reports (room_id, created_at) WHERE room_id IS NOT NULL;

ALTER TABLE public.guest_reports ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.guest_reports FROM anon, authenticated;
GRANT ALL ON public.guest_reports TO service_role;

-- Realtime: announce changes on topic "reports" (same generic notifier as memberships),
-- so the admin sidebar count and the Reports page update without a reload.
DROP TRIGGER IF EXISTS rs_ev_guest_reports ON public.guest_reports;
CREATE TRIGGER rs_ev_guest_reports
  AFTER INSERT OR UPDATE OR DELETE ON public.guest_reports
  FOR EACH ROW EXECUTE FUNCTION rs_notify_change('reports');
