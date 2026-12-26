"use client";

import { useState, type MouseEvent } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function normalizeAccountNumber(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

export async function copyAccountNumber(value: string): Promise<boolean> {
  const text = normalizeAccountNumber(value);
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

type CopyAccountNumberProps = {
  accountNumber: string;
  emptyHint?: string;
  compact?: boolean;
  /** Copy button only — parent already shows the number. */
  hideValue?: boolean;
  /** Show only the copy icon, using this label for assistive technology. */
  iconOnlyLabel?: string;
  className?: string;
  /** Stop parent click handlers (home hub card is a link). */
  stopLinkNavigation?: boolean;
};

export function CopyAccountNumber({
  accountNumber,
  emptyHint,
  compact,
  hideValue,
  iconOnlyLabel,
  className,
  stopLinkNavigation,
}: CopyAccountNumberProps) {
  const [failedCopy, setFailedCopy] = useState<string | null>(null);
  const value = normalizeAccountNumber(accountNumber);

  function stopNav(e: MouseEvent) {
    if (!stopLinkNavigation) return;
    e.preventDefault();
    e.stopPropagation();
  }

  async function onCopy(e: MouseEvent) {
    stopNav(e);
    setFailedCopy(null);
    const ok = await copyAccountNumber(value);
    if (ok) {
      toast.success("Хадгаламж товчоонд хуулбарласан дансны дугаар", { id: "copy-savings-account" });
    } else if (iconOnlyLabel) {
      toast.error("Дансны дугаарыг хуулж чадсангүй. Дахин оролдоно уу.", { id: "copy-savings-account" });
    } else {
      setFailedCopy(value);
    }
  }

  if (!value) {
    if (!emptyHint) return null;
    return <p className={cn("text-xs text-muted-foreground", className)}>{emptyHint}</p>;
  }

  const button = (
    <Button
      type="button"
      size={iconOnlyLabel ? "icon-sm" : "sm"}
      variant={iconOnlyLabel ? "ghost" : "secondary"}
      aria-label={iconOnlyLabel}
      title={iconOnlyLabel}
      onClick={onCopy}
      onMouseDown={stopNav}
    >
      <Copy className="h-3.5 w-3.5" />
      {!iconOnlyLabel && "Хуулах"}
    </Button>
  );
  if (iconOnlyLabel) return button;

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-3",
        compact
          ? ""
          : "rounded-xl border border-border/80 bg-muted/50 px-3 py-2.5",
        className,
      )}
    >
      {!hideValue && (
        <div className="min-w-0 flex-1">
          {!compact && (
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
              Санах дугаар
            </p>
          )}
          <p className="truncate font-mono text-sm font-medium tabular-nums tracking-wide text-foreground select-text">
            {value}
          </p>
        </div>
      )}
      {button}
      {failedCopy === value && (
        <p role="alert" className="basis-full text-xs text-destructive">
          Клипборд руу нэвтрэх боломжгүй болсон. Гаргаар хуулбарлахын тулд дансны дугаарыг сонгоно уу.
        </p>
      )}
    </div>
  );
}
