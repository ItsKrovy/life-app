import clsx from "clsx";
import { isTrackingEnabled } from "../types";
import { useSettings, useUpdateSettings } from "../hooks/useFinance";

export function SpendToggles({ compact = false }: { compact?: boolean }) {
  const { data: settings } = useSettings();
  const update = useUpdateSettings();
  const tracking = isTrackingEnabled(settings);
  const pending = update.isPending;

  return (
    <div className={clsx("spend-toggles", compact && "compact")}>
      <label className="tracking-switch-label">
        <span>Track expenses</span>
        <button
          type="button"
          role="switch"
          aria-label="Track expenses"
          aria-checked={tracking}
          className={clsx("tracking-switch", tracking && "on")}
          disabled={pending}
          onClick={() =>
            void update.mutateAsync({
              ...(settings ?? { currency: "MNT" }),
              trackingEnabled: !tracking,
            })
          }
        >
          <span className="tracking-switch-knob" />
        </button>
      </label>
    </div>
  );
}

export function TrackingPausedBanner() {
  const { data: settings } = useSettings();
  if (isTrackingEnabled(settings)) return null;
  return (
    <div className="tracking-paused-banner" role="status">
      Tracking is off — new expenses (SMS and this form) are ignored. Turn it on
      to record again. Starting a new cycle turns it on automatically.
    </div>
  );
}
