import "server-only";
import { createServiceClient } from "@/lib/supabase/service";
import { extractBearerToken, safeHashEqual, sha256Hex } from "@/lib/printing/tokens";

export type AuthenticatedPrintAgent = {
  id: string;
  restaurant_id: string;
  name: string;
  restaurant_name: string;
};

/**
 * Verify a Local Print Agent's Bearer token against `print_agents`.
 * Enforces: active agent, non-revoked, active restaurant, constant-time hash match.
 */
export async function authenticatePrintAgent(
  request: Request
): Promise<AuthenticatedPrintAgent | null> {
  const token = extractBearerToken(request.headers.get("authorization"));
  if (!token || !token.startsWith("rs_pa_") || token.length < 32) {
    return null;
  }

  const hash = sha256Hex(token);
  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: agent, error } = await (service as any)
    .from("print_agents")
    .select("id, restaurant_id, name, token_hash, is_active, revoked_at, restaurants ( name, is_active, auto_kot_print_enabled )")
    .eq("token_hash", hash)
    .maybeSingle();

  if (error || !agent) return null;
  if (!safeHashEqual(agent.token_hash, hash)) return null;
  if (agent.is_active !== true || agent.revoked_at != null) return null;

  const rest = Array.isArray(agent.restaurants) ? agent.restaurants[0] : agent.restaurants;
  if (rest?.is_active === false || rest?.auto_kot_print_enabled !== true) return null;

  return {
    id: agent.id as string,
    restaurant_id: agent.restaurant_id as string,
    name: agent.name as string,
    restaurant_name: (rest?.name as string) ?? "Restaurant",
  };
}

export async function isPrintAgentStillActive(agentId: string): Promise<boolean> {
  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (service as any)
    .from("print_agents")
    .select("is_active, revoked_at, restaurants ( is_active, auto_kot_print_enabled )")
    .eq("id", agentId)
    .maybeSingle();

  if (!data || data.is_active !== true || data.revoked_at != null) return false;
  const rest = Array.isArray(data.restaurants) ? data.restaurants[0] : data.restaurants;
  return rest?.is_active !== false && rest?.auto_kot_print_enabled === true;
}
