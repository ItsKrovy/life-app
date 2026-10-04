import { createFileRoute } from "@tanstack/react-router";
import { authorizeMobile } from "@/modules/korean/server/auth";
import { learningService } from "@/modules/korean/server/runtime";
import { LearningError } from "@/modules/korean/server/service";
import type { KoreanResult } from "@/modules/korean/lib/types";

export async function handleKorean(request: Request,execute:(value:unknown)=>Promise<KoreanResult>=(value)=>learningService().execute(value)): Promise<Response> {
  const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
  try {
    authorizeMobile(request);
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new LearningError("invalid_input","Send JSON.",415);
    const reader=request.body?.getReader(); if (!reader) throw new LearningError("invalid_input","Missing request.",400);
    const chunks: Uint8Array[]=[]; let size=0;
    while (true) { const {done,value}=await reader.read(); if (done) break; size+=value.length; if(size>24000) { await reader.cancel(); throw new LearningError("invalid_input","Request too large.",413); } chunks.push(value); }
    const bytes=new Uint8Array(size); let offset=0; for(const c of chunks) { bytes.set(c,offset); offset+=c.length; }
    let value: unknown; try { value=JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new LearningError("invalid_input","Invalid JSON.",400); }
    const result=await execute(value);
    return Response.json(result,{status:result.ok?200:result.status,headers});
  } catch(e) {
    const error=e instanceof LearningError ? e : new LearningError("unavailable","Learning backend unavailable. Check configuration and retry.",503);
    return Response.json({ok:false,error:error.message,code:error.code,status:error.status},{status:error.status,headers});
  }
}
export const Route=createFileRoute("/api/korean/operation")({server:{handlers:{POST:({request})=>handleKorean(request)}}});
