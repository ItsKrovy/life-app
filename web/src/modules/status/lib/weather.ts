export const WEATHER_LOCATION = "Улаанбаатар";
export const WEATHER_TIMEZONE = "Asia/Ulaanbaatar";
export const WEATHER_REFRESH_MS = 15 * 60_000;

// Public forecast data only; no credentials or document storage are involved.
export const WEATHER_URL = `https://api.open-meteo.com/v1/forecast?${new URLSearchParams({
  latitude: "47.9184", longitude: "106.9177", timezone: WEATHER_TIMEZONE,
  current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m",
  daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
  temperature_unit: "celsius", wind_speed_unit: "kmh", forecast_days: "5", timeformat: "unixtime",
})}`;

export type Weather = {
  observedAt: number;
  temperature: number;
  feelsLike: number;
  humidity: number;
  wind: number;
  code: number;
  isDay: boolean;
  forecast: { at: number; code: number; high: number; low: number; precipitation: number }[];
};

type WeatherResponse = {
  current?: Record<string, unknown>;
  daily?: Record<string, unknown>;
};

function numeric(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Цаг агаарын бүрэн бус мэдээлэл");
  return value;
}

export function parseWeather(raw: unknown): Weather {
  const { current, daily } = (raw ?? {}) as WeatherResponse;
  if (!current || !daily || !Array.isArray(daily.time) || daily.time.length === 0) throw new Error("Цаг агаарын бүрэн бус мэдээлэл");
  const column = (key: string, index: number) => {
    const values = daily[key];
    if (!Array.isArray(values)) throw new Error("Цаг агаарын бүрэн бус мэдээлэл");
    return numeric(values[index]);
  };
  return {
    observedAt: numeric(current.time) * 1000,
    temperature: numeric(current.temperature_2m), feelsLike: numeric(current.apparent_temperature),
    humidity: numeric(current.relative_humidity_2m), wind: numeric(current.wind_speed_10m),
    code: numeric(current.weather_code), isDay: numeric(current.is_day) === 1,
    forecast: daily.time.slice(0, 5).map((at, index) => ({
      at: numeric(at) * 1000, code: column("weather_code", index),
      high: column("temperature_2m_max", index), low: column("temperature_2m_min", index),
      precipitation: column("precipitation_probability_max", index),
    })),
  };
}

export function weatherCondition(code: number) {
  if (code === 0) return { label: "Цэлмэг", kind: "clear" } as const;
  if (code === 1) return { label: "Багавтар үүлтэй", kind: "clear" } as const;
  if (code === 2) return { label: "Үүлшинэ", kind: "cloud" } as const;
  if (code === 3) return { label: "Бүрхэг", kind: "cloud" } as const;
  if (code === 45 || code === 48) return { label: "Манан", kind: "fog" } as const;
  if ([51, 53, 55, 56, 57].includes(code)) return { label: "Шиврээ бороо", kind: "rain" } as const;
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return { label: "Бороо", kind: "rain" } as const;
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { label: "Цас", kind: "snow" } as const;
  if ([95, 96, 97, 99].includes(code)) return { label: "Аянга цахилгаантай", kind: "storm" } as const;
  return { label: "Цаг агаарын төлөв тодорхойгүй", kind: "cloud" } as const;
}

export function temperatureLabel(value: number) {
  return `${Math.round(value)}°C`;
}
