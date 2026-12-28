import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Minus, Plus } from 'lucide-react';
import type { JourneyType, Place, RoutePref, Trip } from '@zuii/shared';
import { api } from './api';
import { useUser } from './auth';
import { GettingThere, goingBy, toAccess, toFares } from './GettingThere';
import { PREFS, TYPES } from './labels';
import { Button, Choice, ErrorNote, Field, IconButton, PlacePicker, RoadLoader, Sheet, Tick, today, useAction } from './ui';

export const Stepper = ({ value, onChange, min = 1, max = 21, unit }: { value: number; onChange(n: number): void; min?: number; max?: number; unit: string }) => <div className="flex items-center gap-2"><IconButton label="Fewer" className="bg-panel" disabled={value <= min} onClick={() => onChange(value - 1)}><Minus /></IconButton><output className="w-24 text-center"><span className="num text-3xl">{value}</span> <span className="text-dust">{value === 1 ? unit : unit === 'person' ? 'people' : `${unit}s`}</span></output><IconButton label="More" className="bg-panel" disabled={value >= max} onClick={() => onChange(value + 1)}><Plus /></IconButton></div>;

export function PlanSheet({ destination, onClose }: { destination: Place; onClose(): void }) {
  const user = useUser(), nav = useNavigate(), a = useAction();
  const [origin, setOrigin] = useState<Place | null>(user.home ?? null), [days, setDays] = useState(2), [type, setType] = useState<JourneyType>('round'), [pref, setPref] = useState<RoutePref>(user.routePref ?? 'balanced'), [avoid, setAvoid] = useState(false), [date, setDate] = useState(''), [budget, setBudget] = useState(''), [going, setGoing] = useState(goingBy()), ride = going.way === 'ride';
  const go = () => a.run('plan', async () => { const t = await api.post<Trip>('/trips', { origin, destination, days, type: ride ? type : 'round', access: toAccess(going), ...toFares(going), routePref: pref, avoidHighways: avoid, startDate: date || undefined, budget: Number(budget) || undefined, tags: user.tags }); nav(`/trips/${t.id}`); });
  return <Sheet title={`Plan ${destination.name}`} onClose={onClose}>
    {a.busy ? <RoadLoader label="Checking real roads. This takes a few seconds." /> : <div className="space-y-6">
      <div><p className="mb-1.5 text-sm font-medium text-dust">Starting from</p><PlacePicker value={origin} onChange={setOrigin} /></div>
      <div><p className="mb-1.5 text-sm font-medium text-dust">How long</p><Stepper value={days} onChange={setDays} unit="day" /></div>
      <GettingThere origin={origin} destination={destination} days={days} startDate={date} value={going} onChange={setGoing} />
      {ride && <Choice label="Journey" options={TYPES} value={type} onChange={setType} />}<Choice label="Route" options={PREFS} value={pref} onChange={setPref} />
      <button type="button" role="switch" aria-checked={avoid} className="flex min-h-11 items-center gap-3" onClick={() => setAvoid(!avoid)}><Tick on={avoid} />Avoid highways where possible</button>
      <Field label="Start date (optional)" hint="Adds sunset times and, close to the date, the forecast."><input type="date" min={today()} className="field" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label="Budget for the trip in ₹ (optional)"><input className="field" inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/\D/g, ''))} /></Field>
      <ErrorNote>{a.error}</ErrorNote><Button className="w-full" disabled={!origin} onClick={() => void go()}>{ride ? 'Plan this ride' : 'Plan this trip'}</Button>
    </div>}
  </Sheet>;
}
