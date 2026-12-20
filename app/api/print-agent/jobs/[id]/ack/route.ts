import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { authenticatePrintAgent } from "@/lib/printing/agent-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const agent = await authenticatePrintAgent(request);
  if (!agent) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: "Missing job id." }, { status: 400 });
  }

  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: job, error } = await (service as any).rpc("ack_print_job", {
    p_agent_id: agent.id,
    p_job_id: id,
  });

  if (error) {
    if (error.message?.includes("PRINT_JOB_NOT_FOUND")) {
      return NextResponse.json({ error: "Print job not found." }, { status: 404 });
    }
    return NextResponse.json({ error: "Failed to acknowledge print job." }, { status: 500 });
  }

  const nowIso = new Date().toISOString();
  // Mark printer healthy on successful print.
  if (job?.printer_id) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (service as any)
      .from("printers")
      .update({
        last_status: "online",
        last_error: null,
        last_checked_at: nowIso,
      })
      .eq("id", job.printer_id)
      .eq("agent_id", agent.id)
      .eq("restaurant_id", agent.restaurant_id);
  }

  return NextResponse.json({ ok: true, job });
}
