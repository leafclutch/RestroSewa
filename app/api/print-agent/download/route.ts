import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { getCurrentStaff } from "@/lib/auth/current-user";
import { getRestaurantConfig } from "@/lib/restaurant-info";
import { buildZipArchive } from "@/lib/printing/zip-builder";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AGENT_FILES = [
  "package.json",
  "README.md",
  "setup-windows.bat",
  "setup-windows.ps1",
  "scripts/install-windows-service.ps1",
  "scripts/uninstall-windows-service.ps1",
  "src/index.mjs",
  "src/agent.mjs",
  "src/config.mjs",
  "src/journal.mjs",
  "src/escpos.mjs",
  "src/ticket-image.mjs",
  "src/drivers/render-ticket.ps1",
  "src/drivers/dispatcher.mjs",
  "src/drivers/windows-spooler.mjs",
  "src/drivers/network-escpos.mjs",
] as const;

export async function GET(request: Request) {
  const staff = await getCurrentStaff();
  if (!staff || staff.role !== "restaurant_admin") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const cfg = await getRestaurantConfig(staff.restaurant_id);
  if (!cfg.autoKotPrintFeatureEnabled) {
    return NextResponse.json(
      { error: "Automatic KOT printing is not enabled for this restaurant." },
      { status: 403 }
    );
  }

  const rootDir = path.join(process.cwd(), "print-agent");
  // Behind the Coolify/Traefik proxy, request.url is the internal address
  // (e.g. https://localhost:3000), so prefer the forwarded public host.
  const fwdHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const fwdProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  const host = fwdHost || request.headers.get("host") || "";
  let origin = host ? `${fwdProto}://${host}` : new URL(request.url).origin;
  if (/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(origin)) {
    origin = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "") || "";
  }

  try {
    const entries = AGENT_FILES.map((relPath) => {
      const fullPath = path.join(rootDir, relPath);
      let content = fs.readFileSync(fullPath);

      // Pre-fill the live origin URL inside setup-windows.ps1 so self-hosted / custom domains work out-of-the-box.
      if (relPath === "setup-windows.ps1" && origin.startsWith("http")) {
        const text = content
          .toString("utf8")
          .replace(
            '$defaultUrl = "https://hrestrosewa.leafclutch.com.np"',
            `$defaultUrl = "${origin.replace(/"/g, "")}"`
          );
        content = Buffer.from(text, "utf8");
      }

      return {
        name: `HRestroSewa-Print-Agent/${relPath}`,
        content,
      };
    });

    const zipBuffer = buildZipArchive(entries);

    return new Response(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": 'attachment; filename="HRestroSewa-Print-Agent.zip"',
        "Content-Length": String(zipBuffer.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("[print-agent/download] failed to build archive:", err);
    return NextResponse.json(
      { error: "Print agent package is temporarily unavailable." },
      { status: 500 }
    );
  }
}
