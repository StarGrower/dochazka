// Soubor .dprenos otevřený ze Souborů, Mailu nebo AirDropu: systém předá
// adresu souboru (kopie ve složce appky), appka ji otevře v Načtení.

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return /^file:.*\.dprenos$/i.test(path) ? `/settings/nacteni?soubor=${encodeURIComponent(path)}` : path;
}
