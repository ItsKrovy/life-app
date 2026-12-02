export * from "../../web/src/lib/storage-protocol";
import type { Version } from "../../web/src/lib/storage-protocol";

export type D1ReplicaStatus =
  | { state: "uninitialized" }
  | ({ state: "verified"; hash: string; deleted: boolean } & Version)
  | ({ state: "pending"; error: string } & Version);
