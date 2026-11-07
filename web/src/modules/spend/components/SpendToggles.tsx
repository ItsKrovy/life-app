import clsx from "clsx";
import { useId } from "react";
import { Switch } from "@/components/ui/switch";
import { isTrackingEnabled } from "../types";
import { useSettings, useUpdateSettings } from "../hooks/useFinance";

export function SpendToggles({ compact = false }: { compact?: boolean }) {
  const id = useId();
  const { data: settings } = useSettings();
  const update = useUpdateSettings();
  const tracking = isTrackingEnabled(settings);
  const pending = update.isPending;

  return (
    <div className={clsx("spend-toggles", compact && "compact")}>
      <label htmlFor={id} className="tracking-switch-label">
        <span>Track expenses</span>
        <Switch
          id={id}
          aria-label="Track expenses"
          checked={tracking}
          disabled={pending}
          onCheckedChange={(checked) =>
            void update.mutateAsync({
              trackingEnabled: checked,
            })
          }
        />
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
