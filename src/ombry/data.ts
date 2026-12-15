export type StoryKey = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

export interface SheetSource {
  id: number;
  optimised: string;
  original: string;
}

export interface StoryMeta {
  series: string;
  mood: string;
  lines: [string, string, string];
}

export interface PrintSpec {
  id: number; // 1-based index for display
  title: string;
  sheet: number; // -1 for visitor photos
  cell: number; // 0..3
  baseW: number;
  baseH: number;
  baseGap: number;
  keepX: number;
  keepY: number;
  placeholder: string;
  series: string;
  mood: string;
  shot: string;
  work: string;
  noteLines: [string, string, string];
  paperBorder: boolean;
  customUrl?: string;
  isCustom?: boolean;
  aspect?: number; // natural aspect w/h once loaded
}

export interface ThemePalette {
  page: string;
  ink: string;
  muted: string;
  railDot: string;
  paperBorder: string;
  pageRgb: [number, number, number];
  inkRgb: [number, number, number];
  mutedRgb: [number, number, number];
  railDotRgb: [number, number, number];
  paperBorderRgb: [number, number, number];
}

export function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function hexToRgba255(hex: string): [number, number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
}

export const THEMES: Record<'light' | 'dark', ThemePalette> = {
  light: {
    page: '#fcf7fc',
    ink: '#4a1448',
    muted: '#8a6689',
    railDot: '#dccedc',
    paperBorder: '#f5f2f6',
    pageRgb: hexToRgb01('#fcf7fc'),
    inkRgb: hexToRgb01('#4a1448'),
    mutedRgb: hexToRgb01('#8a6689'),
    railDotRgb: hexToRgb01('#dccedc'),
    paperBorderRgb: hexToRgb01('#f5f2f6'),
  },
  dark: {
    page: '#4a1448',
    ink: '#fcf7fc',
    muted: '#a78aa6',
    railDot: '#714670',
    paperBorder: '#f5f2f6',
    pageRgb: hexToRgb01('#4a1448'),
    inkRgb: hexToRgb01('#fcf7fc'),
    mutedRgb: hexToRgb01('#a78aa6'),
    railDotRgb: hexToRgb01('#714670'),
    paperBorderRgb: hexToRgb01('#f5f2f6'),
  },
};

export const PHOTO_SHEETS: SheetSource[] = [
  {
    id: 0,
    optimised:
      'https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261122_104107_4bafcf96-fa68-439e-85bb-af0d6b852e6c.png&w=2336&q=85',
    original:
      'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261122_104107_4bafcf96-fa68-439e-85bb-af0d6b852e6c.png',
  },
  {
    id: 1,
    optimised:
      'https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261122_104106_ea17bea1-c68a-4d63-8805-44540b71f692.png&w=2336&q=85',
    original:
      'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261122_104106_ea17bea1-c68a-4d63-8805-44540b71f692.png',
  },
  {
    id: 2,
    optimised:
      'https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261122_104106_ff428d1d-9435-40f4-a91a-a694b86d7051.png&w=2336&q=85',
    original:
      'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261122_104106_ff428d1d-9435-40f4-a91a-a694b86d7051.png',
  },
  {
    id: 3,
    optimised:
      'https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261122_104106_da9ea015-80a7-4acf-b00c-4140b08fcc00.png&w=2336&q=85',
    original:
      'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20261122_104106_da9ea015-80a7-4acf-b00c-4140b08fcc00.png',
  },
];

export const STORIES: Record<StoryKey, StoryMeta> = {
  A: {
    series: 'Street rain',
    mood: 'Nocturnal',
    lines: [
      'Shot after midnight, in steady rain',
      'with one street lamp to light the face,',
      'and the wet road as a reflector.',
    ],
  },
  B: {
    series: 'Window rain',
    mood: 'Tailored',
    lines: [
      'Seen from the dry side of a window,',
      'where every drop bends the city lights,',
      'and the face is left half found.',
    ],
  },
  C: {
    series: 'Quiet hours',
    mood: 'Profiles',
    lines: [
      'An hour between the last two trams,',
      'spent waiting for a person to turn away',
      'just far enough from the lights.',
    ],
  },
  D: {
    series: 'Night coats',
    mood: 'Wet street',
    lines: [
      'Long wool, high collars, cold hands',
      'photographed slowly on a long walk home',
      'as the shop signs went out late.',
    ],
  },
  E: {
    series: 'River night',
    mood: 'Cine stills',
    lines: [
      'Made along the river after a storm,',
      'on fast film pushed two stops for grain',
      'then printed softly on warm rag.',
    ],
  },
  F: {
    series: 'Empty roads',
    mood: 'Wet street',
    lines: [
      'The city after everyone has gone in',
      'with only the things they have left out',
      'lying in the light of the lamps.',
    ],
  },
};

const RAW_PRINTS: Array<
  [string, number, number, number, number, number, number, number, string, StoryKey, boolean]
> = [
  ['Wool night', 1, 0, 197, 378, 96, 0.5, 0.2, '#33172f', 'D', false],
  ['Clear rain', 0, 0, 293, 438, 62, 0.5, 0.5, '#2b2029', 'A', false],
  ['Glass rain', 0, 1, 222, 333, 16, 0.5, 0.5, '#3c2a45', 'B', false],
  ['Lamp light', 0, 2, 216, 374, 30, 0.5, 0.5, '#4a3d50', 'A', true],
  ['Lilac knot', 0, 3, 233, 370, 74, 0.5, 0.5, '#30212f', 'D', false],
  ['Walks home', 1, 1, 217, 404, 48, 1.0, 0.5, '#3f2a48', 'D', false],
  ['Wet stones', 1, 2, 384, 400, 48, 0.5, 0.75, '#38263b', 'F', false],
  ['Back seats', 1, 3, 336, 360, 48, 0.5, 0.35, '#35293a', 'B', false],
  ['Lilac hood', 2, 0, 376, 432, 48, 0.5, 0.2, '#5b465f', 'A', false],
  ['Stone step', 2, 1, 344, 384, 48, 0.5, 0.75, '#3a2f3d', 'D', false],
  ['Night tram', 2, 3, 392, 416, 48, 0.5, 0.65, '#443448', 'C', true],
  ['Shared sky', 3, 0, 328, 372, 48, 0.5, 0.3, '#392638', 'E', false],
  ['River rail', 3, 1, 368, 420, 48, 0.5, 0.3, '#33283a', 'E', false],
  ['Warm doors', 3, 3, 373, 392, 48, 0.5, 0.2, '#3b2230', 'B', false],
];

export const DEFAULT_PRINTS: PrintSpec[] = RAW_PRINTS.map(
  ([title, sheet, cell, baseW, baseH, baseGap, keepX, keepY, placeholder, storyKey, paperBorder], idx) => {
    const story = STORIES[storyKey];
    return {
      id: idx + 1,
      title,
      sheet,
      cell,
      baseW,
      baseH,
      baseGap,
      keepX,
      keepY,
      placeholder,
      series: story.series,
      mood: story.mood,
      shot: String(2026 - (idx % 3)),
      work: 'Portraits and lighting',
      noteLines: story.lines,
      paperBorder,
      aspect: 2 / 3,
    };
  },
);

export const INITIAL_PRINT_INDEX = 2; // Print 03: Glass rain

export function formatPrintNo(index: number): string {
  return String(index + 1).padStart(2, '0');
}

export function sheetUrlForScreen(sheet: SheetSource, shortSide: number, dpr: number): string {
  const effectiveDpr = Math.min(dpr || 1, 2);
  if (shortSide * effectiveDpr < 820) {
    return sheet.optimised.replace('w=2336', 'w=1400');
  }
  return sheet.optimised;
}
