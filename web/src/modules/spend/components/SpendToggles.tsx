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
        <span>Зардал хянах</span>
        <Switch
          id={id}
          aria-label="Зардал хянах"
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
      Зардлын хяналтыг зогсоосон. Шинэ зардлыг бүртгэхэд Зардлыг хянахыг
      идэвхжүүлнэ.
    </div>
  );
}
