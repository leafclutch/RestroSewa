-- =============================================================
-- MENU IMAGE — PER-RESTAURANT OPT-IN
--
-- The menu card photo gallery (20261011000000_menu_images.sql) was on for
-- every restaurant. It is now a choice made by the superadmin when creating
-- (or editing) a restaurant: "Menu image". Off by default.
--
-- When off: the admin/staff Menu page hides the upload panel, the QR menu hides
-- the "Menu card" button, and uploads are refused server-side.
--
-- Backfill: restaurants that already have menu photos keep the feature on;
-- every other restaurant gets it turned off. Existing photo rows are untouched.
-- =============================================================

ALTER TABLE public.restaurants
  ADD COLUMN IF NOT EXISTS menu_images_enabled boolean NOT NULL DEFAULT false;

UPDATE public.restaurants r
   SET menu_images_enabled = true
 WHERE EXISTS (SELECT 1 FROM public.menu_images m WHERE m.restaurant_id = r.id);
