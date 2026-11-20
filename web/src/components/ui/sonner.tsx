import { Toaster as Sonner } from "sonner";

export function Toaster() {
  return (
    <Sonner
      className="life-toaster"
      position="bottom-right"
      dir="ltr"
      closeButton
      containerAriaLabel="Action feedback"
      toastOptions={{ closeButtonAriaLabel: "Dismiss notification" }}
    />
  );
}
