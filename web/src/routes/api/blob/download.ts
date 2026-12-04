import { createFileRoute } from "@tanstack/react-router";
import { authorizeWebRequest } from "@/lib/auth-v2.server";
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

        const authorized = await authorizeWebRequest(request);
        if (authorized !== "allowed") {
          return Response.json({ error: authorized === "denied" ? "Unauthorized" : "Authentication unavailable" },
            { status: authorized === "denied" ? 401 : 503 });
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
          const message = e instanceof Error ? e.message : "Татаж аваагүй";
          return Response.json({ error: message }, { status: 500 });
        }
      },
    },
  },
});
