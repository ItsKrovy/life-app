import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ExpenseForm } from "./ExpenseForm";

interface AddExpenseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AddExpenseDialog({
  open,
  onOpenChange,
}: AddExpenseDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="spend-module expense-dialog">
        <DialogHeader>
          <DialogTitle>Зарлага нэмэх</DialogTitle>
          <DialogDescription>
            Тэмдэглэлийн ширээгээс гарахгүйгээр зарцуулсан зардлыг бүртгэнэ.
          </DialogDescription>
        </DialogHeader>
        <ExpenseForm compact onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
