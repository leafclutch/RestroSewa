-- Per-member visit count and total discount saved. An aggregate in SQL because
-- fetching the payment rows hits PostgREST's 1000-row response cap and silently
-- undercounts. Called by listMemberships() via the service role.
CREATE OR REPLACE FUNCTION public.membership_stats(p_restaurant_id uuid)
RETURNS TABLE (membership_id uuid, visits bigint, total_saved numeric)
LANGUAGE sql
STABLE
AS $$
  SELECT p.membership_id,
         count(*)::bigint,
         coalesce(sum(p.discount_amount), 0)::numeric
  FROM public.payments p
  WHERE p.restaurant_id = p_restaurant_id
    AND p.membership_id IS NOT NULL
  GROUP BY p.membership_id;
$$;

GRANT EXECUTE ON FUNCTION public.membership_stats(uuid) TO service_role;
