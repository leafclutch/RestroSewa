import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import {
  generateAgentToken,
  normalizePairingCode,
  safeHashEqual,
  sha256Hex,
} from "@/lib/printing/tokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type DiscoveredPrinterInput = {
  name?: unknown;
  is_default?: unknown;
  status?: unknown;
};

function sanitizeDiscoveredPrinters(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  const out: { name: string; is_default: boolean; status: string }[] = [];
  for (const item of raw.slice(0, 50) as DiscoveredPrinterInput[]) {
    const name = typeof item?.name === "string" ? item.name.trim().slice(0, 160) : "";
    if (!name) continue;
    out.push({
      name,
      is_default: Boolean(item?.is_default),
      status: typeof item?.status === "string" ? item.status.slice(0, 40) : "unknown",
    });
  }
  return out;
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const rawCode = typeof body.pairing_code === "string" ? body.pairing_code : "";
  const normalized = normalizePairingCode(rawCode);
  if (normalized.length < 8) {
    return NextResponse.json({ error: "Invalid pairing code." }, { status: 400 });
  }

  const codeHash = sha256Hex(normalized);
  const service = createServiceClient();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: agent, error } = await (service as any)
    .from("print_agents")
    .select(
      "id, restaurant_id, name, pairing_code_hash, pairing_expires_at, is_active, revoked_at, restaurants ( name, is_active, auto_kot_print_enabled )"
    )
    .eq("pairing_code_hash", codeHash)
    .maybeSingle();

  if (error || !agent || !safeHashEqual(agent.pairing_code_hash, codeHash)) {
    return NextResponse.json({ error: "Pairing code is invalid or already used." }, { status: 401 });
  }

  if (agent.is_active !== true || agent.revoked_at != null) {
    return NextResponse.json({ error: "This print agent has been revoked." }, { status: 403 });
  }

  const rest = Array.isArray(agent.restaurants) ? agent.restaurants[0] : agent.restaurants;
  if (rest?.is_active === false) {
    return NextResponse.json({ error: "Restaurant account is inactive." }, { status: 403 });
  }
  if (rest?.auto_kot_print_enabled !== true) {
    return NextResponse.json(
      { error: "Automatic KOT printing is not enabled for this restaurant." },
      { status: 403 }
    );
  }

  if (!agent.pairing_expires_at || Date.parse(agent.pairing_expires_at) <= Date.now()) {
    return NextResponse.json(
      { error: "Pairing code has expired. Generate a new code in HRestroSewa Admin." },
      { status: 401 }
    );
  }

  const token = generateAgentToken();
  const hostname =
    typeof body.hostname === "string" ? body.hostname.trim().slice(0, 120) || null : null;
  const osInfo =
    typeof body.os_info === "string" ? body.os_info.trim().slice(0, 160) || null : null;
  const agentVersion =
    typeof body.agent_version === "string" ? body.agent_version.trim().slice(0, 40) || null : null;
  const discoveredPrinters = sanitizeDiscoveredPrinters(body.discovered_printers);
  const nowIso = new Date().toISOString();

  // Atomically consume the one-time pairing code (CAS on pairing_code_hash).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: updated, error: updateErr } = await (service as any)
    .from("print_agents")
    .update({
      token_hash: token.hash,
      token_prefix: token.prefix,
      pairing_code_hash: null,
      pairing_expires_at: null,
      last_seen_at: nowIso,
      hostname,
      os_info: osInfo,
      agent_version: agentVersion,
      ...(body.discovered_printers !== undefined
        ? { discovered_printers: discoveredPrinters }
        : {}),
      updated_at: nowIso,
    })
    .eq("id", agent.id)
    .eq("pairing_code_hash", codeHash)
    .select("id")
    .maybeSingle();

  if (updateErr || !updated) {
    return NextResponse.json(
      { error: "Pairing code was already consumed. Generate a new code." },
      { status: 409 }
    );
  }

  return NextResponse.json({
    agent_id: agent.id,
    restaurant_id: agent.restaurant_id,
    restaurant_name: rest?.name ?? "Restaurant",
    agent_name: agent.name,
    token: token.raw,
  });
}
