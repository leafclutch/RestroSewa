"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createServiceClient } from "@/lib/supabase/service";
import { getRestaurantUser } from "@/lib/auth/get-restaurant-user";
import { hasAnyPermission, PERMISSIONS } from "@/lib/permissions";
import { getRestaurantConfig, revalidateRestaurantInfo } from "@/lib/restaurant-info";
import { generatePairingCode } from "@/lib/printing/tokens";
import { cancelledBeforePrint, frozenLocation, tableLabelsBySession } from "@/lib/printing/issued-ticket";
import {
  formatSessionLocationLabel,
  joinOrderNotes,
  joinWaiters,
  orderTakenBy,
  isAgentOnline,
  type PrintDriverType,
  type PrintJobStatus,
  type PrintJobType,
  type PrintTicketPayload,
} from "@/lib/printing/ticket-payload";

export type DiscoveredPrinter = {
  name: string;
  is_default: boolean;
  status: string;
};

export type PrintAgentRow = {
  id: string;
  name: string;
  token_prefix: string | null;
  is_paired: boolean;
  has_pending_pairing: boolean;
  pairing_expires_at: string | null;
  is_active: boolean;
  revoked_at: string | null;
  last_seen_at: string | null;
  is_online: boolean;
  agent_version: string | null;
  hostname: string | null;
  os_info: string | null;
  discovered_printers: DiscoveredPrinter[];
  created_at: string;
};

export type PrinterRow = {
  id: string;
  agent_id: string;
  name: string;
  driver_type: PrintDriverType;
  device_identifier: string;
  paper_width_mm: 58 | 80;
  copies: number;
  cut_paper: boolean;
  beep: boolean;
  is_default: boolean;
  is_active: boolean;
  last_status: "online" | "offline" | "error" | "unknown";
  last_error: string | null;
  last_checked_at: string | null;
  created_at: string;
};

export type WorkstationPrinterRoute = {
  id: string;
  workstation_id: string;
  printer_id: string;
  ticket_kind: "all" | "order" | "void";
  copies: number;
  is_active: boolean;
};

export type PrintJobRow = {
  id: string;
  agent_id: string | null;
  printer_id: string | null;
  order_ticket_id: string | null;
  session_id: string | null;
  workstation_id: string | null;
  job_type: PrintJobType;
  status: PrintJobStatus;
  attempts: number;
  max_attempts: number;
  next_retry_at: string;
  expires_at: string | null;
  claimed_at: string | null;
  printed_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  payload: PrintTicketPayload;
  printer_name: string | null;
  agent_name: string | null;
  workstation_name: string | null;
};

export type AutoPrintSettings = {
  autoPrintEnabled: boolean;
  autoPrintCustomerOrders: boolean;
  autoPrintVoidTickets: boolean;
  printJobTtlMinutes: number;
};

export type PrintingAdminData = {
  settings: AutoPrintSettings;
  agents: PrintAgentRow[];
  printers: PrinterRow[];
  routes: WorkstationPrinterRoute[];
  recentJobs: PrintJobRow[];
};

const FLOOR_PRINT_RETRY_PERMS = [
  PERMISSIONS.CREATE_ORDERS,
  PERMISSIONS.PROCESS_PAYMENTS,
  PERMISSIONS.CLOSE_BILLS,
] as const;

function isOwner(ru: { role: string }): boolean {
  return ru.role === "restaurant_admin";
}

function canRetryFloorPrint(ru: { role: string; permissions: string[] }): boolean {
  return hasAnyPermission(ru, [...FLOOR_PRINT_RETRY_PERMS]);
}

const FEATURE_DISABLED_ERROR =
  "Automatic KOT printing is not enabled for this restaurant. Ask your platform administrator to enable it.";

async function isFeatureEnabled(restaurantId: string): Promise<boolean> {
  const cfg = await getRestaurantConfig(restaurantId);
  return cfg.autoKotPrintFeatureEnabled;
}

function mapPrintJobRow(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  row: any,
  printersById: Map<string, string>,
  agentsById: Map<string, string>
): PrintJobRow {
  const payload = (row.payload ?? {}) as PrintTicketPayload;
  return {
    id: row.id,
    agent_id: row.agent_id ?? null,
    printer_id: row.printer_id ?? null,
    order_ticket_id: row.order_ticket_id ?? null,
    session_id: row.session_id ?? null,
    workstation_id: row.workstation_id ?? null,
    job_type: row.job_type,
    status: row.status,
    attempts: Number(row.attempts ?? 0),
    max_attempts: Number(row.max_attempts ?? 5),
    next_retry_at: row.next_retry_at,
    expires_at: row.expires_at ?? null,
    claimed_at: row.claimed_at ?? null,
    printed_at: row.printed_at ?? null,
    last_error: row.last_error ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    payload,
    printer_name:
      (row.printer_id ? printersById.get(row.printer_id) : null) ??
      payload?.printer?.name ??
      null,
    agent_name: row.agent_id ? agentsById.get(row.agent_id) ?? null : null,
    workstation_name: payload?.workstation_name ?? null,
  };
}

export async function getPrintingAdminData(restaurantId: string): Promise<PrintingAdminData> {
  const service = createServiceClient();
  const [cfg, agentsRes, printersRes, routesRes, jobsRes] = await Promise.all([
    getRestaurantConfig(restaurantId),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("print_agents")
      .select(
        "id, name, token_prefix, token_hash, pairing_code_hash, pairing_expires_at, is_active, revoked_at, last_seen_at, agent_version, hostname, os_info, discovered_printers, created_at"
      )
      .eq("restaurant_id", restaurantId)
      .order("created_at", { ascending: true }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("printers")
      .select(
        "id, agent_id, name, driver_type, device_identifier, paper_width_mm, copies, cut_paper, beep, is_default, is_active, last_status, last_error, last_checked_at, created_at"
      )
      .eq("restaurant_id", restaurantId)
      .order("is_default", { ascending: false })
      .order("name", { ascending: true }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("workstation_printers")
      .select("id, workstation_id, printer_id, ticket_kind, copies, is_active")
      .eq("restaurant_id", restaurantId),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("print_jobs")
      .select(
        "id, agent_id, printer_id, order_ticket_id, session_id, workstation_id, job_type, status, attempts, max_attempts, next_retry_at, expires_at, claimed_at, printed_at, last_error, created_at, updated_at, payload"
      )
      .eq("restaurant_id", restaurantId)
      .order("created_at", { ascending: false })
      .limit(60),
  ]);

  const nowMs = Date.now();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const agents: PrintAgentRow[] = ((agentsRes.data as any[]) ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    token_prefix: a.token_prefix ?? null,
    is_paired: Boolean(a.token_hash),
    has_pending_pairing:
      Boolean(a.pairing_code_hash) &&
      Boolean(a.pairing_expires_at) &&
      Date.parse(a.pairing_expires_at) > nowMs,
    pairing_expires_at: a.pairing_expires_at ?? null,
    is_active: a.is_active !== false,
    revoked_at: a.revoked_at ?? null,
    last_seen_at: a.last_seen_at ?? null,
    is_online:
      a.is_active !== false &&
      a.revoked_at == null &&
      Boolean(a.token_hash) &&
      isAgentOnline(a.last_seen_at, nowMs),
    agent_version: a.agent_version ?? null,
    hostname: a.hostname ?? null,
    os_info: a.os_info ?? null,
    discovered_printers: Array.isArray(a.discovered_printers) ? a.discovered_printers : [],
    created_at: a.created_at,
  }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const printers: PrinterRow[] = ((printersRes.data as any[]) ?? []).map((p) => ({
    id: p.id,
    agent_id: p.agent_id,
    name: p.name,
    driver_type: p.driver_type === "network_escpos" ? "network_escpos" : "os_spooler",
    device_identifier: p.device_identifier,
    paper_width_mm: Number(p.paper_width_mm) === 58 ? 58 : 80,
    copies: Number(p.copies ?? 1),
    cut_paper: p.cut_paper !== false,
    beep: p.beep === true,
    is_default: p.is_default === true,
    is_active: p.is_active !== false,
    last_status: p.last_status ?? "unknown",
    last_error: p.last_error ?? null,
    last_checked_at: p.last_checked_at ?? null,
    created_at: p.created_at,
  }));

  const printersById = new Map(printers.map((p) => [p.id, p.name]));
  const agentsById = new Map(agents.map((a) => [a.id, a.name]));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const routes: WorkstationPrinterRoute[] = ((routesRes.data as any[]) ?? []).map((r) => ({
    id: r.id,
    workstation_id: r.workstation_id,
    printer_id: r.printer_id,
    ticket_kind: r.ticket_kind ?? "all",
    copies: Number(r.copies ?? 1),
    is_active: r.is_active !== false,
  }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recentJobs: PrintJobRow[] = ((jobsRes.data as any[]) ?? []).map((j) =>
    mapPrintJobRow(j, printersById, agentsById)
  );

  return {
    settings: {
      autoPrintEnabled: cfg.autoPrintEnabled,
      autoPrintCustomerOrders: cfg.autoPrintCustomerOrders,
      autoPrintVoidTickets: cfg.autoPrintVoidTickets,
      printJobTtlMinutes: cfg.printJobTtlMinutes,
    },
    agents,
    printers,
    routes,
    recentJobs,
  };
}

export async function updateAutoPrintSettings(input: AutoPrintSettings): Promise<{ error?: string }> {
  const ru = await getRestaurantUser();
  if (!isOwner(ru)) return { error: "Only restaurant admins can update automatic printing settings." };
  if (!(await isFeatureEnabled(ru.restaurant_id))) return { error: FEATURE_DISABLED_ERROR };

  const ttl = Math.max(1, Math.min(240, Math.round(Number(input.printJobTtlMinutes) || 30)));
  const service = createServiceClient();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: rest } = await (service as any)
    .from("restaurants")
    .select("settings")
    .eq("id", ru.restaurant_id)
    .maybeSingle();

  const settings = {
    ...(rest?.settings ?? {}),
    auto_print_enabled: Boolean(input.autoPrintEnabled),
    auto_print_customer_orders: Boolean(input.autoPrintCustomerOrders),
    auto_print_void_tickets: Boolean(input.autoPrintVoidTickets),
    print_job_ttl_minutes: ttl,
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (service as any)
    .from("restaurants")
    .update({ settings })
    .eq("id", ru.restaurant_id);

  if (error) return { error: error.message };

  revalidateRestaurantInfo(ru.restaurant_id);
  revalidatePath("/admin/workstations");
  return {};
}

export async function createPrintAgent(name: string): Promise<{
  error?: string;
  agentId?: string;
  pairingCode?: string;
  expiresAt?: string;
}> {
  const ru = await getRestaurantUser();
  if (!isOwner(ru)) return { error: "Only restaurant admins can register print computers." };
  if (!(await isFeatureEnabled(ru.restaurant_id))) return { error: FEATURE_DISABLED_ERROR };

  const trimmed = name.trim().slice(0, 80);
  if (!trimmed) return { error: "Computer name is required." };

  const pairing = generatePairingCode();
  const service = createServiceClient();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (service as any)
    .from("print_agents")
    .insert({
      restaurant_id: ru.restaurant_id,
      name: trimmed,
      pairing_code_hash: pairing.hash,
      pairing_expires_at: pairing.expiresAt,
      created_by: ru.id,
    })
    .select("id")
    .single();

  if (error || !data) return { error: error?.message ?? "Failed to create print agent." };

  revalidatePath("/admin/workstations");
  return {
    agentId: data.id as string,
    pairingCode: pairing.displayCode,
    expiresAt: pairing.expiresAt,
  };
}

export async function regenerateAgentPairingCode(agentId: string): Promise<{
  error?: string;
  pairingCode?: string;
  expiresAt?: string;
}> {
  const ru = await getRestaurantUser();
  if (!isOwner(ru)) return { error: "Only restaurant admins can manage print computers." };
  if (!(await isFeatureEnabled(ru.restaurant_id))) return { error: FEATURE_DISABLED_ERROR };

  const pairing = generatePairingCode();
  const service = createServiceClient();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (service as any)
    .from("print_agents")
    .update({
      pairing_code_hash: pairing.hash,
      pairing_expires_at: pairing.expiresAt,
      is_active: true,
      revoked_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", agentId)
    .eq("restaurant_id", ru.restaurant_id)
    .select("id")
    .maybeSingle();

  if (error || !data) return { error: error?.message ?? "Print computer not found." };

  revalidatePath("/admin/workstations");
  return {
    pairingCode: pairing.displayCode,
    expiresAt: pairing.expiresAt,
  };
}

export async function revokePrintAgent(agentId: string): Promise<{ error?: string }> {
  const ru = await getRestaurantUser();
  if (!isOwner(ru)) return { error: "Only restaurant admins can revoke print computers." };
  if (!(await isFeatureEnabled(ru.restaurant_id))) return { error: FEATURE_DISABLED_ERROR };

  const service = createServiceClient();
  const nowIso = new Date().toISOString();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (service as any)
    .from("print_agents")
    .update({
      is_active: false,
      revoked_at: nowIso,
      token_hash: null,
      token_prefix: null,
      pairing_code_hash: null,
      pairing_expires_at: null,
      updated_at: nowIso,
    })
    .eq("id", agentId)
    .eq("restaurant_id", ru.restaurant_id);

  if (error) return { error: error.message };
  revalidatePath("/admin/workstations");
  return {};
}

export async function deletePrintAgent(agentId: string): Promise<{ error?: string }> {
  const ru = await getRestaurantUser();
  if (!isOwner(ru)) return { error: "Only restaurant admins can delete print computers." };
  if (!(await isFeatureEnabled(ru.restaurant_id))) return { error: FEATURE_DISABLED_ERROR };

  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (service as any)
    .from("print_agents")
    .delete()
    .eq("id", agentId)
    .eq("restaurant_id", ru.restaurant_id);

  if (error) return { error: error.message };
  revalidatePath("/admin/workstations");
  return {};
}

export type SavePrinterInput = {
  id?: string;
  agent_id: string;
  name: string;
  driver_type: PrintDriverType;
  device_identifier: string;
  paper_width_mm: 58 | 80;
  copies: number;
  cut_paper: boolean;
  beep: boolean;
  is_default: boolean;
  is_active: boolean;
};

function validateNetworkTarget(target: string): string | null {
  const trimmed = target.trim();
  const m = trimmed.match(/^([a-zA-Z0-9.-]+)(?::(\d{1,5}))?$/);
  if (!m) return null;
  const host = m[1];
  const port = m[2] ? Number(m[2]) : 9100;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return `${host}:${port}`;
}

export async function savePrinter(input: SavePrinterInput): Promise<{ error?: string; id?: string }> {
  const ru = await getRestaurantUser();
  if (!isOwner(ru)) return { error: "Only restaurant admins can configure printers." };
  if (!(await isFeatureEnabled(ru.restaurant_id))) return { error: FEATURE_DISABLED_ERROR };

  const name = input.name.trim().slice(0, 80);
  if (!name) return { error: "Printer name is required." };

  const driverType: PrintDriverType =
    input.driver_type === "network_escpos" ? "network_escpos" : "os_spooler";

  let deviceId = input.device_identifier.trim().slice(0, 160);
  if (!deviceId) {
    return {
      error:
        driverType === "network_escpos"
          ? "Printer IP address (e.g. 192.168.1.50:9100) is required."
          : "Windows printer name is required.",
    };
  }
  if (driverType === "network_escpos") {
    const normalized = validateNetworkTarget(deviceId);
    if (!normalized) return { error: "Invalid network printer address. Use IP:port (e.g. 192.168.1.50:9100)." };
    deviceId = normalized;
  }

  const service = createServiceClient();

  // Verify agent belongs to this restaurant.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: agent } = await (service as any)
    .from("print_agents")
    .select("id")
    .eq("id", input.agent_id)
    .eq("restaurant_id", ru.restaurant_id)
    .maybeSingle();
  if (!agent) return { error: "Selected print computer was not found." };

  // Clear previous default before setting a new one (unique partial index).
  if (input.is_default) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q = (service as any)
      .from("printers")
      .update({ is_default: false, updated_at: new Date().toISOString() })
      .eq("restaurant_id", ru.restaurant_id)
      .eq("is_default", true);
    if (input.id) q.neq("id", input.id);
    await q;
  }

  const record = {
    restaurant_id: ru.restaurant_id,
    agent_id: input.agent_id,
    name,
    driver_type: driverType,
    device_identifier: deviceId,
    paper_width_mm: input.paper_width_mm === 58 ? 58 : 80,
    copies: Math.max(1, Math.min(3, Math.round(Number(input.copies) || 1))),
    cut_paper: input.cut_paper !== false,
    beep: input.beep === true,
    is_default: Boolean(input.is_default),
    is_active: input.is_active !== false,
    updated_at: new Date().toISOString(),
  };

  if (input.id) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (service as any)
      .from("printers")
      .update(record)
      .eq("id", input.id)
      .eq("restaurant_id", ru.restaurant_id)
      .select("id")
      .maybeSingle();
    if (error || !data) return { error: error?.message ?? "Failed to update printer." };
    revalidatePath("/admin/workstations");
    return { id: data.id as string };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (service as any)
    .from("printers")
    .insert(record)
    .select("id")
    .single();
  if (error || !data) return { error: error?.message ?? "Failed to create printer." };

  revalidatePath("/admin/workstations");
  return { id: data.id as string };
}

export async function deletePrinter(printerId: string): Promise<{ error?: string }> {
  const ru = await getRestaurantUser();
  if (!isOwner(ru)) return { error: "Only restaurant admins can delete printers." };
  if (!(await isFeatureEnabled(ru.restaurant_id))) return { error: FEATURE_DISABLED_ERROR };

  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (service as any)
    .from("printers")
    .delete()
    .eq("id", printerId)
    .eq("restaurant_id", ru.restaurant_id);

  if (error) return { error: error.message };
  revalidatePath("/admin/workstations");
  return {};
}

export async function saveWorkstationPrinterRoutes(
  workstationId: string,
  routes: { printer_id: string; ticket_kind: "all" | "order" | "void"; copies: number }[]
): Promise<{ error?: string }> {
  const ru = await getRestaurantUser();
  if (!isOwner(ru)) return { error: "Only restaurant admins can configure workstation routing." };
  if (!(await isFeatureEnabled(ru.restaurant_id))) return { error: FEATURE_DISABLED_ERROR };

  const service = createServiceClient();

  // Verify workstation ownership + filter printer IDs to this restaurant.
  const [wsRes, prRes] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("workstations")
      .select("id")
      .eq("id", workstationId)
      .eq("restaurant_id", ru.restaurant_id)
      .maybeSingle(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("printers")
      .select("id")
      .eq("restaurant_id", ru.restaurant_id),
  ]);

  if (!wsRes.data) return { error: "Workstation not found." };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const validPrinterIds = new Set(((prRes.data as any[]) ?? []).map((p) => p.id as string));

  // Replace all routes for this workstation cleanly.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: delErr } = await (service as any)
    .from("workstation_printers")
    .delete()
    .eq("restaurant_id", ru.restaurant_id)
    .eq("workstation_id", workstationId);
  if (delErr) return { error: delErr.message };

  const dedup = new Map<string, { printer_id: string; ticket_kind: "all" | "order" | "void"; copies: number }>();
  for (const r of routes) {
    if (!validPrinterIds.has(r.printer_id)) continue;
    const kind = r.ticket_kind === "order" || r.ticket_kind === "void" ? r.ticket_kind : "all";
    const copies = Math.max(1, Math.min(3, Math.round(Number(r.copies) || 1)));
    dedup.set(`${r.printer_id}:${kind}`, { printer_id: r.printer_id, ticket_kind: kind, copies });
  }

  if (dedup.size > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: insErr } = await (service as any).from("workstation_printers").insert(
      [...dedup.values()].map((r) => ({
        restaurant_id: ru.restaurant_id,
        workstation_id: workstationId,
        printer_id: r.printer_id,
        ticket_kind: r.ticket_kind,
        copies: r.copies,
        is_active: true,
      }))
    );
    if (insErr) return { error: insErr.message };
  }

  revalidatePath("/admin/workstations");
  return {};
}

export async function sendTestPrint(printerId: string): Promise<{ error?: string; jobId?: string }> {
  const ru = await getRestaurantUser();
  if (!isOwner(ru)) return { error: "Only restaurant admins can send test prints." };
  if (!(await isFeatureEnabled(ru.restaurant_id))) return { error: FEATURE_DISABLED_ERROR };

  const service = createServiceClient();
  const [cfg, prRes] = await Promise.all([
    getRestaurantConfig(ru.restaurant_id),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("printers")
      .select(
        "id, agent_id, name, driver_type, device_identifier, paper_width_mm, copies, cut_paper, beep, is_active, print_agents ( id, is_active, revoked_at, token_hash )"
      )
      .eq("id", printerId)
      .eq("restaurant_id", ru.restaurant_id)
      .maybeSingle(),
  ]);

  const pr = prRes.data;
  if (!pr) return { error: "Printer not found." };
  const agent = Array.isArray(pr.print_agents) ? pr.print_agents[0] : pr.print_agents;
  if (!agent || agent.is_active !== true || agent.revoked_at != null || !agent.token_hash) {
    return { error: "The print computer for this printer is not paired or has been revoked." };
  }

  const testId = randomUUID();
  const nowIso = new Date().toISOString();
  const payload: PrintTicketPayload = {
    kind: "test",
    restaurant_name: cfg.name,
    ticket_id: testId,
    workstation_name: "Test Print",
    location_label: "TEST PRINT",
    staff_name: ru.display_name,
    printed_at: nowIso,
    items: [],
    printer: {
      id: pr.id,
      name: pr.name,
      driver_type: pr.driver_type === "network_escpos" ? "network_escpos" : "os_spooler",
      device_identifier: pr.device_identifier,
      paper_width_mm: Number(pr.paper_width_mm) === 58 ? 58 : 80,
      copies: 1,
      cut_paper: pr.cut_paper !== false,
      beep: pr.beep === true,
    },
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: job, error } = await (service as any)
    .from("print_jobs")
    .insert({
      restaurant_id: ru.restaurant_id,
      agent_id: pr.agent_id,
      printer_id: pr.id,
      job_type: "test",
      status: "pending",
      idempotency_key: `test:${pr.id}:${testId}`,
      payload,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      triggered_by: ru.id,
    })
    .select("id")
    .single();

  if (error || !job) return { error: error?.message ?? "Failed to queue test print." };

  revalidatePath("/admin/workstations");
  return { jobId: job.id as string };
}

export async function retryPrintJob(jobId: string): Promise<{ error?: string }> {
  const ru = await getRestaurantUser();
  if (!canRetryFloorPrint(ru)) {
    return { error: "You don't have permission to retry print jobs." };
  }

  const cfg = await getRestaurantConfig(ru.restaurant_id);
  if (!cfg.autoKotPrintFeatureEnabled) return { error: FEATURE_DISABLED_ERROR };
  const service = createServiceClient();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (service as any).rpc("retry_print_job", {
    p_restaurant_id: ru.restaurant_id,
    p_job_id: jobId,
    p_triggered_by: ru.id,
    p_ttl_minutes: cfg.printJobTtlMinutes,
  });

  if (error) {
    if (error.message?.includes("PRINT_JOB_ALREADY_PRINTED")) {
      return { error: "This job has already printed. Use Reprint if you want another copy." };
    }
    if (error.message?.includes("PRINTER_UNAVAILABLE")) {
      return { error: "Assigned printer or print computer is inactive or disconnected." };
    }
    if (error.message?.includes("PRINT_JOB_NOT_FOUND")) {
      return { error: "Print job not found." };
    }
    return { error: "Failed to retry print job." };
  }

  revalidatePath("/admin/workstations");
  return {};
}

export async function cancelPrintJob(jobId: string): Promise<{ error?: string }> {
  const ru = await getRestaurantUser();
  if (!canRetryFloorPrint(ru)) {
    return { error: "You don't have permission to cancel print jobs." };
  }
  if (!(await isFeatureEnabled(ru.restaurant_id))) return { error: FEATURE_DISABLED_ERROR };

  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (service as any).rpc("cancel_print_job", {
    p_restaurant_id: ru.restaurant_id,
    p_job_id: jobId,
  });

  if (error) {
    if (error.message?.includes("PRINT_JOB_NOT_FOUND")) {
      return { error: "Print job is already completed or cancelled." };
    }
    return { error: "Failed to cancel print job." };
  }

  revalidatePath("/admin/workstations");
  return {};
}

/**
 * Queue an intentional agent reprint of an already-issued KOT/Void ticket.
 * Preserves immutable ordered quantities and existing OT number (never burns a new OT number).
 */
export async function enqueueTicketReprint(ticketId: string): Promise<{ error?: string; count?: number }> {
  const ru = await getRestaurantUser();
  if (!canRetryFloorPrint(ru)) {
    return { error: "You don't have permission to reprint tickets." };
  }
  if (!(await isFeatureEnabled(ru.restaurant_id))) return { error: FEATURE_DISABLED_ERROR };

  const service = createServiceClient();
  const [cfg, ticketRes] = await Promise.all([
    getRestaurantConfig(ru.restaurant_id),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("order_tickets")
      .select(
        "id, restaurant_id, session_id, workstation_id, workstation_name, kind, ot_number, prefix, location_label, printed_at"
      )
      .eq("id", ticketId)
      .eq("restaurant_id", ru.restaurant_id)
      .maybeSingle(),
  ]);

  const ticket = ticketRes.data;
  if (!ticket) return { error: "Ticket not found." };

  const [sessionRes, itemsRes, routesRes, defaultPrRes] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("sessions")
      .select("id, type, bill_number, customer_name, customer_phone, restaurant_tables ( number ), rooms ( number )")
      .eq("id", ticket.session_id)
      .maybeSingle(),
    ticket.kind === "void"
      ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (service as any)
          .from("session_order_item_cancellations")
          .select("id, qty, session_order_items ( item_name, is_custom )")
          .eq("void_ticket_id", ticket.id)
          .order("cancelled_at")
      : // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (service as any)
          .from("session_order_items")
          .select(
            "id, item_name, quantity, notes, is_custom, session_orders ( via_qr, notes, restaurant_users ( display_name ) ), session_order_item_cancellations ( qty, cancelled_at )"
          )
          .eq("ticket_id", ticket.id)
          .order("created_at"),
    ticket.workstation_id
      ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (service as any)
          .from("workstation_printers")
          .select(
            "copies, ticket_kind, printers ( id, agent_id, name, driver_type, device_identifier, paper_width_mm, copies, cut_paper, beep, is_active, print_agents ( id, is_active, revoked_at, token_hash ) )"
          )
          .eq("restaurant_id", ru.restaurant_id)
          .eq("workstation_id", ticket.workstation_id)
          .eq("is_active", true)
          .in("ticket_kind", ticket.kind === "void" ? ["all", "void"] : ["all", "order"])
      : Promise.resolve({ data: [] }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("printers")
      .select(
        "id, agent_id, name, driver_type, device_identifier, paper_width_mm, copies, cut_paper, beep, is_active, print_agents ( id, is_active, revoked_at, token_hash )"
      )
      .eq("restaurant_id", ru.restaurant_id)
      .eq("is_default", true)
      .eq("is_active", true)
      .maybeSingle(),
  ]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const isHealthyPrinter = (p: any) => {
    if (!p || p.is_active !== true) return false;
    const a = Array.isArray(p.print_agents) ? p.print_agents[0] : p.print_agents;
    return Boolean(a && a.is_active === true && a.revoked_at == null && a.token_hash);
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const targetMap = new Map<string, { printer: any; copies: number }>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const r of (routesRes.data as any[]) ?? []) {
    const pr = Array.isArray(r.printers) ? r.printers[0] : r.printers;
    if (!isHealthyPrinter(pr)) continue;
    if (!targetMap.has(pr.id)) {
      targetMap.set(pr.id, { printer: pr, copies: 1 });
    }
  }
  if (targetMap.size === 0 && isHealthyPrinter(defaultPrRes.data)) {
    targetMap.set(defaultPrRes.data.id, { printer: defaultPrRes.data, copies: 1 });
  }
  if (targetMap.size === 0) {
    return { error: "No active printer is configured for this workstation. Use manual browser print." };
  }

  const sess = sessionRes.data;
  const inRoom = Boolean(sess?.rooms?.number);
  const location = ticket.location_label
    ? frozenLocation(
        ticket.location_label,
        inRoom,
        inRoom ? (await tableLabelsBySession(service, [ticket.session_id])).get(ticket.session_id) : undefined
      )
    : formatSessionLocationLabel({
        tableNumber: sess?.restaurant_tables?.number,
        roomNumber: sess?.rooms?.number,
        sessionType: sess?.type,
      });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lines = ((itemsRes.data as any[]) ?? []).map((row) =>
    ticket.kind === "void"
      ? {
          id: row.id as string,
          item_name: (row.session_order_items?.item_name as string) ?? "Item",
          quantity: Number(row.qty ?? 0),
          notes: null,
          is_custom: Boolean(row.session_order_items?.is_custom),
        }
      : {
          id: row.id as string,
          item_name: row.item_name as string,
          quantity:
            Number(row.quantity ?? 0) -
            cancelledBeforePrint(row.session_order_item_cancellations, ticket.printed_at),
          notes: (row.notes as string | null) ?? null,
          is_custom: Boolean(row.is_custom),
        }
  );

  const waiterName =
    ticket.kind === "void"
      ? null
      : // eslint-disable-next-line @typescript-eslint/no-explicit-any
        joinWaiters(((itemsRes.data as any[]) ?? []).map((row) => orderTakenBy(row.session_orders ?? {})));

  const orderNotes =
    ticket.kind === "void"
      ? []
      : // eslint-disable-next-line @typescript-eslint/no-explicit-any
        joinOrderNotes(((itemsRes.data as any[]) ?? []).map((row) => row.session_orders?.notes));

  const reqId = randomUUID();
  const expiresAt = new Date(Date.now() + cfg.printJobTtlMinutes * 60 * 1000).toISOString();
  const inserts = [...targetMap.values()].map(({ printer: p }) => {
    const payload: PrintTicketPayload = {
      kind: ticket.kind === "void" ? "void" : "order",
      restaurant_name: cfg.name,
      ticket_id: ticket.id,
      session_id: ticket.session_id,
      ot_number: ticket.ot_number,
      prefix: ticket.prefix,
      workstation_id: ticket.workstation_id,
      workstation_name: ticket.workstation_name ?? "General",
      location_label: location,
      customer_name: sess?.customer_name ?? null,
      customer_phone: sess?.customer_phone ?? null,
      staff_name: ru.display_name,
      waiter_name: waiterName,
      order_notes: orderNotes,
      bill_number: sess?.bill_number ?? null,
      bill_number_pad: cfg.bill_number_pad,
      bill_number_label: cfg.bill_number_label,
      printed_at: ticket.printed_at,
      items: lines,
      is_reprint: true,
      printer: {
        id: p.id,
        name: p.name,
        driver_type: p.driver_type === "network_escpos" ? "network_escpos" : "os_spooler",
        device_identifier: p.device_identifier,
        paper_width_mm: Number(p.paper_width_mm) === 58 ? 58 : 80,
        copies: 1,
        cut_paper: p.cut_paper !== false,
        beep: p.beep === true,
      },
    };

    return {
      restaurant_id: ru.restaurant_id,
      agent_id: p.agent_id,
      printer_id: p.id,
      order_ticket_id: ticket.id,
      session_id: ticket.session_id,
      workstation_id: ticket.workstation_id,
      job_type: "reprint" as const,
      status: "pending" as const,
      idempotency_key: `reprint:${ticket.id}:printer:${p.id}:${reqId}`,
      payload,
      expires_at: expiresAt,
      triggered_by: ru.id,
    };
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (service as any).from("print_jobs").insert(inserts);
  if (error) return { error: error.message };

  revalidatePath("/admin/workstations");
  return { count: inserts.length };
}

export type SessionPrintJobSummary = {
  id: string;
  order_ticket_id: string | null;
  job_type: PrintJobType;
  status: PrintJobStatus;
  printer_name: string | null;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  printed_at: string | null;
  created_at: string;
};

export type SessionPrintOverview = {
  autoPrintEnabled: boolean;
  hasConfiguredAgents: boolean;
  hasOnlineAgent: boolean;
  jobs: SessionPrintJobSummary[];
};

export async function getSessionPrintOverview(sessionId: string): Promise<SessionPrintOverview> {
  const ru = await getRestaurantUser();
  const cfg = await getRestaurantConfig(ru.restaurant_id);
  if (!cfg.autoKotPrintFeatureEnabled) {
    return {
      autoPrintEnabled: false,
      hasConfiguredAgents: false,
      hasOnlineAgent: false,
      jobs: [],
    };
  }

  const service = createServiceClient();

  const [agentsRes, jobsRes] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("print_agents")
      .select("id, last_seen_at, is_active, revoked_at, token_hash")
      .eq("restaurant_id", ru.restaurant_id)
      .eq("is_active", true)
      .is("revoked_at", null)
      .not("token_hash", "is", null),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("print_jobs")
      .select("id, order_ticket_id, job_type, status, attempts, max_attempts, last_error, printed_at, created_at, payload")
      .eq("restaurant_id", ru.restaurant_id)
      .eq("session_id", sessionId)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const activeAgents = (agentsRes.data as any[]) ?? [];
  const nowMs = Date.now();
  const hasOnlineAgent = activeAgents.some((a) => isAgentOnline(a.last_seen_at, nowMs));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const jobs: SessionPrintJobSummary[] = ((jobsRes.data as any[]) ?? []).map((j) => ({
    id: j.id,
    order_ticket_id: j.order_ticket_id ?? null,
    job_type: j.job_type,
    status: j.status,
    printer_name: j.payload?.printer?.name ?? null,
    attempts: Number(j.attempts ?? 0),
    max_attempts: Number(j.max_attempts ?? 5),
    last_error: j.last_error ?? null,
    printed_at: j.printed_at ?? null,
    created_at: j.created_at,
  }));

  return {
    autoPrintEnabled: cfg.autoPrintEnabled,
    hasConfiguredAgents: activeAgents.length > 0,
    hasOnlineAgent,
    jobs,
  };
}
