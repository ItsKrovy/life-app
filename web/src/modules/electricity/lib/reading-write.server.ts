import { mutateCommandDocument } from "@/lib/quick-command/mutation.server";
import type { CommandContext } from "@/lib/quick-command/types";
import { ELECTRICITY_DATA_PATH, ProtocolError } from "@/lib/storage-protocol";
import { saveReading, seriesForDate } from "./readings";
import { createDefaultElectricityData, normalizeElectricityData } from "./types";

/** Adds a cumulative reading to the meter active on the submission date. */
export function recordMeterReading(kwh: number, context: CommandContext) {
  return mutateCommandDocument(ELECTRICITY_DATA_PATH, "01", context, (payload, stamp) => {
    const stored = payload as { data?: unknown } | null;
    const envelope = stored?.data === undefined ? {} : stored;
    const data = normalizeElectricityData(stored?.data ?? payload);
    const meter = seriesForDate(data.series, context.date);
    if (!meter) throw new ProtocolError(409, "Эхний заалтыг Цахилгаан хэсгээс бүртгэнэ үү.");
    let next;
    try {
      next = saveReading(data, { date: context.date, kwh, seriesId: meter.id }, context.today);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw new ProtocolError(409, error.message);
    }
    const updatedAt = stamp.toISOString();
    return {
      payload: { ...envelope, updatedAt, data: { ...next, updatedAt } },
      message: `${kwh} кВт·ц заалт бүртгэгдлээ.`,
      data: { kwh, date: context.date },
    };
  }, () => ({ data: createDefaultElectricityData() }));
}
