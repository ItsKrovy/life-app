import { createFileRoute } from "@tanstack/react-router";
import { authorizeDevice } from "@/lib/auth-v2.server";
import { loadDocumentState, saveDocument } from "@/lib/db/storage";
import { RevisionConflict } from "@/lib/coordinator-client";
import { normalizeGrades, validateGrade } from "@/modules/korean/lib/types";
const pathname = "korean/data.json";
export async function handleKorean(request: Request): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store" };
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
  if (request.headers.has("origin")) return reply({ok:false,error:"Unauthorized."},401);
  const authorized = await authorizeDevice(request);
  if (authorized === "unavailable") return reply({ok:false,error:"Authentication unavailable."},503);
  if (authorized === "denied") return reply({ok:false,error:"Unauthorized."},401);
  try {
    const text = await request.text();
    if (text.length > 12000) return reply({ok:false,error:"Request too large."},413);
    let input; try { input = JSON.parse(text); } catch { return reply({ok:false,error:"Invalid JSON."},400); }
    if (!input || !["read","save","delete"].includes(input.action)) return reply({ok:false,error:"Invalid action."},400);
    const row = await loadDocumentState(pathname);
    const payload = row?.payload as { data?: unknown } | null;
    let data = normalizeGrades(row?.deleted ? null : payload?.data);
    if (input.action !== "read") {
      if (input.updatedAt !== data.updatedAt) return reply({ok:false,error:"Grades changed on another device. Refresh before saving."},409);
      let grade;
      try { grade = validateGrade(input.grade); } catch (error) { return reply({ok:false,error:error instanceof Error ? error.message : "Invalid grade."},400); }
      const updatedAt = new Date().toISOString();
      data = normalizeGrades({...data, updatedAt, grades:[...data.grades.filter(g => g.week !== grade.week), ...(input.action === "save" ? [grade] : [])]});
      await saveDocument(pathname,{updatedAt,data},new Date(updatedAt),{operationId:crypto.randomUUID(),expected:row?.version ?? null,updatedAt});
    }
    return reply({ok:true,data});
  } catch (error) { return reply({ok:false,error:error instanceof RevisionConflict ? error.message : "Grade storage unavailable. Please retry."},error instanceof RevisionConflict ? 409 : 503); }
}
export const Route = createFileRoute("/api/korean/operation")({server:{handlers:{POST:({request}) => handleKorean(request)}}});
