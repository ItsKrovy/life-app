import { Toaster as Sonner } from "sonner";

export function Toaster() {
  return (
    <Sonner
      className="life-toaster"
      position="bottom-right"
      dir="ltr"
      closeButton
      containerAriaLabel="Үйлдлийн мэдэгдэл"
      toastOptions={{ closeButtonAriaLabel: "Мэдэгдэл хаах" }}
    />
  );
}
