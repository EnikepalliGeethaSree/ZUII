import type { DayWeather } from '@zuii/shared';
import type { Env } from '../env';
import { Cache, fetchJson, type Fetcher } from '../http';
import type { WeatherProvider } from './types';

const WMO: [number, string][] = [[0, 'Clear'], [2, 'Partly cloudy'], [3, 'Overcast'], [48, 'Fog'], [57, 'Drizzle'], [67, 'Rain'], [77, 'Snow'], [82, 'Showers'], [86, 'Snow showers'], [99, 'Thunderstorm']];
export const ROAD_NOTE = 'No official road-closure feed is connected. Check with local police or the NHAI helpline (1033) before riding ghats or passes.';

export function warningsFor(w: Pick<DayWeather, 'rainMm' | 'windKmh' | 'tempMax' | 'tempMin' | 'visibilityKm' | 'code'>): string[] {
  const out: string[] = [];
  if (w.code >= 95) out.push('Thunderstorms forecast. Avoid exposed ridges and passes.');
  if (w.rainMm >= 35) out.push('Heavy rain forecast. Ghat roads can flood or see landslips.');
  else if (w.rainMm >= 10) out.push('Rain likely. Carry rain gear and allow longer braking distances.');
  if (w.windKmh >= 45) out.push('Strong winds forecast.');
  if (w.visibilityKm != null && w.visibilityKm < 1) out.push('Low visibility expected.');
  if (w.tempMax >= 40) out.push('Extreme heat. Ride early and hydrate.');
  if (w.tempMin <= 3) out.push('Near-freezing lows. Watch for ice early in the day.');
  return out;
}

export function openMeteo(env: Env, f: Fetcher): WeatherProvider {
  const cache = new Cache<any>(36e5);
  return {
    async forecast(points) {
      if (!points.length) return { status: 'no-date', days: [], roadConditions: ROAD_NOTE, message: 'Set a start date to see the forecast.' };
      const ahead = (new Date(points[0]!.date).getTime() - Date.now()) / 864e5;
      if (ahead > 15 || ahead < -2) return { status: 'out-of-range', days: [], roadConditions: ROAD_NOTE, message: ahead > 0 ? 'Forecasts open up about 15 days before you ride.' : 'These dates have passed.' };
      try {
        const days = await Promise.all(points.map(async ({ day, date, place }): Promise<DayWeather | null> => {
          const url = `${env.weatherUrl}/v1/forecast?${new URLSearchParams({ latitude: place.lat.toFixed(3), longitude: place.lng.toFixed(3), timezone: 'auto', forecast_days: '16', daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,visibility_min' })}`;
          const d = (await cache.get(url, () => fetchJson(f, 'Weather', url, { timeoutMs: 8000, tries: 1 }))).daily;
          const i = d.time.indexOf(date);
          if (i < 0 || d.temperature_2m_max[i] == null) return null;
          const w = { tempMax: d.temperature_2m_max[i], tempMin: d.temperature_2m_min[i], rainMm: d.precipitation_sum[i] ?? 0, rainChance: d.precipitation_probability_max?.[i] ?? undefined, windKmh: d.wind_speed_10m_max[i] ?? 0, visibilityKm: d.visibility_min?.[i] != null ? d.visibility_min[i] / 1000 : undefined, code: d.weather_code[i] ?? 0 };
          return { day, date, place: place.name, ...w, summary: WMO.find(([c]) => w.code <= c)?.[1] ?? 'Unknown', warnings: warningsFor(w) };
        }));
        const ok = days.filter((d) => d !== null);
        return { status: ok.length ? 'ok' : 'out-of-range', provider: 'Open-Meteo', fetchedAt: new Date().toISOString(), days: ok, roadConditions: ROAD_NOTE, message: ok.length ? undefined : 'No forecast for these dates yet.' };
      } catch { return { status: 'unavailable', days: [], roadConditions: ROAD_NOTE, message: 'The weather service is not responding, so this trip has not been checked against a forecast.' }; }
    },
  };
}
