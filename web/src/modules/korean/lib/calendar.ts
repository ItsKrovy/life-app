import type { Dashboard } from "./types";
const stamp=(s:string)=>new Date(s).toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"");
/** Single next reminder, intentionally no fixed UTC recurrence across DST. */
export function calendar(d:Dashboard,kind:"daily"|"weekly") {
  const at=kind==="daily"?d.nextDailyReminder:d.nextWeeklyReminder;
  return ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Life//Korean learning//EN","BEGIN:VEVENT",`UID:korean-${kind}-${stamp(at)}@life`,`DTSTAMP:${stamp(d.serverTime)}`,`DTSTART:${stamp(at)}`,`DTEND:${stamp(new Date(Date.parse(at)+1800000).toISOString())}`,`SUMMARY:Korean ${kind==="daily"?"lesson":"exam"}`,"DESCRIPTION:Open Life Korean. Availability and completion are checked when online.","BEGIN:VALARM","TRIGGER:PT0M","ACTION:DISPLAY","DESCRIPTION:Time for Korean practice","END:VALARM","END:VEVENT","END:VCALENDAR",""].join("\r\n");
}
