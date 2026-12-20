import { createServiceClient } from "@/lib/supabase/service";
import { subscribe, isListening, type Topic } from "@/lib/realtime/bus";
import {
  authenticatePrintAgent,
  isPrintAgentStillActive,
} from "@/lib/printing/agent-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEARTBEAT_MS = 25_000;

export async function GET(request: Request) {
  const agent = await authenticatePrintAgent(request);
  if (!agent) {
    return new Response("Unauthorized", { status: 401 });
  }

  // Record immediate presence on stream open.
  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  void (service as any)
    .from("print_agents")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("id", agent.id);

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;

      const closeStream = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        unsubscribe?.();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closeStream();
        }
      };

      unsubscribe = await subscribe(agent.restaurant_id, (topic: Topic) => {
        if (topic === "print_jobs") {
          send(`event: print_jobs\ndata: {}\n\n`);
        } else if (topic === "workstations" || topic === "settings") {
          // Check for immediate revocation or superadmin feature disable.
          void isPrintAgentStillActive(agent.id).then((active) => {
            if (!active) {
              send(`event: revoked\ndata: {}\n\n`);
              closeStream();
            }
          });
        }
      });

      send(
        `event: ready\ndata: ${JSON.stringify({
          listening: isListening(),
          agent_id: agent.id,
        })}\n\n`
      );

      heartbeat = setInterval(() => send(`: ping\n\n`), HEARTBEAT_MS);

      request.signal.addEventListener("abort", closeStream);
    },
    cancel() {
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
