import { createFileRoute } from "@tanstack/react-router";
import {
  SESSION_COOKIE,
  isAuthEnabled,
  verifySessionToken,
} from "@/lib/auth";
import { getStoredFile, isDatabaseConfigured } from "@/lib/db/storage";

export const Route = createFileRoute("/api/blob/download")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!isDatabaseConfigured()) {
          return Response.json(
            { error: "Database not configured" },
            { status: 503 },
          );
        }

        if (isAuthEnabled()) {
          const header = request.headers.get("cookie") ?? "";
          let token: string | undefined;
          for (const part of header.split(/;\s*/)) {
            const eq = part.indexOf("=");
            if (eq === -1) continue;
            if (part.slice(0, eq) === SESSION_COOKIE) {
              token = part.slice(eq + 1);
              break;
            }
          }
          if (!(await verifySessionToken(token))) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }
        }

        const url = new URL(request.url);
        const urlOrPath =
          url.searchParams.get("pathname") || url.searchParams.get("url");
        if (!urlOrPath) {
          return Response.json(
            { error: "Missing url or pathname" },
            { status: 400 },
          );
        }

        try {
          const pathname = urlOrPath.includes("pathname=")
            ? new URL(urlOrPath, "http://local").searchParams.get("pathname") ||
              urlOrPath
            : urlOrPath;
          const file = await getStoredFile(pathname);
          if (!file) {
            return Response.json({ error: "Not found" }, { status: 404 });
          }

          const filename = file.pathname.split("/").pop() || "download";
          const disposition =
            url.searchParams.get("inline") === "1"
              ? `inline; filename="${filename}"`
              : `attachment; filename="${filename}"`;

          return new Response(new Uint8Array(file.content), {
            headers: {
              "Content-Type": file.contentType || "application/octet-stream",
              "Content-Disposition": disposition,
              "Cache-Control": "private, no-store",
            },
          });
        } catch (e) {
          const message = e instanceof Error ? e.message : "Download failed";
          return Response.json({ error: message }, { status: 500 });
        }
      },
    },
  },
});
