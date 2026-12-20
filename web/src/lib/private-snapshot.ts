// Pure projection of a verified life-private revision. The native clients run
// this same code locally, with no access to the issuer, storage or network.
import { normalizeAppData } from "../modules/spend/lib/appData";
import { buildMobileSnapshot } from "../modules/spend/lib/mobile-snapshot";
import { normalizeActionLogDoc } from "../modules/spend/lib/action-log";
import { projectSalaryLogs, validateSalaryLogs } from "../modules/spend/lib/salary-logs";
import { normalizeSteamWishlist } from "../modules/spend/lib/steam-wishlist";
import { normalizeSubscriptionsData } from "../modules/subscriptions/lib/types";
import { normalizePlannerSettings } from "../modules/savings/lib/defaults";
import { activeSession, normalizeFasting } from "../modules/fasting/lib/types";
import { normalizeSchedule } from "../modules/status/lib/schedule";
import { meterReminderState } from "../modules/electricity/lib/cycle-calendar";
import { normalizeElectricityData } from "../modules/electricity/lib/types";
import { calendarDateInTimeZone, DEFAULT_TIME_ZONE, nowInTimeZone } from "./timezone";

export function privateSnapshot(rows: [string, string | null][], instant: Date, timeZone = DEFAULT_TIME_ZONE) {
  const documents = new Map(rows);
  const read = (path: string) => JSON.parse(documents.get(path) ?? "null");
  const unwrap = (path: string) => {
    const value = read(path);
    return value && typeof value === "object" && "data" in value ? value.data : value;
  };
  const data = unwrap("spend/data.json");
  if (!data || !Array.isArray(data.expenses) || !data.budget || !data.settings) throw new Error("invalid_workspace");
  const planner = read("state/planner.json");
  const subscriptions = normalizeSubscriptionsData(unwrap("subscriptions/data.json"));
  const snapshot = buildMobileSnapshot({
    spend: normalizeAppData(data),
    savings: planner?.settings ? normalizePlannerSettings(planner.settings) : null,
    actionLog: normalizeActionLogDoc(unwrap("spend/logs.json")),
    subscriptions,
    now: nowInTimeZone(timeZone, instant),
    generatedAt: instant,
  });
  const fasting = normalizeFasting(unwrap("fasting/data.json"));
  const wishlist = normalizeSteamWishlist(unwrap("spend/steam-wishlist.json"));
  const salary = unwrap("spend/salary-logs.json");
  let salaryLogs = null;
  try { salaryLogs = projectSalaryLogs(salary ? validateSalaryLogs(salary).entries : []); }
  catch { /* A damaged optional log must not hide the rest of the ledger. */ }
  return {
    ...snapshot, timeZone, calendarDate: calendarDateInTimeZone(timeZone, instant),
    salaryLogs,
    steamWishlist: { items: wishlist.items, usdToMntRate: subscriptions.fxStatus?.rates?.find(r => r.baseCurrency === "USD")?.rate ?? null },
    electricity: meterReminderState(normalizeElectricityData(unwrap("electricity/data.json"))),
    heater: normalizeSchedule(unwrap("status/data.json")),
    fasting: { active: activeSession(fasting) ?? null, serverTime: instant.toISOString(), settings: fasting.settings, futureReminder: fasting.futureReminder },
  };
}

export function project(text: string, instant: string, zone: string) {
  return JSON.stringify(privateSnapshot(JSON.parse(text), new Date(instant), zone));
}
