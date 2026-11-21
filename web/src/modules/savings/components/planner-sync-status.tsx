import type { StorageSyncStatus } from "@/lib/module-store";

export function PlannerSyncStatus({ status }: { status: StorageSyncStatus }) {
  return (
    <p role="status" className="pb-6 text-center text-xs text-muted-foreground">
      {status === "conflict"
        ? "Waiting for you to choose this device or the cloud"
        : status === "syncing"
          ? "Saving changes to cloud…"
          : status === "synced"
            ? "Saved to your cloud account"
            : status === "cached"
              ? "Saved on this device · checking cloud for updates"
              : "Saved on this device · waiting for cloud connection"}
    </p>
  );
}
