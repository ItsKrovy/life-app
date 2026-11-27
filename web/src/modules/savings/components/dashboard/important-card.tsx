"use client";

import { Landmark } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CopyAccountNumber } from "@/modules/savings/components/account-number";

type Props = {
  accountNumber: string;
};

export function ImportantCard({ accountNumber }: Props) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
          <Landmark className="h-4 w-4 text-muted-foreground" />
          Шаардлагатай
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <CopyAccountNumber
          accountNumber={accountNumber}
          emptyHint="Paste the TDBM account number in Controls. It will show here so you can copy it when transferring."
        />
        {accountNumber.trim() ? (
          <p className="text-[11px] text-muted-foreground">
            Та хадгаламж илгээх үед үүнийг TDB Online эсвэл өөр банк руу хуулбарлаарай.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
