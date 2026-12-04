export type MeterReading = {
  id: string;
  date: string;
  kwh: number;
  cycleEstimate?: number;
};

export type MeterSeries = {
  id: string;
  readings: MeterReading[];
};

export type ElectricityData = {
  version: 1;
  updatedAt: string;
  series: MeterSeries[];
};

export const createDefaultElectricityData = (): ElectricityData => ({
  version: 1,
  updatedAt: "",
  series: [],
});

export function isReadingDate(date: string) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith("0000")) return false;
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
}

export function normalizeElectricityData(raw: unknown): ElectricityData {
  if (raw == null) return createDefaultElectricityData();
  const { version, updatedAt, series } = raw as Partial<ElectricityData>;
  const invalid = () => new Error("Цахилгааны заалтын өгөгдөл буруу байна.");
  if (version !== 1 || typeof updatedAt !== "string" || !Array.isArray(series)) throw invalid();

  const seriesIds = new Set<string>();
  const readingIds = new Set<string>();
  let lastDate = "";
  for (const meter of series) {
    if (!meter || typeof meter.id !== "string" || !meter.id || seriesIds.has(meter.id) ||
      !Array.isArray(meter.readings) || !meter.readings.length) throw invalid();
    seriesIds.add(meter.id);
    let previous: MeterReading | undefined;
    for (const reading of meter.readings) {
      if (!reading || typeof reading.id !== "string" || !reading.id || readingIds.has(reading.id) ||
        !isReadingDate(reading.date) || !Number.isFinite(reading.kwh) || reading.kwh < 0 ||
        (reading.cycleEstimate !== undefined && (!Number.isFinite(reading.cycleEstimate) || reading.cycleEstimate < 0)) ||
        reading.date < lastDate || (previous && (reading.date === previous.date || reading.kwh < previous.kwh))) {
        throw invalid();
      }
      readingIds.add(reading.id);
      lastDate = reading.date;
      previous = reading;
    }
  }
  return { version, updatedAt, series };
}
