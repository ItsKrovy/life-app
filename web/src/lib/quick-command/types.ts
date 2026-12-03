export type QuickCommandSource = "android-notification" | "android-inbox" | "web-inbox";

export type QuickCommandDefinition = {
  code: string;
  name: string;
  aliases: string[];
  description: string;
  usage: string;
  examples: string[];
  available: boolean;
  security: "authenticated" | "device-auth";
  changesData: boolean;
  generatesMessage: boolean;
};

export type QuickCommandReply = {
  version: 1;
  ok: boolean;
  code?: string;
  message: string;
  operationId?: string;
  executedAt?: string;
  data?: Record<string, unknown>;
};

export type QuickCommandOutcome = { reply: QuickCommandReply; status: number };

export type QuickCommandHistory = {
  operationId: string;
  /** Server history preserves the command type. The device holds submitted text. */
  command: string;
  code?: string;
  submittedAt: string;
  executedAt?: string;
  source: QuickCommandSource;
  status: "pending" | "completed" | "rejected";
  message?: string;
};

export type QuickCommandCatalog = {
  version: 1;
  available: boolean;
  commands: QuickCommandDefinition[];
  history: QuickCommandHistory[];
};

export type CommandContext = {
  operationId: string;
  fingerprint: string;
  source: QuickCommandSource;
  date: string;
  today: string;
  pauseOperationId?: string;
};
