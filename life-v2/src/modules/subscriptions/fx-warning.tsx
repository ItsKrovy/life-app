import { warningText, type FxStatus } from "@/lib/fx/types";
export function FxWarning({ status }: { status?: FxStatus }) {
  const text = warningText(status);
  return text ? (
    <p
      role="alert"
      className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-300"
    >
      {text}
    </p>
  ) : null;
}
