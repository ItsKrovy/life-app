"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Eye, Plus, Trash2, CheckCircle2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMNT } from "@/lib/format";
import type { PlannerState } from "@/modules/savings/hooks/use-planner-state";

type Props = {
  state: PlannerState;
};

export function ForeseePanel({ state }: Props) {
  const [name, setName] = useState("Extra boost");
  const [type, setType] = useState<"one-time" | "monthly">("one-time");
  const [amount, setAmount] = useState("500000");
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const { settings, addScenario, removeScenario, applyScenarioToReal, foreseeComparison } =
    state;

  const handleAdd = () => {
    const n = Number(amount.replace(/,/g, ""));
    if (!n || n <= 0) return;
    addScenario({
      name: name || (type === "one-time" ? "One-time deposit" : "Monthly deposit"),
      type,
      amount: n,
      startDate: new Date().toISOString().slice(0, 10),
    });
    setAmount("");
  };

  const applyTarget = settings.foreseeScenarios.find((s) => s.id === confirmId);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground text-base font-semibold">
          <Eye className="h-4 w-4 text-sky-400" />
          Урьдчилан таамаглах симулятор
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Бодит үлдэгдлээ өөрчлөхгүйгээр хадгаламжтай тоглоорой. Зүгээр л бэлэн бол хэрэглээрэй.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>Сценарийн нэр</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Нэр" />
          </div>
          <div className="space-y-1.5">
            <Label>Дүн (₮)</Label>
            <Input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
              placeholder="500000"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={type === "one-time" ? "default" : "secondary"}
            onClick={() => setType("one-time")}
          >
            Нэг удаа
          </Button>
          <Button
            type="button"
            size="sm"
            variant={type === "monthly" ? "default" : "secondary"}
            onClick={() => setType("monthly")}
          >
            Сар бүр давтагдах
          </Button>
          <Button type="button" size="sm" variant="secondary" className="ml-auto" onClick={handleAdd}>
            <Plus className="h-4 w-4" />
            Сценарийг нэмэх
          </Button>
        </div>

        <AnimatePresence mode="popLayout">
          {foreseeComparison.results.length === 0 && (
            <p className="text-sm text-muted-foreground py-4 text-center border border-dashed border-border rounded-xl">
              Сценарий байхгүй байна. 50 / 55 / 60 насны нөлөөг харахын тулд хадгаламж нэмнэ үү.
            </p>
          )}

          {foreseeComparison.results.map(({ scenario, extraAt50, extraAt55, extraAt60, extraInterest }) => {
            const meta = settings.foreseeScenarios.find((s) => s.id === scenario.id);
            return (
              <motion.div
                key={scenario.id}
                layout
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.98 }}
                className="rounded-xl border border-border bg-background/50 p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium text-foreground flex items-center gap-2">
                      {scenario.name}
                      {meta?.applied && (
                        <span className="text-[10px] uppercase tracking-wide text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">
                          Хэрэглэгдсэн
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {scenario.type === "one-time" ? "Нэг удаа" : "Сар бүр"} ·{" "}
                      {formatMNT(scenario.amount)}
                    </p>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-muted-foreground hover:text-red-400"
                    onClick={() => removeScenario(scenario.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>

                <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <Impact label="+ 50 дээр" value={extraAt50} />
                  <Impact label="+ 55 насандаа" value={extraAt55} />
                  <Impact label="+ 60 дээр" value={extraAt60} />
                  <Impact label="Нэмэлт хүү" value={extraInterest} />
                </div>

                <Button
                  className="mt-3 w-full"
                  variant="secondary"
                  size="sm"
                  disabled={meta?.applied}
                  onClick={() => setConfirmId(scenario.id)}
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Бодит дансанд хандана уу
                </Button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </CardContent>

      <Dialog open={!!confirmId} onOpenChange={(o) => !o && setConfirmId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Бодит тэнцвэрт хадгаламж оруулах уу?</DialogTitle>
            <DialogDescription>
              {applyTarget?.type === "one-time" ? (
                <>
                  Энэ нь нэмэх болно{" "}
                  <strong className="text-emerald-400">
                    {formatMNT(applyTarget?.amount ?? 0)}
                  </strong>{" "}
                  одоогийн тэнцвэрт хангаж, хадгаламжийн түүхэнд бүртгэнэ. Үүнийг автоматаар буцааж болохгүй.
                </>
              ) : (
                <>
                  Энэ нь таны сар бүр төлөгдсөн хөрөнгийг нэмэгдүүлнэ{" "}
                  <strong className="text-emerald-400">
                    {formatMNT(applyTarget?.amount ?? 0)}
                  </strong>
                  .
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setConfirmId(null)}>
              Цуцлах
            </Button>
            <Button
              onClick={() => {
                if (confirmId) applyScenarioToReal(confirmId);
                setConfirmId(null);
              }}
            >
              Санаж баталгаажуулна уу
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function Impact({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg bg-sky-500/5 border border-sky-500/10 px-2 py-1.5">
      <p className="text-[10px] text-muted-foreground">{label}</p>
      <p className="text-xs font-semibold text-sky-400 tabular-nums">
        {value >= 0 ? "+" : ""}
        {formatMNT(value, { compact: true })}
      </p>
    </div>
  );
}
