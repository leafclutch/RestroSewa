import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { authenticatePrintAgent } from "@/lib/printing/agent-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const agent = await authenticatePrintAgent(request);
  if (!agent) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let limit = 10;
  let leaseSeconds = 45;
  try {
    const body = (await request.json()) as { limit?: unknown; lease_seconds?: unknown };
    if (typeof body?.limit === "number" && Number.isFinite(body.limit)) {
      limit = Math.max(1, Math.min(50, Math.round(body.limit)));
    }
    if (typeof body?.lease_seconds === "number" && Number.isFinite(body.lease_seconds)) {
      leaseSeconds = Math.max(15, Math.min(300, Math.round(body.lease_seconds)));
    }
  } catch {
    // empty body is valid
  }

  const service = createServiceClient();

  // Touch presence alongside claim so active polling keeps the agent online.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [{ data: jobs, error }] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any).rpc("claim_print_jobs", {
      p_agent_id: agent.id,
      p_limit: limit,
      p_lease_seconds: leaseSeconds,
    }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("print_agents")
      .update({ last_seen_at: new Date().toISOString() })
      .eq("id", agent.id),
  ]);

  if (error) {
    console.error("[print-agent/claim] RPC failed:", error.message);
    return NextResponse.json({ error: "Failed to claim print jobs." }, { status: 500 });
  }

  return NextResponse.json({ jobs: jobs ?? [] });
}
