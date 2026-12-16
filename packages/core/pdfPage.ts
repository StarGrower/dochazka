// Rozměry stránky pro tisk HTML -> PDF (expo-print) a úprava HTML před
// tiskem. Bez nativních závislostí - používá i scripts/pdf-check.
//
// JAK TISKNE iOS (příčina zmenšené faktury): WebKit při tisku rozloží
// stránku na šířku aspoň 1,25 × papír a výsledek zmenší zpět (× 0,8). Je-li
// obsah širší, rozloží ho na jeho skutečnou šířku a zmenší přesně na papír.
// Pevná stránka proto musí mít PLNOU šířku (faktura 794 px -> 595 b.) -
// když se předem zmenšila CSS zoomem na 595 px, zmenšila se podruhé a
// skončila na 80 % (476 × 673 b.) vlevo nahoře.
//
// Výkazy (plynulé HTML) se roztáhnou na šířku samy; potřebují jen papír A4
// (výchozí u expo-print je US Letter) a okraje papíru, ať je má i druhá a
// další strana - okraj <body> je jen na začátku první a konci poslední.

export interface PdfPage {
  width: number;
  height: number;
  margins: { top: number; right: number; bottom: number; left: number };
}

const all = (n: number) => ({ top: n, right: n, bottom: n, left: n });

// Stránky skládané v HTML i s okraji (faktura).
export const A4_NO_MARGINS: PdfPage = { width: 595, height: 842, margins: all(0) };
export const A4_REPORT: PdfPage = { width: 595, height: 842, margins: all(28) };
export const A4_LANDSCAPE: PdfPage = { width: 842, height: 595, margins: all(40) };

// Okraje dělá papír -> v HTML se vynulují (náhled na displeji je má dál).
export function printableHtml(html: string, page: PdfPage): string {
  if (page.margins.top === 0) return html;
  return html.replace('</head>', '<style>@page{size:auto;margin:0}html,body{margin:0!important}</style></head>');
}
