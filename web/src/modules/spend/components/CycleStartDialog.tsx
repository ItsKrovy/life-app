import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cycleStartPreview, willArchiveOnNewBalance } from "../lib/archive";
import { formatMoney } from "../lib/format";
import { activeLoans } from "../lib/loans";
import { hardLimitFromBalance } from "../lib/revenue";
import type { AppData } from "../types";

export type CycleStartCommit = { saveThisMonth: boolean };

interface CycleStartDialogProps {
  open: boolean;
  amount: number;
  endDate: string;
  currency: string;
  data: AppData;
  pending?: boolean;
  onCancel: () => void;
  onConfirm: (answers: CycleStartCommit) => void;
}

export function CycleStartDialog({ open, amount, endDate, currency, data, pending, onCancel, onConfirm }: CycleStartDialogProps) {
  const preview = cycleStartPreview(amount, { sentSavings: false });
  const dailyLimit = hardLimitFromBalance(preview.finalBalance, endDate, new Date(), data.revenue.payday);
  const archive = willArchiveOnNewBalance(data);
  const loans = activeLoans(data.loans).length;
  return <Dialog open={open} onOpenChange={value => { if (!value && !pending) onCancel(); }}>
    <DialogContent showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>Шинэ мөчлөг эхлүүлэх</DialogTitle>
        <DialogDescription>Эхлэх үлдэгдэл {formatMoney(preview.finalBalance, currency)} · Дуусах огноо {endDate}</DialogDescription>
      </DialogHeader>
      {dailyLimit > 0 && <p>Өдрийн хязгаар {formatMoney(dailyLimit, currency)}</p>}
      {archive && <p className="text-muted-foreground">Одоогийн мөчлөгийн гүйлгээнүүд түүхэнд хадгалагдана.</p>}
      {loans > 0 && <p className="text-muted-foreground">{loans} идэвхтэй зээл төлөлтийн түүхтэйгээ шинэ мөчлөгт шилжинэ.</p>}
      <DialogFooter>
        <Button variant="outline" disabled={pending} onClick={onCancel}>Цуцлах</Button>
        <Button disabled={pending} onClick={() => onConfirm({ saveThisMonth: false })}>{pending ? "Хадгалж байна…" : "Эхлүүлэх"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
