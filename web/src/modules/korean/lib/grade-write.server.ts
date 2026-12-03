import { mutateCommandDocument } from "@/lib/quick-command/mutation.server";
import type { CommandContext } from "@/lib/quick-command/types";
import { ProtocolError } from "@/lib/storage-protocol";
import { defaultGrades, normalizeGrades, validateGrade, type Grade } from "./types";

const pathname = "korean/data.json";

export function parseGradeArguments(args: string) {
  const matches = /^(\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+(?:[.,]\d+)?))?$/.exec(args);
  if (!matches) throw new ProtocolError(400, "Оноогоо оруулна уу. Жишээ нь grade 85 эсвэл grade 17/20.");
  return { score: Number(matches[1].replace(",", ".")), total: matches[2] ? Number(matches[2].replace(",", ".")) : 100 };
}

export function recordCommandGrade({ score, total }: ReturnType<typeof parseGradeArguments>, context: CommandContext) {
  let grade: Grade;
  try {
    grade = validateGrade({ score, total, week: context.date, notes: "" });
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new ProtocolError(400, error.message);
  }
  return mutateCommandDocument(pathname, "10", context, (payload, stamp) => {
    const stored = payload as ({ data?: Record<string, unknown> } & Record<string, unknown>) | null;
    const envelope = stored?.data === undefined ? {} : stored;
    const { quickCommand: _receipt, ...raw } = stored?.data ?? stored ?? {};
    const current = normalizeGrades(raw);
    if (current.grades.some(row => row.week === grade.week)) {
      throw new ProtocolError(409, "Энэ долоо хоногийн дүн бүртгэгдсэн байна. Солонгос хэлний хэсгээс засна уу.");
    }
    const updatedAt = stamp.toISOString();
    const data = normalizeGrades({ updatedAt, grades: [...current.grades, grade] });
    return {
      payload: { ...envelope, updatedAt, data: { ...raw, ...data } },
      message: `${score}/${total} оноо бүртгэгдлээ.`,
      data: { score, total, week: grade.week },
    };
  }, () => ({ data: defaultGrades() }));
}
