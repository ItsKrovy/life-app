import { createServerFn } from "@tanstack/react-start";
import type { KoreanResult, Operation } from "./types";

/** Called from client effects only: private activity data never enters SSR hydration. */
export const koreanOperation = createServerFn({ method: "POST" })
  .validator((value: Operation) => value)
  .handler(async ({data}): Promise<KoreanResult> => {
    const [{getRequest,setResponseHeader},{readSessionToken},{authorizeWeb},{learningService},{LearningError}] = await Promise.all([
      import("@tanstack/react-start/server"), import("@/lib/session.server"), import("../server/auth"), import("../server/runtime"), import("../server/service"),
    ]);
    setResponseHeader("Cache-Control","private, no-store");
    try { await authorizeWeb(getRequest(),readSessionToken()); return await learningService().execute(data); }
    catch(e) { return e instanceof LearningError ? {ok:false,error:e.message,code:e.code,status:e.status} : {ok:false,error:"Learning backend unavailable. Check configuration and retry.",code:"unavailable",status:503}; }
  });
