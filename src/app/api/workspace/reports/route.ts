/** Purpose: Authorizes bounded, non-cacheable downloads without executing or storing reports. */

import { reportOptions } from "@/features/workspace/report-data";
import { workspaceHeader } from "@/features/workspace/team-data";
import { idOf, WorkspaceInputError } from "@/features/workspace/workspace-data";
import { workspaceResponse } from "@/features/workspace/workspace-route";
import { jsonResponse, readJson } from "@/lib/http";
import { reportFilename, reportMime, reportTable, serializeCsv, serializeJUnit } from "@/services/report-formats";
import { loadReport } from "@/services/report.service";
import { inWorkspace } from "@/services/workspace-access";

export const runtime = "nodejs";

type Limit = { expires: number; requests: Map<string, number>; active: Set<string> };
const state = globalThis as typeof globalThis & { studioReportLimit?: Limit };

export function POST(request: Request) {
  return workspaceResponse(request, async (user) => {
    const input = await readJson(request, 8192);
    if (!input.ok) throw jsonResponse({ message: input.message }, input.status);
    const options = reportOptions(input.value);
    const workspace = request.headers.get(workspaceHeader);
    const workspaceId = workspace === null ? user.id : idOf(workspace);
    const now = Date.now();
    const previous = state.studioReportLimit;
    const limit = previous && previous.expires > now ? previous
      : (state.studioReportLimit = { expires: now + 60_000, requests: new Map(), active: previous?.active ?? new Set() });
    const requests = limit.requests.get(user.id) ?? 0;
    if (requests >= 20 || (!requests && limit.requests.size >= 2000)) {
      throw jsonResponse({ message: "Report limit reached. Retry in a minute." }, 429, { "Retry-After": String(Math.ceil((limit.expires - now) / 1000)) });
    }
    if (limit.active.has(user.id) || limit.active.size >= 3) {
      throw jsonResponse({ message: "Report generation is busy. Try again in a few seconds." }, 429, { "Retry-After": "3" });
    }
    limit.active.add(user.id);
    limit.requests.set(user.id, requests + 1);
    try {
      const report = await inWorkspace(workspaceId, user.id, "view", (tx) => loadReport(tx, workspaceId, options), false);
      let bytes: Uint8Array<ArrayBuffer>;
      try {
        if (options.format === "pdf") {
          const { renderReportPdf } = await import("@/services/report-pdf");
          bytes = new Uint8Array(await renderReportPdf(report, options.sections));
        } else {
          const content = options.format === "csv" ? serializeCsv(reportTable(report, options.dataset!))
            : options.format === "junit" && report.type === "executions" ? serializeJUnit(report)
              : JSON.stringify(report, null, 2) + "\n";
          bytes = new TextEncoder().encode(content);
        }
      } catch (error) {
        if (error instanceof WorkspaceInputError) throw error;
        throw jsonResponse({ message: "The report could not be rendered. Try another format or a smaller scope." }, 500);
      }
      if (bytes.byteLength > 8 * 1024 * 1024) {
        throw new WorkspaceInputError("The report exceeds 8 MiB. Remove optional evidence or export a smaller scope.");
      }
      return new Response(bytes, { headers: {
        "Content-Type": reportMime[options.format],
        "Content-Disposition": `attachment; filename="${reportFilename(report, options.format, options.dataset)}"`,
        "Content-Length": String(bytes.byteLength), "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
      } });
    } finally {
      limit.active.delete(user.id);
    }
  });
}
