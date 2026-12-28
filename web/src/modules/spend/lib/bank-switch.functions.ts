import { webProtectionEnabled } from "@/lib/auth-v2.server";
import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth-middleware";
import type { BankSwitchCommand } from "./bank-switch";
import { bankSwitchReply } from "./bank-switch.server";

export const submitBankSwitch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((command: BankSwitchCommand) => command)
  .handler(({ data }) => {
    if (!webProtectionEnabled()) throw new Error("Unauthorized");
    return bankSwitchReply(data);
  });
