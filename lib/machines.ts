// Stroje v telefonu: data jsou ve společném jádru, tady jen upozornění
// (servis, čerpací stanice) přes nativní modul.
import DochazkaNative from '../modules/dochazka-native/src/DochazkaNative';
import { getInternalValue, setInternalValue } from './db';
import { toIsoDate } from './format';
import { COUNTER_LABEL, itemStatus, listMachines, listServiceItems, machineCounter } from '../packages/core/machines';
import { setStationaryStopHandler } from './tripTracking';

export * from '../packages/core/machines';

// --- upozornění: servis a čerpací stanice ---

// Servis: 1× pro každý práh (první / druhé upozornění / po termínu) a
// každé provedení (klíč obsahuje datum posledního servisu).
export async function evaluateServiceNotifications(): Promise<void> {
  for (const m of await listMachines()) {
    const info = await machineCounter(m);
    for (const item of await listServiceItems(m.id)) {
      const st = itemStatus(item, info);
      if (!st.threshold) continue;
      const key = `svc.${item.id}.${item.lastDoneDate ?? ''}.${item.lastDoneValue ?? ''}.${st.threshold}`;
      if ((await getInternalValue(key)) !== null) continue;
      const unit = COUNTER_LABEL[m.counterUnit];
      const what =
        st.threshold === 'due'
          ? 'je po termínu'
          : st.remainingValue !== null && unit
            ? `zbývá ${Math.round(st.remainingValue)} ${unit}${st.estimatedWorkdays !== null ? ` (≈ ${st.estimatedWorkdays} prac. dní)` : ''}`
            : `zbývá ${st.remainingDays} dní`;
      try {
        DochazkaNative.scheduleNotification(`svc|${item.id}|${st.threshold}`, `Servis ${m.name}: ${item.name}`, what, 0, [], JSON.stringify({ kind: 'machine', date: toIsoDate(new Date()), machineId: m.id }));
        await setInternalValue(key, new Date().toISOString());
      } catch {
        // nativní modul chybí
      }
    }
  }
}

// Stání 5 min při jízdě u čerpací stanice -> "Tankoval jsi? Zapsat".
setStationaryStopHandler(async (latitude, longitude, atMs) => {
  const name = await DochazkaNative.nearbyGasStation(latitude, longitude, 80).catch(() => '');
  if (!name) return;
  DochazkaNative.scheduleNotification(
    `fuel|${atMs}`,
    'Tankoval jsi?',
    `${name} - zapsat tankování`,
    0,
    [{ id: 'fuel', title: 'Zapsat tankování', foreground: true }],
    JSON.stringify({ kind: 'fuel', date: toIsoDate(new Date(atMs)), latitude, longitude, at: new Date(atMs).toISOString(), station: name })
  );
});
