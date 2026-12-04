import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { authPilotEnabled, authorizeWeb, sameV2WebOrigin } from "@/lib/auth-v2.server";
import { readSessionToken, readV2SessionTokens } from "@/lib/session.server";

export const authMiddleware = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const { access, refresh } = readV2SessionTokens();
    if (authPilotEnabled() && access !== undefined) {
      const request = getRequest();
      if (request.method !== "GET" && !sameV2WebOrigin(request)) {
        throw new Error("Unauthorized");
      }
    }
    if (await authorizeWeb(readSessionToken(), access, { v2Refresh: refresh }) !== "allowed") {
      throw new Error("Unauthorized");
    }
    return next();
  }
);
