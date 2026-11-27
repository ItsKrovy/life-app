import type { StorageSyncStatus } from "@/lib/module-store";

export function PlannerSyncStatus({ status }: { status: StorageSyncStatus }) {
  return (
    <p role="status" className="pb-6 text-center text-xs text-muted-foreground">
      {status === "conflict"
        ? "Та энэ төхөөрөмж эсвэл үүл сонгохыг хүлээж байна"
        : status === "syncing"
          ? "Үүлд өөрчлөлтийг хадгалах…"
          : status === "synced"
            ? "Таны үүлдрийн дансанд хадгалагдсан"
            : status === "cached"
              ? "Энэ төхөөрөмж дээр хадгалагдсан · шинэчлэл байгаа эсэхийг шалгах"
              : "Энэ төхөөрөмж дээр хадгалагдсан · үүлэн холболт хүлээж байна"}
    </p>
  );
}
