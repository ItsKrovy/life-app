import { validDate, type Bill } from "./types";
import { convert } from "@/lib/fx/calculations";

/** Calendar months, clamped to the last day of a shorter month. */
export function discountEndDate(startsOn: string, months: number): string {
  if (!validDate(startsOn) || !Number.isInteger(months) || months < 1 || months > 1200) return "";
  const [year, month, day] = startsOn.split("-").map(Number);
  const target = new Date(`${startsOn.slice(0, 7)}-01T00:00:00Z`);
  target.setUTCFullYear(year, month - 1 + months, 1);
  if (target.getUTCFullYear() > 9999) return "";
  const last = new Date(target);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  target.setUTCDate(Math.min(day, last.getUTCDate()));
  return target.toISOString().slice(0, 10);
}

export function billDiscountPercent(bill: Bill, dueDate = bill.nextDue): number {
  const discount = bill.discount;
  return discount && dueDate >= discount.startsOn && dueDate < discount.endsOn
    ? discount.percent : 0;
}

export function applyDiscount(amount: number, percent: number): number {
  if (percent === 100) return 0;
  if (!percent) return amount;
  return Math.round((amount * (100 - percent) / 100 + Number.EPSILON) * 100) / 100;
}

/** Effective charge in the bill's own currency; never changes its saved base amount. */
export function billOriginalAmount(bill: Bill): number {
  return applyDiscount(bill.amount, billDiscountPercent(bill));
}

/** Discount the source currency before converting, preserving the rate's decimal rounding. */
export function billConversion(bill: Bill) {
  const conversion = bill.conversion;
  if (!conversion || !billDiscountPercent(bill)) return conversion;
  return convert(billOriginalAmount(bill), {
    baseCurrency: conversion.originalCurrency,
    quoteCurrency: "MNT",
    rate: conversion.exchangeRate,
    rateDate: conversion.exchangeRateDate,
    rateType: conversion.exchangeRateType,
    provider: conversion.exchangeRateProvider,
    fetchedAt: "",
  });
}
