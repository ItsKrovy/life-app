import { isReadingDate, type ElectricityData, type MeterReading } from "./types";

export function seriesForDate(series: ElectricityData["series"], date: string) {
  // A date shared by two meters belongs to the newer series by default.
  for (let index = series.length - 1; index > 0; index--) {
    if (series[index].readings[0].date <= date) return series[index];
  }
  return series[0];
}

export function parseRegister(value: string) {
  const text = value.trim();
  const kwh = Number(text.replace(",", "."));
  if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(kwh)) {
    throw new Error("Тоолуурын нийт заалтыг кВт·ц-аар оруулна уу. Жишээ нь 1234.5.");
  }
  return kwh;
}

function checkUnchanged(current: MeterReading | undefined, original: MeterReading) {
  if (!current || current.date !== original.date || current.kwh !== original.kwh || current.cycleEstimate !== original.cycleEstimate) {
    throw new Error("Энэ заалт өөрчлөгдсөн байна. Түүхээс заалтаа дахин сонгоно уу.");
  }
}

export function saveReading(
  data: ElectricityData,
  input: { date: string; kwh: number; seriesId?: string; original?: MeterReading; newBaseline?: boolean; cycleEstimate?: number },
  today: string,
): ElectricityData {
  const { date, kwh, seriesId, original, newBaseline, cycleEstimate } = input;
  if (!isReadingDate(date) || date > today) throw new Error("Өнөөдрийн эсвэл өмнөх хүчинтэй огноо сонгоно уу.");
  if (!Number.isFinite(kwh) || kwh < 0) throw new Error("Заалт 0 буюу түүнээс их тоо байх ёстой.");
  if (cycleEstimate !== undefined && (!Number.isFinite(cycleEstimate) || cycleEstimate < 0)) {
    throw new Error("Мөчлөгийн тооцоо 0 буюу түүнээс их тоо байх ёстой.");
  }

  if (!data.series.length && !seriesId && !original) {
    const baseline = { id: crypto.randomUUID(), date, kwh };
    return { ...data, updatedAt: new Date().toISOString(), series: [{ id: crypto.randomUUID(), readings: [baseline] }] };
  }

  const index = data.series.findIndex(series => series.id === seriesId);
  const meter = data.series[index];
  if (!meter) throw new Error("Тоолуурын цуваа өөрчлөгдсөн байна. Цуваагаа дахин сонгоно уу.");
  if (original) checkUnchanged(meter.readings.find(reading => reading.id === original.id), original);

  const firstAllowed = data.series[index - 1]?.readings.at(-1)?.date;
  const lastAllowed = data.series[index + 1]?.readings[0].date;
  if ((firstAllowed && date < firstAllowed) || (lastAllowed && date > lastAllowed)) {
    throw new Error("Огноо сонгосон цувааны хязгаараас гарсан байна. Огноо эсвэл цуваагаа шалгана уу.");
  }

  const remaining = meter.readings.filter(reading => reading.id !== original?.id);
  const before = remaining.filter(reading => reading.date < date || (newBaseline && reading.date === date));
  const after = remaining.slice(before.length);
  if (after[0]?.date === date) throw new Error("Энэ огнооны заалт бүртгэгдсэн байна. Хадгалсан заалтыг засна уу.");
  if (newBaseline && !before.length) {
    throw new Error("Шинэ цуваа эхлүүлэхийн тулд өмнөх цуваанд дор хаяж нэг заалт үлдэх ёстой.");
  }
  const previous = before.at(-1);
  if (!newBaseline && previous && kwh < previous.kwh) {
    throw new Error(`${previous.date}-ны заалт ${previous.kwh} кВт·ц байсан. Утгаа засах эсвэл тоолуур сольсон, тэглэсэн бол шинэ цуваа эхлүүлнэ үү.`);
  }
  const next = after[0];
  if (next && kwh > next.kwh) {
    throw new Error(`${next.date}-ны дараагийн заалт ${next.kwh} кВт·ц байна. Утгаа шалгана уу.`);
  }
  if (original && !newBaseline && original.date === date && original.kwh === kwh && original.cycleEstimate === cycleEstimate) return data;

  const reading = { id: original?.id ?? crypto.randomUUID(), date, kwh,
    ...(!newBaseline && cycleEstimate !== undefined ? { cycleEstimate } : {}) };
  const replacement = newBaseline
    ? [{ ...meter, readings: before }, { id: crypto.randomUUID(), readings: [reading, ...after] }]
    : [{ ...meter, readings: [...before, reading, ...after] }];
  const series = [...data.series];
  series.splice(index, 1, ...replacement);
  return { ...data, updatedAt: new Date().toISOString(), series };
}

export function deleteReading(data: ElectricityData, seriesId: string, original: MeterReading): ElectricityData {
  const meter = data.series.find(series => series.id === seriesId);
  checkUnchanged(meter?.readings.find(reading => reading.id === original.id), original);
  const series = data.series
    .map(item => item.id === seriesId ? { ...item, readings: item.readings.filter(reading => reading.id !== original.id) } : item)
    .filter(item => item.readings.length > 0);
  return { ...data, updatedAt: new Date().toISOString(), series };
}
