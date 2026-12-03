import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { authMiddleware } from "@/lib/auth-middleware";
import { readLifeInbox } from "./inbox.server";
import { applyLifeInboxMutation, inboxError } from "./mutations.server";
import type { LifeInboxMutation, LifeInboxQuery } from "./types";
import { parseInboxMutation } from "./validation.server";

export const getLifeInbox = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: LifeInboxQuery) => input)
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    try { return await readLifeInbox(data); }
    catch (error) { throw new Error(inboxError(error).reply.message); }
  });

export const updateLifeInbox = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: LifeInboxMutation) => input)
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    try { return (await applyLifeInboxMutation(parseInboxMutation(data), "web-inbox")).reply; }
    catch (error) { return inboxError(error).reply; }
  });
