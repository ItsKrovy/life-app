import { isAuthEnabled, verifySessionToken } from "@/lib/auth";
import { secretsMatch } from "@/lib/secrets";
import { LearningError } from "./service";

export async function authorizeWeb(request: Request, session: string | undefined) {
  if (!isAuthEnabled()) throw new LearningError("auth_configuration", "Korean learning requires a configured APP_PASSWORD.", 503);
  if (!await verifySessionToken(session)) throw new LearningError("unauthorized", "Sign in to access Korean learning.", 401);
  const origin=request.headers.get("origin");
  if (!origin || origin!==new URL(request.url).origin || request.headers.get("sec-fetch-site")==="cross-site") throw new LearningError("cross_site", "Cross-site learning requests are blocked.", 403);
}
export function authorizeMobile(request: Request) {
  const secret=process.env.MOBILE_SECRET?.trim();
  if (!secret) throw new LearningError("auth_configuration", "Korean learning requires a configured MOBILE_SECRET.",503);
  if (!secretsMatch(request.headers.get("x-mobile-secret"),secret)) throw new LearningError("unauthorized","Unauthorized.",401);
  if (request.headers.has("origin")) throw new LearningError("cross_site","Use the authenticated web interface.",403);
}
