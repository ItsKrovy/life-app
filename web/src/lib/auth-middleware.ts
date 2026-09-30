import { createMiddleware } from "@tanstack/react-start";
import { verifySessionToken } from "@/lib/auth";
import { readSessionToken } from "@/lib/session.server";

export const authMiddleware = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const token = readSessionToken();
    if (!(await verifySessionToken(token))) {
      throw new Error("Unauthorized");
    }
    return next();
  }
);
