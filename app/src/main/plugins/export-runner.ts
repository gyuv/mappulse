/**
 * Run an exporter against a job's leads in the checkpoint DB. Shared by the
 * IPC handlers, auto-export on job completion, and the MCP server.
 */
import type { Entry } from "../scraper/entry";
import { getExporter, statusOf } from "./registry";
import type { ExportContext, ExporterConfig, ExportResult, LeadSource } from "./types";

/** The slice of ScanStore exports need (keeps this file DB-agnostic). */
export interface PlacesReader {
  places(jobId: string, opts: { limit?: number; offset?: number }): Entry[];
  summary(jobId: string): { places: number };
}

export function leadSource(store: PlacesReader, jobId: string, jobName: string): LeadSource {
  return {
    jobId,
    jobName,
    total: store.summary(jobId).places,
    async *batches(size: number) {
      // Page by offset rather than holding an iterator open: a running job
      // writes on the same connection and better-sqlite3 would reject it.
      for (let offset = 0; ; offset += size) {
        const batch = store.places(jobId, { limit: size, offset });
        if (batch.length === 0) return;
        yield batch;
        if (batch.length < size) return;
        // Give IPC and the scan a turn between pages of a large export.
        await new Promise<void>((r) => setImmediate(r));
      }
    },
  };
}

export async function runExport(
  exporterId: string,
  source: LeadSource,
  ctx: Omit<ExportContext, "config"> & { config?: ExporterConfig }
): Promise<ExportResult> {
  const exporter = getExporter(exporterId);
  if (!exporter) throw new Error(`Unknown exporter "${exporterId}"`);
  const st = statusOf(exporter);
  if (!st.available) throw new Error(`${exporter.meta.name} is unavailable: ${st.reason ?? ""}`);
  const config = ctx.config ?? {};
  const invalid = exporter.validate(config);
  if (invalid) throw new Error(`${exporter.meta.name}: ${invalid}`);
  if (exporter.target === "file" && !ctx.filePath)
    throw new Error(`${exporter.meta.name} needs a destination file.`);
  if (source.total === 0) throw new Error("This job has no leads to export yet.");
  return exporter.export(source, { ...ctx, config });
}
