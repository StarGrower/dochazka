// Písma faktury jako data: adresy (stejné řezy jako v telefonu).

import b400 from '@fontsource/barlow/files/barlow-latin-400-normal.woff2?inline';
import b600 from '@fontsource/barlow/files/barlow-latin-600-normal.woff2?inline';
import b700 from '@fontsource/barlow/files/barlow-latin-700-normal.woff2?inline';
import e400 from '@fontsource/barlow/files/barlow-latin-ext-400-normal.woff2?inline';
import e600 from '@fontsource/barlow/files/barlow-latin-ext-600-normal.woff2?inline';
import e700 from '@fontsource/barlow/files/barlow-latin-ext-700-normal.woff2?inline';
import c700 from '@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2?inline';
import c800 from '@fontsource/barlow-condensed/files/barlow-condensed-latin-800-normal.woff2?inline';
import ce700 from '@fontsource/barlow-condensed/files/barlow-condensed-latin-ext-700-normal.woff2?inline';
import ce800 from '@fontsource/barlow-condensed/files/barlow-condensed-latin-ext-800-normal.woff2?inline';

export const FONTS: [family: string, weight: number, set: 'latin' | 'latinExt', url: string][] = [
  ['Barlow', 400, 'latin', b400],
  ['Barlow', 400, 'latinExt', e400],
  ['Barlow', 600, 'latin', b600],
  ['Barlow', 600, 'latinExt', e600],
  ['Barlow', 700, 'latin', b700],
  ['Barlow', 700, 'latinExt', e700],
  ['Barlow Condensed', 700, 'latin', c700],
  ['Barlow Condensed', 700, 'latinExt', ce700],
  ['Barlow Condensed', 800, 'latin', c800],
  ['Barlow Condensed', 800, 'latinExt', ce800],
];
