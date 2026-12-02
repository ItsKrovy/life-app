import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import { ProtocolError } from "@/lib/storage-protocol";
import { changePauseSavings, parsePauseSavingsAction, readPauseSavings } from "./pause-savings.server";
import { pauseSavingsReply, type PauseSavingsAction } from "./pause-savings";

export const getPauseSavings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => readPauseSavings());

export const savePauseSavings = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: PauseSavingsAction) => data)
  .handler(async ({ data }) => {
    try {
      const action = parsePauseSavingsAction(data);
      await changePauseSavings(action);
      return { ok: true as const };
    } catch (error) {
      return { ok: false as const, error: error instanceof ProtocolError && error.status < 500 ? error.message : pauseSavingsReply.retry };
    }
  });
