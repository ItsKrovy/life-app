import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";
import type { StorageInfo } from "@/lib/module-store";

export type LoadingLayout = "dashboard" | "list" | "editor" | "posters";

export function DataLoading({ label = "Өгөгдөл ачаалж байна…", compact = false, layout = "dashboard" }: { label?: string; compact?: boolean; layout?: LoadingLayout }) {
  return (
    <div className={`data-loading ${compact ? "data-loading-compact" : ""}`} role="status" aria-live="polite" aria-busy="true">
      <p className="data-loading-label"><span className="data-loading-spinner" aria-hidden="true" />{label}</p>
      <div className={`data-loading-blocks skeleton-${layout}`} aria-hidden="true">
        {Array.from({ length: compact ? 3 : layout === "posters" ? 6 : layout === "list" ? 5 : 3 }, (_, index) => <div key={index} />)}
      </div>
    </div>
  );
}

export type DataSource = {
  subscribeStorage: (listener: () => void) => () => void;
  getStorage: () => StorageInfo;
  getServerStorage: () => StorageInfo;
  refresh: () => Promise<void>;
};

/** Gate only the initial read; retain usable content during background sync. */
export function DataBoundary({ source, label, compact, layout, children }: {
  source: DataSource;
  label: string;
  compact?: boolean;
  layout?: LoadingLayout;
  children: ReactNode;
}) {
  const storage = useSyncExternalStore(source.subscribeStorage, source.getStorage, source.getServerStorage);
  if (storage.status === "boot" || (storage.status === "loading" && (!storage.source || storage.source === "default"))) {
    return <DataLoading label={label} compact={compact} layout={layout} />;
  }
  if ((storage.status === "error" || storage.status === "local-only") && (!storage.source || storage.source === "default")) {
    return <div className="data-loading" role="status">
      <p>Өгөгдлийг ачаалж чадсангүй. Холболтоо шалгаад дахин оролдоно уу.</p>
      <button className="v2-primary-button mt-3" onClick={() => void source.refresh()}>Дахин оролдох</button>
    </div>;
  }
  return children;
}
