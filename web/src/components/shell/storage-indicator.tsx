import { refreshDocuments, registerSyncCheck } from "@/lib/sync-registry";
import { useEffect, useState, useSyncExternalStore } from "react";
import { TriangleAlert } from "lucide-react";
import { getStorageStatus, type StorageStatus } from "@/lib/blob.functions";
import {
  getOnlineSnapshot, getServerOnlineSnapshot, subscribeOnline,
} from "@/lib/offline";
import { getConflicts, getServerConflicts, subscribeConflicts } from "@/lib/sync-conflict";
import { cn } from "@/lib/utils";

const services = [["blob", "Blob"], ["supabase", "Supabase"], ["coordinator", "Coordinator"]] as const;

export function StorageIndicator() {
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const online = useSyncExternalStore(subscribeOnline, getOnlineSnapshot, getServerOnlineSnapshot);
  const conflicts = useSyncExternalStore(subscribeConflicts, getConflicts, getServerConflicts);

  useEffect(() => {
    if (!online) return;
    let cancelled = false;
    let pending = false;
    const check = async () => {
      if (pending) return;
      pending = true;
      try {
        const next = await getStorageStatus();
        if (!cancelled) setStatus(next);
      } catch {
        if (!cancelled) setStatus({ blob: null, supabase: null, coordinator: null,
          reasons: { blob: "Status request failed. Check your connection and sign-in session.",
            supabase: "Status request failed. Check your connection and sign-in session.",
            coordinator: "Status request failed. Check your connection and sign-in session." } });
      } finally { pending = false; }
    };
    const stopCheck = registerSyncCheck(check, 60 * 60_000);
    return () => {
      cancelled = true;
      stopCheck();
    };
  }, [online]);

  const reasonFor = (key: typeof services[number][0]) => {
    if (!online) return "Төхөөрөмж сүлжээгүй тул үйлчилгээнд холбогдох боломжтой эсэхийг шалгаж чадсангүй.";
    if (!status) return "Хадгалах сантай холболтыг шалгаж байна…";
    if (status.reasons?.[key]) return status.reasons[key];
    const service = status[key];
    if (!service) return "Үйлчилгээний төлөвийн хариу ирсэнгүй.";
    if (!service.configured) return "Үйлчилгээний хаяг эсвэл нэвтрэх мэдээллийг тохируулаагүй байна.";
    return service.connected ? "Үйлчилгээ хэвийн байна. Синк хийх үед цагт нэг хүртэл удаа шалгадаг. Одоо шалгах бол дарна уу."
      : "Үйлчилгээний төлөвийг шалгаж чадсангүй. Үйлчилгээ тасарсан эсвэл нэвтрэх мэдээлэл буруу байж магадгүй.";
  };

  return (
    <button
      type="button"
      title="Сантай холболтын төлөв. Санг шалгаж, хүлээгдэж буй синкийг дахин оролдох бол дарна уу."
      onClick={() => {
        if (!online) return;
        void refreshDocuments(undefined, { forceChecks: true });
      }}
      className="flex flex-col gap-0.5 rounded-lg border border-current/15 px-2 py-1 text-[10px] sm:flex-row sm:items-center sm:gap-3 sm:px-2.5 sm:text-[11px]"
    >
      {services.map(([key, name]) => {
        const service = status?.[key];
        const label = !online ? "Сүлжээгүй" : !status ? "Шалгаж байна…" : !service ? "Тодорхойгүй"
          : !service.configured ? "Тохируулаагүй" : service.connected ? "Холбогдсон" : "Сүлжээгүй";
        return (
          <span key={key} title={reasonFor(key)} className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span aria-hidden="true" className={cn("h-1.5 w-1.5 shrink-0 rounded-full",
              online && service?.connected ? "bg-emerald-500" : !online || (service?.configured && !service.connected) ? "bg-red-400"
                : "bg-input")} />
            <span>{name}: <span className="text-muted-foreground">{label}</span></span>
          </span>
        );
      })}
      {conflicts.length > 0 && (
        <span className="inline-flex items-center gap-1 text-amber-500"
          title={`${conflicts.map((item) => item.title).join(", ")}: энэ төхөөрөмж болон үүл ялгаатай`}>
          <TriangleAlert className="h-3.5 w-3.5" /> Хувилбар сонгох
        </span>
      )}
    </button>
  );
}
