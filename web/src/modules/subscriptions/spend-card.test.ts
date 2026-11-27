import assert from "node:assert/strict";
import { test } from "node:test";
import { billAdvice } from "./lib/advice";
import { createDefaultSubscriptionsData, type Bill } from "./lib/types";
import { billCoveragePercent, billGuidance, dueText } from "./spend-card";

const bill: Bill = {
  id: "bill", name: "Internet", amount: 75000, category: "Internet & phone",
  frequency: "monthly", nextDue: "2026-09-27", anchorDay: 27,
  paused: false, autopay: false, notes: "", coverFromLeftoverDue: "2026-09-27",
};
const doc = { ...createDefaultSubscriptionsData(), bills: [bill] };

test("friendly due copy handles overdue, today, tomorrow, and plural days", () => {
  assert.equal(dueText(-1), "Хугацаа 1 хоног хэтэрсэн");
  assert.equal(dueText(0), "Өнөөдөр төлнө");
  assert.equal(dueText(1), "Маргааш төлнө");
  assert.equal(dueText(5), "5 хоногийн дараа төлнө");
});

test("bill coverage percent is clamped and preserves unknown funding", () => {
  assert.equal(billCoveragePercent(100, 25), 25);
  assert.equal(billCoveragePercent(100, 150), 100);
  assert.equal(billCoveragePercent(100, -10), 0);
  assert.equal(billCoveragePercent(0, 0), 100);
  assert.equal(billCoveragePercent(100, null), null);
});

test("coverage copy includes spendable, zero-spend, and exact outcomes", () => {
  const covered = billAdvice(doc, 100000, "2026-09-22", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.match(billGuidance(covered), /₮25,000 зарцуулж болно/);
  const short = billAdvice(doc, 35000, "2026-09-17", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.match(billGuidance(short), /4 хоног зарлагагүй байхад энэ төлбөрийг хугацаанд нь төлөх/);
  const exact = billAdvice(doc, 75000, "2026-09-22", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.match(billGuidance(exact), /яг хүрэлцэнэ/);
});

test("guidance checks later deadlines even when the first bill is already funded", () => {
  const data = { ...doc, bills: [
    { ...bill, amount: 10000, nextDue: "2026-09-22", coverFromLeftoverDue: "2026-09-22" },
    { ...bill, id: "later", name: "Rent", amount: 100000, nextDue: "2026-09-23", coverFromLeftoverDue: "2026-09-23" },
  ] };
  const advice = billAdvice(data, 10000, "2026-09-22", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 });
  assert.match(billGuidance(advice), /Rent · Маргааш төлнө/);
  assert.doesNotMatch(billGuidance(advice), /хугацаанд нь төлөх боломжтой/);
});

test("a missed early deadline cannot be hidden by a recoverable total", () => {
  const data = { ...doc, bills: [
    { ...bill, amount: 20000, nextDue: "2026-09-22", coverFromLeftoverDue: "2026-09-22" },
    { ...bill, id: "later", amount: 20000, nextDue: "2026-09-27", coverFromLeftoverDue: "2026-09-27" },
  ] };
  assert.match(billGuidance(billAdvice(data, 0, "2026-09-22", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 })), /хугацаанд нь төлөхөд хүрэлцэхгүй/);
});

test("missing daily plan is uncertainty, not an impossible deadline", () => {
  assert.match(billGuidance(billAdvice(doc, 0, "2026-09-22")), /өдрийн төсөв тогтооно уу/);
  assert.doesNotMatch(billGuidance(billAdvice(doc, 0, "2026-09-22")), /хугацаанд нь төлөхөд хүрэлцэхгүй/);
});

test("combined recovery names all bills when every deadline is achievable", () => {
  const data = { ...doc, bills: [bill, { ...bill, id: "second" }] };
  assert.match(billGuidance(billAdvice(data, 100000, "2026-09-22", "MNT", 10000, { endDate: "2026-09-30", remaining: 1000000 })), /5 хоног зарлагагүй байхад тэмдэглэсэн бүх төлбөрийг хугацаанд нь төлөх/);
});


test("unknown funding windows and missing FX never promise recovery", () => {
  assert.match(billGuidance(billAdvice(doc, 0, "2026-09-22", "MNT", 10000)), /мөчлөгийн үлдэгдэл, дуусах огноо/);
  const foreign = { ...doc, bills: [{ ...bill, currency: "USD" }] };
  assert.match(billGuidance(billAdvice(foreign, 100000, "2026-09-22")), /валютын ханшаа шинэчилнэ/);
  const limited = billAdvice(doc, 0, "2026-09-22", "MNT", 10000, { endDate: "2026-09-23", remaining: 100000 });
  assert.match(billGuidance(limited), /хугацаанд нь төлөхөд хүрэлцэхгүй/);
  assert.doesNotMatch(billGuidance(limited), /хугацаанд нь төлөх боломжтой/);
});
