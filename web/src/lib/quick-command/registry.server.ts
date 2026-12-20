import { commandAliases, commandParser } from "./parse";
import { coordinatorEnabled, documentsConfigured } from "@/lib/coordinator-client";
import { ProtocolError } from "@/lib/storage-protocol";
import { recordMeterReading } from "@/modules/electricity/lib/reading-write.server";
import { parseRegister } from "@/modules/electricity/lib/readings";
import { parseBillName, recordCommandBill } from "./bill.server";
import { parseExpenseArguments, recordCommandExpense } from "./expense.server";
import { setExpenseTracking } from "./tracking.server";
import type { CommandContext, QuickCommandDefinition, QuickCommandOutcome } from "./types";

type CommandDetails = Omit<QuickCommandDefinition, "available">;
type CommandDefinition = CommandDetails & {
  available: () => boolean;
  run?: (args: string, context: CommandContext) => Promise<QuickCommandOutcome>;
};

export const quickCommandStorageAvailable = () => coordinatorEnabled() && documentsConfigured();

function define<Args>(
  details: CommandDetails,
  parse: (args: string) => Args,
  execute: (args: Args, context: CommandContext) => Promise<QuickCommandOutcome>,
  available = quickCommandStorageAvailable,
): CommandDefinition {
  return { ...details, available, run: (args, context) => execute(parse(args), context) };
}

function reserved(code: string, name: string, aliases: string[], usage: string, description: string): CommandDefinition {
  return { code, name, aliases, usage, description, examples: [usage], available: () => false,
    security: "device-auth", changesData: true, generatesMessage: false };
}

function noArguments(args: string) {
  if (args) throw new ProtocolError(400, "Энэ команд нэмэлт утга авахгүй.");
}

function meterArguments(args: string) {
  try {
    return parseRegister(args);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new ProtocolError(400, error.message);
  }
}

function trackingCommand(enabled: boolean) {
  const code = enabled ? "11" : "12";
  return define({
    code,
    name: enabled ? "Зарлагын бүртгэл асаах" : "Зарлагын бүртгэл унтраах",
    aliases: commandAliases[code],
    description: enabled ? "Зарлагын бүртгэлийг идэвхжүүлнэ." : "Зарлагын бүртгэлийг түр зогсооно.",
    usage: enabled ? "11 · enable" : "12 · disable",
    examples: commandAliases[code],
    security: "device-auth", changesData: true, generatesMessage: true,
  }, noArguments, (_, context) => setExpenseTracking(enabled, context));
}

const registry = [
  define({
    code: "00", name: "Зарлага бүртгэх", aliases: commandAliases["00"],
    description: "Одоогийн валютаар зарлага болон тэмдэглэл нэмнэ.",
    usage: "00 <amount> <category> [note]",
    examples: ["00 12500 food", "expense 25000 food Lunch with friends"],
    security: "device-auth", changesData: true, generatesMessage: false,
  }, parseExpenseArguments, recordCommandExpense),
  define({
    code: "01", name: "Тоолуурын заалт бүртгэх", aliases: commandAliases["01"],
    description: "Илгээсэн өдрийн цахилгааны нийлбэр заалтыг кВт·ц-аар бүртгэнэ.",
    usage: "01 <kWh>",
    examples: ["01 15.3", "meter 15.3"],
    security: "device-auth", changesData: true, generatesMessage: false,
  }, meterArguments, recordMeterReading),
  reserved("02", "Орлого бүртгэх", ["income"], "02 500000 salary", "Орлогын бүртгэл нэмэх."),
  reserved("03", "Хадгаламж бүртгэх", ["save"], "03 100000", "Хадгаламжийн шилжүүлэг бүртгэх."),
  reserved("04", "Халаагуурын тохиргоо", ["heater"], "04 off", "Халаагуурын тохиргоо өөрчлөх."),
  reserved("05", "Мацаг эхлүүлэх", ["fast start"], "05 start 16", "Мацгийн бүртгэл эхлүүлэх."),
  reserved("06", "Мацаг дуусгах", ["fast end"], "06 end", "Мацгийн бүртгэл дуусгах."),
  reserved("07", "Тэмдэглэл нэмэх", ["note"], "07 buy milk tomorrow", "Шинэ тэмдэглэл үүсгэх."),
  define({
    code: "08", name: "Төлбөр бүртгэх", aliases: commandAliases["08"],
    description: "Төлбөрийн нэр, дүнгээр тохирох зарлагыг олж, төлсөнд тооцно.",
    usage: "08 <bill name>",
    examples: ["08 Starlink", "bill Starlink"],
    security: "device-auth", changesData: true, generatesMessage: false,
  }, parseBillName, recordCommandBill),
  reserved("09", "Кино нэмэх", ["movie"], "09 Inception", "Үзэх жагсаалтад кино нэмэх."),
  trackingCommand(true),
  trackingCommand(false),
  define({
    code: "99", name: "Командын лавлах", aliases: commandAliases["99"],
    description: "Ашиглах боломжтой командуудыг харуулна.",
    usage: "99 · help",
    examples: ["99", "help", "commands"],
    security: "authenticated", changesData: false, generatesMessage: false,
  }, noArguments, async (_, { operationId }) => {
    const commands = commandDefinitions().filter(command => command.available);
    return { status: 200, reply: { version: 1, ok: true, code: "99", operationId,
      executedAt: new Date().toISOString(),
      message: commands.map(command => `${command.code} ${command.aliases[0]}`).join(" · "),
      data: { commands } } };
  }, () => true),
];

export const parseCommand = commandParser(registry);

export function commandDefinitions(): QuickCommandDefinition[] {
  return registry.map(({ available, run: _run, ...command }) => ({ ...command, available: available() }));
}
