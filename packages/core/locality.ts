// Názvy obcí: klíč do cache podle souřadnic a popisek "u Tábora". Dohledání
// obce je jen v telefonu (lib/geocode.ts).

export function geocodeKey(latitude: number, longitude: number): string {
  return `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
}

// "u Tábora", "u Plzně", "u Kolína" - 2. pád podle nejčastějších
// koncovek českých obcí. Víceslovné názvy a nejasné koncovky se
// neskloňují ("· Karlovy Vary") - raději správně než legračně.
export function nearLocalityLabel(locality: string): string {
  const name = locality.trim();
  if (name.includes(' ') || name.includes('-')) return name;
  const rules: [RegExp, string][] = [
    [/ice$/, 'ic'],
    [/any$/, 'an'],
    [/ov$/, 'ova'],
    [/ín$/, 'ína'],
    [/ýn$/, 'ýna'],
    [/in$/, 'ina'],
    [/ek$/, 'ku'],
    [/ec$/, 'ce'],
    [/eň$/, 'ně'],
    [/ň$/, 'ně'],
    [/o$/, 'a'],
    [/([kghrdtnbmpvlsz])a$/, '$1y'],
    [/([cjžščřď])a$/, '$1e'],
    [/([bdfhkmnprtvz])$/, '$1a'],
  ];
  for (const [pattern, replacement] of rules) {
    if (pattern.test(name)) return `u ${name.replace(pattern, replacement)}`;
  }
  return name;
}
