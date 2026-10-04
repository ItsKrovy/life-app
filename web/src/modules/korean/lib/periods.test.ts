import { strict as assert } from "node:assert";
import { test } from "node:test";
import { DEFAULT_SETTINGS } from "./types";
import { applyPending, civilDate, grade, periods, reminderInstant, zonedInstant } from "./periods";

test("civil daily/week boundaries follow IANA DST rather than 24-hour increments",()=> {
  const spring=periods({...DEFAULT_SETTINGS,timezone:"America/New_York"},new Date("2026-03-08T12:00:00Z"));
  assert.equal(spring.dateKey,"2026-03-08");assert.equal(spring.weekKey,"2026-03-02");
  assert.equal(spring.dailyExpires.getTime()-spring.dailyOpens.getTime(),23*3600000);
  const fall=periods({...DEFAULT_SETTINGS,timezone:"America/New_York"},new Date("2026-11-01T12:00:00Z"));
  assert.equal(fall.dailyExpires.getTime()-fall.dailyOpens.getTime(),25*3600000);
  assert.equal(zonedInstant("2026-03-08","02:30","America/New_York").toISOString(),"2026-03-08T07:00:00.000Z");
  assert.equal(zonedInstant("2026-11-01","01:30","America/New_York").toISOString(),"2026-11-01T05:30:00.000Z");
});
test("exam opening starts at midnight Wednesday and lasts through Sunday",()=> {
  const p=periods({...DEFAULT_SETTINGS,openingDay:3},new Date("2026-10-04T13:00Z"));
  assert.equal(p.weekKey,"2026-09-28");assert.equal(p.weeklyOpens.toISOString(),"2026-09-29T16:00:00.000Z");assert.equal(p.weeklyExpires.toISOString(),"2026-10-04T16:00:00.000Z");
});
test("timezone changes apply at the saved cutover and preserve next-week settings",()=> {
  const s={...DEFAULT_SETTINGS,pendingTimezone:"Pacific/Honolulu",timezoneEffectiveAt:"2026-10-04T16:00:00Z",pendingOpeningDay:3,openingEffectiveAt:"2026-10-04T16:00:00Z"};
  assert.equal(applyPending(s,new Date("2026-10-04T15:59:59Z")).timezone,"Asia/Ulaanbaatar");
  const changed=applyPending(s,new Date("2026-10-04T16:00Z"));assert.equal(changed.timezone,"Pacific/Honolulu");assert.equal(changed.openingDay,3);assert.equal(changed.pendingTimezone,null);
  assert.equal(civilDate("Pacific/Kiritimati",new Date("2026-10-04T16:00Z")),"2026-10-05");
});
test("all grade boundaries use unrounded percentage including D−",()=> {
  for(const [n,label] of [[97,"A+"],[93,"A"],[90,"A−"],[87,"B+"],[83,"B"],[80,"B−"],[77,"C+"],[73,"C"],[70,"C−"],[67,"D+"],[63,"D"]] as const) {
    assert.equal(grade(n,100).grade,label);assert.notEqual(grade(n-0.0001,100).grade,label);
  }
  assert.equal(grade(62.9999,100).grade,"D−");assert.equal(grade(29.0999,30).grade,"A");assert.equal(grade(30,30).percentage,100);
});
test("quiet hours defer the reminder using civil times",()=> {
  const at=reminderInstant({...DEFAULT_SETTINGS,dailyTime:"23:00"},"daily",new Date("2026-10-04T00:00Z"));
  assert.equal(at.toISOString(),"2026-10-05T00:00:00.000Z");
});
