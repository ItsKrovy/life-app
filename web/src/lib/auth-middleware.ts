import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { authPilotEnabled, authorizeWeb } from "@/lib/auth-v2.server";
import { readSessionToken, readV2SessionTokens } from "@/lib/session.server";

export const authMiddleware = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const { access } = readV2SessionTokens();
    if (authPilotEnabled() && access !== undefined) {
      const request = getRequest();
      if (request.method !== "GET" && request.headers.get("origin") !== new URL(request.url).origin) {
        throw new Error("Unauthorized");
      }
    }
    if (await authorizeWeb(readSessionToken(), access) !== "allowed") {
      throw new Error("Unauthorized");
    }
    return next();
  }
);
