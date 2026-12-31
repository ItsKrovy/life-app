import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import { checkR2ReleaseStorage } from "@/lib/android-releases";
import {
  deleteStoredFile,
  fileDownloadPath,
  getStoredFile,
  isDatabaseConfigured,
  listStoredFiles,
  loadDocument,
  loadDocumentState,
  modifyDocument,
  pingDatabase,
  putStoredFile,
  randomSuffix,
  saveDocument,
} from "@/lib/db/storage";
import {
  createDefaultSettings,
  normalizePlannerSettings,
  type PlannerSettings,
} from "@/modules/savings/lib/defaults";
import { SPEND_BLOB_PATH, SPEND_LOGS_PATH, SPEND_STEAM_WISHLIST_PATH } from "@/modules/spend/lib/paths";
import { SALARY_LOGS_PATH } from "@/modules/spend/lib/salary-logs";
import { AI_DATA_PATH } from "@/modules/ai/lib/types";
import { webProtectionEnabled } from "./auth-v2.server";

export type BlobFileMeta = {
  url: string;
  pathname: string;
  downloadUrl?: string;
  size?: number;
  uploadedAt?: string;
};

export type BlobStatus = {
  configured: boolean;
  connected: boolean;
  error?: string;
  fileCount?: number;
};

/** Generic module document: `{ updatedAt, data }` at a namespaced path. */
export type JsonEnvelope<T = unknown> = {
  updatedAt: string;
  data: T;
};

/** Envelope stored at state/planner.json */
export type PlannerCloudEnvelope = {
  updatedAt: string;
  settings: PlannerSettings;
};

import { coordinatorEnabled, coordinatorRequest, documentsConfigured, readCoordinated, commitCoordinated, RevisionConflict, type SaveContext } from "./coordinator-client";
import { DOCUMENT_PATHS, LIFE_INBOX_DATA_PATH, QUICK_COMMAND_DATA_PATH, type Version } from "./storage-protocol";

const STATE_PATH = "state/planner.json";

function toFileMeta(row: {
  pathname: string;
  size: number;
  uploadedAt: Date;
}): BlobFileMeta {
  return {
    url: row.pathname,
    pathname: row.pathname,
    downloadUrl: fileDownloadPath(row.pathname),
    size: row.size,
    uploadedAt: row.uploadedAt.toISOString(),
  };
}

function parseEnvelope(payload: unknown): JsonEnvelope | null {
  if (!payload || typeof payload !== "object") return null;
  const parsed = payload as Partial<JsonEnvelope> & Record<string, unknown>;
  if (parsed.data !== undefined && typeof parsed.updatedAt === "string") {
    return { updatedAt: parsed.updatedAt, data: parsed.data };
  }
  const updatedAt =
    typeof parsed.updatedAt === "string"
      ? parsed.updatedAt
      : new Date().toISOString();
  return { updatedAt, data: parsed };
}

export const getBlobStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async (): Promise<BlobStatus> => {
    if (coordinatorEnabled()) {
      try { await coordinatorRequest("/health"); return { configured: true, connected: true }; }
      catch { return { configured: documentsConfigured(), connected: false, error: "Cannot reach document storage" }; }
    }
    if (!isDatabaseConfigured()) {
      return {
        configured: false,
        connected: false,
        error: "DATABASE_URL not set",
      };
    }
    const ping = await pingDatabase();
    if (!ping.ok) {
      return {
        configured: true,
        connected: false,
        error: ping.error,
      };
    }
    return {
      configured: true,
      connected: true,
      fileCount: ping.fileCount,
    };
  });

export type ServiceStatus = { configured: boolean; connected: boolean; error?: string };
export type StorageStatus = {
  blob: ServiceStatus | null;
  supabase: ServiceStatus | null;
  coordinator: ServiceStatus | null;
  r2: ServiceStatus | null;
  reasons?: Partial<Record<"blob" | "supabase" | "coordinator" | "r2", string>>;
};

export const getStorageStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async (): Promise<StorageStatus> => {
    const [documents, r2] = await Promise.all([getDocumentProviderStatus(), checkR2ReleaseStorage()]);
    return { ...documents, r2 };
  });

async function getDocumentProviderStatus(): Promise<Omit<StorageStatus, "r2">> {
  if (coordinatorEnabled()) {
    const configured = documentsConfigured();
    if (!configured) return { blob: null, supabase: null,
      coordinator: { configured: false, connected: false },
      reasons: { blob: "Cannot check without a configured coordinator.", supabase: "Cannot check without a configured coordinator." } };
    try {
      const result = await coordinatorRequest<{ ok: boolean; providers?: {
        blob: ServiceStatus; supabase: ServiceStatus;
      } }>("/health?check=status");
      return { blob: result.providers?.blob ?? null, supabase: result.providers?.supabase ?? null,
        coordinator: { configured: true, connected: result.ok === true },
        reasons: {
          ...(result.providers?.blob?.error && { blob: `Coordinator Blob check failed: ${result.providers.blob.error}. Check the Worker's Blob token, store status, and limits.` }),
          ...(result.providers?.supabase?.error && { supabase: `Coordinator Supabase check failed: ${result.providers.supabase.error}.` }),
          ...(!result.providers?.blob && { blob: "Coordinator did not report Blob health. Deploy the updated coordinator to enable provider checks." }),
          ...(!result.providers?.supabase && { supabase: "Coordinator did not report Supabase health. Deploy the updated coordinator to enable provider checks." }),
        } };
    } catch {
      // Provider reachability is unknown when the coordinator cannot report it.
      return { blob: null, supabase: null, coordinator: { configured: true, connected: false },
        reasons: { blob: "Cannot check: coordinator health request failed.",
          supabase: "Cannot check: coordinator health request failed.",
          coordinator: "Health request failed or timed out. Check coordinator availability and server credentials." } };
    }
  }
  const [blob, supabase, coordinator] = await Promise.all([
    (async (): Promise<ServiceStatus> => {
      if (!process.env.BLOB_READ_WRITE_TOKEN) return { configured: false, connected: false };
      try {
        const { list } = await import("@vercel/blob");
        await list({ limit: 1, abortSignal: AbortSignal.timeout(8_000) });
        return { configured: true, connected: true };
      } catch { return { configured: true, connected: false }; }
    })(),
    (async (): Promise<ServiceStatus> => {
      if (!isDatabaseConfigured()) return { configured: false, connected: false };
      const result = await pingDatabase();
      return { configured: true, connected: result.ok };
    })(),
    (async (): Promise<ServiceStatus> => {
      if (!process.env.COORDINATOR_URL || !process.env.COORDINATOR_SECRET)
        return { configured: false, connected: false };
      try {
        const result = await coordinatorRequest<{ ok: boolean }>("/health");
        return { configured: true, connected: result.ok === true };
      } catch { return { configured: true, connected: false }; }
    })(),
  ]);
  return { blob, supabase, coordinator };
}

export const isBlobConfigured = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => documentsConfigured());

export const uploadBlobFile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data) => {
    if (!(data instanceof FormData)) {
      throw new Error("Expected FormData");
    }
    return data;
  })
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; blob: BlobFileMeta } | { ok: false; error: string }> => {
      if (!isDatabaseConfigured()) {
        return {
          ok: false,
          error:
            "Database is not configured. Set DATABASE_URL in your environment (Supabase → Database → URI).",
        };
      }

      try {
        const file = data.get("file") as File | null;
        const folder = (data.get("folder") as string) || "exports";
        const customName = data.get("filename") as string | null;

        if (!file) {
          return { ok: false, error: "No file provided" };
        }

        const safeName = customName || file.name || `file-${Date.now()}`;
        const pathname = `${folder}/${safeName.replace(/\/+/g, "-")}-${randomSuffix()}`;
        const content = Buffer.from(await file.arrayBuffer());
        const stored = await putStoredFile({
          pathname,
          content,
          contentType: file.type || undefined,
        });
        return { ok: true, blob: toFileMeta(stored) };
      } catch (e) {
        const message = e instanceof Error ? e.message : "Тавилт бүтэлгүйтлээ";
        return { ok: false, error: message };
      }
    },
  );

export const uploadJsonSnapshot = createServerFn({
  method: "POST",
  strict: { input: false },
})
  .middleware([authMiddleware])
  .validator((data: { name: string; payload: unknown }) => {
    if (!data || typeof data.name !== "string") {
      throw new Error("Invalid snapshot payload");
    }
    return data;
  })
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; blob: BlobFileMeta } | { ok: false; error: string }> => {
      if (!isDatabaseConfigured()) {
        return {
          ok: false,
          error: "Database is not configured. Set DATABASE_URL in your environment.",
        };
      }

      try {
        const json = JSON.stringify(data.payload, null, 2);
        const pathname = `snapshots/${data.name}-${randomSuffix()}.json`;
        const stored = await putStoredFile({
          pathname,
          content: Buffer.from(json, "utf8"),
          contentType: "application/json",
        });
        return { ok: true, blob: toFileMeta(stored) };
      } catch (e) {
        const message = e instanceof Error ? e.message : "Зураг авалтын борлуулалт бүтэлгүйтлээ";
        return { ok: false, error: message };
      }
    },
  );

export const listBlobFiles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: { prefix?: string } | undefined) => data ?? {})
  .handler(
    async ({
      data,
    }): Promise<
      { ok: true; files: BlobFileMeta[] } | { ok: false; error: string; files: [] }
    > => {
      if (!isDatabaseConfigured()) {
        return {
          ok: false,
          error: "Database is not configured.",
          files: [],
        };
      }

      try {
        const rows = await listStoredFiles(data.prefix || undefined);
        return { ok: true, files: rows.map(toFileMeta) };
      } catch (e) {
        const message = e instanceof Error ? e.message : "Жагсаалт бүтэлгүйтсэн";
        return { ok: false, error: message, files: [] };
      }
    },
  );

export const deleteBlobFile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { url: string }) => {
    if (!data || typeof data.url !== "string") {
      throw new Error("Invalid delete payload");
    }
    return data;
  })
  .handler(
    async ({ data }): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!isDatabaseConfigured()) {
        return { ok: false, error: "Database is not configured." };
      }
      try {
        const pathname = data.url.includes("pathname=")
          ? new URL(data.url, "http://local").searchParams.get("pathname") ||
            data.url
          : data.url;
        await deleteStoredFile(pathname);
        return { ok: true };
      } catch (e) {
        const message = e instanceof Error ? e.message : "Засах бүтэлгүйтэл";
        return { ok: false, error: message };
      }
    },
  );

export const loadJsonBlob = createServerFn({
  method: "GET",
  strict: { output: false },
})
  .middleware([authMiddleware])
  .validator((data: { pathname: string }) => {
    if (!data || typeof data.pathname !== "string") {
      throw new Error("Invalid pathname");
    }
    return data;
  })
  .handler(
    async ({
      data,
    }): Promise<
      | { ok: true; envelope: JsonEnvelope | null; source: "blob"; version?: Version | null }
      | { ok: false; error: string; configured: boolean }
    > => {
      if (!documentsConfigured()) {
        return { ok: false, error: "Database not configured", configured: false };
      }
      try {
        if (!DOCUMENT_PATHS.has(data.pathname)) throw new Error("Unregistered document path");
        if (data.pathname === SALARY_LOGS_PATH) {
          const { loadSalaryLogs } = await import("@/modules/spend/lib/salary-log-blob");
          return { ok: true, source: "blob", ...await loadSalaryLogs() };
        }
        if (data.pathname === AI_DATA_PATH && !webProtectionEnabled()) {
          return { ok: false, error: "Finance overview access requires APP_PASSWORD", configured: true };
        }
        const row = await loadDocumentState(data.pathname);
        if (data.pathname === AI_DATA_PATH && (!row || row.deleted)) {
          const { overviewEnvelope } = await import("./finance-reports/latest-overview");
          const { reportConfig } = await import("./finance-reports/config");
          const { reportRepository } = await import("./finance-reports/repository");
          const latest = isDatabaseConfigured() ? await reportRepository().latestManual(reportConfig().recipient) : null;
          return { ok: true, envelope: overviewEnvelope(latest), source: "blob", version: row?.version };
        }
        if (!row) {
          return { ok: true, envelope: null, source: "blob" };
        }
        const envelope = row.deleted ? null : parseEnvelope(row.payload);
        return { ok: true, envelope, source: "blob", version: row.version };
      } catch (e) {
        const message =
          e instanceof Error ? e.message : "JSON баримтыг ачаалах боломжгүй боллоо";
        return { ok: false, error: message, configured: true };
      }
    },
  );

export const saveJsonBlob = createServerFn({
  method: "POST",
  strict: { input: false, output: false },
})
  .middleware([authMiddleware])
  .validator((data: { pathname: string; value: unknown; context?: SaveContext }) => {
    if (!data || typeof data.pathname !== "string") {
      throw new Error("Invalid save payload");
    }
    return data;
  })
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; updatedAt: string; value: unknown; version?: Version } | { ok: false; error: string; conflict?: boolean }> => {
      if (!documentsConfigured()) {
        return { ok: false, error: "Database not configured" };
      }
      try {
        if (data.pathname === AI_DATA_PATH) throw new Error("Finance overviews are saved by the report service");
        if (data.pathname === SPEND_STEAM_WISHLIST_PATH) throw new Error("Use wishlist actions to update Steam games");
        if (data.pathname === LIFE_INBOX_DATA_PATH || data.pathname === QUICK_COMMAND_DATA_PATH) {
          throw new Error("Use Life Inbox and Quick Command actions to update these documents");
        }
        if (!DOCUMENT_PATHS.has(data.pathname)) throw new Error("Unregistered document path");
        // Older planner clients omit this collection on every unrelated edit.
        // An explicit [] from the tracker is a real undo of the first entry.
        if (data.pathname === "gaming/data.json" && data.value && typeof data.value === "object" && !("goldHeads" in data.value)) {
          const incoming = data.value;
          const preserve = (payload: unknown) => {
            const current = parseEnvelope(payload)?.data;
            return current && typeof current === "object" && "goldHeads" in current
              ? { ...incoming, goldHeads: current.goldHeads } : incoming;
          };
          if (!coordinatorEnabled()) {
            return await modifyDocument(data.pathname, row => {
              const updatedAt = new Date();
              const value = preserve(row?.payload);
              const payload = { updatedAt: updatedAt.toISOString(), data: value };
              return { save: { payload, updatedAt }, value: { ok: true as const, updatedAt: payload.updatedAt, value } };
            }, "ui");
          }
          // The original expected revision still guards the commit below.
          data.value = preserve((await loadDocument(data.pathname))?.payload);
        }
        if (coordinatorEnabled()) {
          if (!data.context) throw new Error("Reload this client before saving");
          if (data.pathname === SPEND_BLOB_PATH && data.value && typeof data.value === "object" && !("bankRefundLinks" in data.value)) {
            const { prepareLegacyBankRefundWrite } = await import("@/modules/spend/lib/legacy-bank-refunds.server");
            data.value = await prepareLegacyBankRefundWrite(data.value, data.context);
          }
          const accepted = await commitCoordinated({ pathname: data.pathname, ...data.context,
            payload: { updatedAt: data.context.updatedAt, data: data.value }, deleted: false, source: "ui" });
          return { ok: true, updatedAt: accepted.updatedAt, value: parseEnvelope(accepted.payload)?.data,
            version: { generation: accepted.generation, revision: accepted.revision } };
        }
        if (data.pathname === SALARY_LOGS_PATH) {
          const { saveLegacySalaryLogs } = await import("@/modules/spend/lib/salary-log-blob");
          return { ok: true, ...await saveLegacySalaryLogs(data.value, data.context) };
        }
        const updatedAt = new Date();
        let valueToSave = data.value;
        if (data.pathname === SPEND_LOGS_PATH) {
          const previous = await loadDocument(data.pathname);
          const prevData = previous
            ? parseEnvelope(previous.payload)?.data
            : undefined;
          const { normalizeActionLogDoc, unionActionLogDocs } = await import(
            "@/modules/spend/lib/action-log"
          );
          valueToSave = unionActionLogDocs(
            normalizeActionLogDoc(prevData),
            normalizeActionLogDoc(data.value),
          );
        }
        let previousSpend: unknown;
        if (data.pathname === SPEND_BLOB_PATH) {
          const previous = await loadDocument(data.pathname);
          previousSpend = previous
            ? parseEnvelope(previous.payload)?.data
            : undefined;
          if (valueToSave && typeof valueToSave === "object" && !("bankRefundLinks" in valueToSave)) {
            const { preserveLegacyBankRefunds } = await import("@/modules/spend/lib/legacy-bank-refunds.server");
            valueToSave = preserveLegacyBankRefunds(valueToSave, previousSpend);
          }
        }
        const envelope: JsonEnvelope = {
          updatedAt: updatedAt.toISOString(),
          data: valueToSave,
        };
        await saveDocument(data.pathname, envelope, updatedAt);
        if (data.pathname === SPEND_BLOB_PATH) {
          if (previousSpend !== undefined) {
            try {
              const { normalizeAppData } = await import(
                "@/modules/spend/lib/appData"
              );
              const { diffActionLogs } = await import(
                "@/modules/spend/lib/action-log"
              );
              const { appendActionLogs } = await import(
                "@/modules/spend/lib/action-log-blob"
              );
              await appendActionLogs(
                diffActionLogs(
                  normalizeAppData(previousSpend),
                  normalizeAppData(valueToSave),
                  { source: "ui", at: envelope.updatedAt },
                ),
              );
            } catch (error) {
              console.error("Action log after spend save failed", error);
            }
          }
        }
        return { ok: true, updatedAt: envelope.updatedAt, value: valueToSave };
      } catch (e) {
        if (e instanceof RevisionConflict) return { ok: false, conflict: true, error: e.message };
        const message =
          e instanceof Error ? e.message : "JSON баримтыг хадгалахдаа алдаа гарсан";
        return { ok: false, error: message };
      }
    },
  );

export const loadPlannerStateFromBlob = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(
    async (): Promise<
      | { ok: true; envelope: PlannerCloudEnvelope | null; source: "blob"; version?: Version }
      | { ok: false; error: string; configured: boolean }
    > => {
      if (!documentsConfigured()) {
        return { ok: false, error: "Database not configured", configured: false };
      }
      try {
        const row = await loadDocumentState(STATE_PATH);
        if (!row) {
          return { ok: true, envelope: null, source: "blob" };
        }
        const parsed = row.payload as Partial<PlannerCloudEnvelope>;
        if (row.deleted || !parsed?.settings || !parsed?.updatedAt) {
          return { ok: true, envelope: null, source: "blob", version: row.version };
        }
        const settings: PlannerSettings = normalizePlannerSettings({
          ...createDefaultSettings(),
          ...parsed.settings,
          foreseeScenarios: parsed.settings.foreseeScenarios ?? [],
          depositHistory: parsed.settings.depositHistory ?? [],
        });
        return {
          ok: true,
          envelope: { updatedAt: parsed.updatedAt, settings },
          source: "blob", version: row.version,
        };
      } catch (e) {
        const message =
          e instanceof Error ? e.message : "Зохицуулагчийн байдлыг ачаалалгүй байна";
        return { ok: false, error: message, configured: true };
      }
    },
  );

export const savePlannerStateToBlob = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: PlannerSettings | { settings: PlannerSettings; context: SaveContext }) => data)
  .handler(
    async ({
      data,
    }): Promise<{ ok: true; updatedAt: string; version?: Version } | { ok: false; error: string; conflict?: boolean }> => {
      if (!documentsConfigured()) {
        return { ok: false, error: "Database not configured" };
      }
      try {
        const wrapped = "context" in data;
        const settings = wrapped ? data.settings : data;
        const context = wrapped ? data.context : undefined;
        if (coordinatorEnabled()) {
          if (!context) throw new Error("Reload this client before saving");
          const accepted = await commitCoordinated({ pathname: STATE_PATH, ...context,
            payload: { updatedAt: context.updatedAt, settings }, deleted: false, source: "ui" });
          return { ok: true, updatedAt: accepted.updatedAt,
            version: { generation: accepted.generation, revision: accepted.revision } };
        }
        const updatedAt = new Date();
        const envelope: PlannerCloudEnvelope = {
          updatedAt: updatedAt.toISOString(),
          settings,
        };
        await saveDocument(STATE_PATH, envelope, updatedAt);
        return { ok: true, updatedAt: envelope.updatedAt };
      } catch (e) {
        if (e instanceof RevisionConflict) return { ok: false, conflict: true, error: e.message };
        const message =
          e instanceof Error ? e.message : "Зохицуулагчийн байдлыг хадгалахдаа алдаа гарсан";
        return { ok: false, error: message };
      }
    },
  );

export const fetchBlobContent = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: { urlOrPathname: string }) => {
    if (!data || typeof data.urlOrPathname !== "string") {
      throw new Error("Invalid fetch payload");
    }
    return data;
  })
  .handler(
    async ({
      data,
    }): Promise<
      | { ok: true; base64: string; contentType: string; filename: string }
      | { ok: false; error: string }
    > => {
      if (!isDatabaseConfigured()) {
        return { ok: false, error: "Database not configured" };
      }
      try {
        const pathname = data.urlOrPathname.includes("pathname=")
          ? new URL(data.urlOrPathname, "http://local").searchParams.get(
              "pathname",
            ) || data.urlOrPathname
          : data.urlOrPathname;
        const file = await getStoredFile(pathname);
        if (!file) {
          return { ok: false, error: "File not found" };
        }
        const base64 = file.content.toString("base64");
        const filename = file.pathname.split("/").pop() || "download";
        return { ok: true, base64, contentType: file.contentType, filename };
      } catch (e) {
        const message = e instanceof Error ? e.message : "Татаж аваагүй";
        return { ok: false, error: message };
      }
    },
  );
