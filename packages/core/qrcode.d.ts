// Z knihovny se používá jen výpočet čtverečků.
declare module 'qrcode' {
  export function create(text: string, opts: { errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H' }): { modules: { size: number; get(row: number, col: number): number | boolean } };
}
