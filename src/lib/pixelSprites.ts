import type { Side } from '../shared/types.ts';

export type PieceType = 'k' | 'q' | 'r' | 'b' | 'n' | 'p';

// Each matrix is strictly 16x16 pixels:
// . = transparent
// o = outline (#000000)
// m = primary body fill
// s = secondary shade
// h = highlight rim
// a = bright PICO-8 accent
const PIECE_MATRICES: Record<PieceType, string[]> = {
  p: [
    '................',
    '................',
    '......oooo......',
    '.....ohmmmo.....',
    '.....ommmso.....',
    '.....ommsoo.....',
    '......oooo......',
    '.....ohmmso.....',
    '......omso......',
    '.....ohmmso.....',
    '.....ommmso.....',
    '....ohmmmmso....',
    '...ohmmmmmsoo...',
    '...osssssssso...',
    '...oooooooooo...',
    '................',
  ],
  r: [
    '................',
    '..ooo..oo..ooo..',
    '..omo.ommo.omo..',
    '..ohoommmmooho..',
    '..ohmmmmmmmmso..',
    '..osssssssssso..',
    '...oooooooooo...',
    '...ohmmmmmmso...',
    '....ohmmmmso....',
    '....ohmmmmso....',
    '....ommmmsso....',
    '...ohmmmmmmso...',
    '..ohmmmmmmmmso..',
    '..osssssssssso..',
    '..oooooooooooo..',
    '................',
  ],
  n: [
    '................',
    '.....ooo........',
    '....ohmmoo......',
    '...ohmmammoo....',
    '..ohmmhmmmmoo...',
    '..omoohmmmmmso..',
    '.ohmmmmmmmmmso..',
    '.ossssommmmmso..',
    '..ooo..ohmmmso..',
    '......ohmmmmso..',
    '.....ohmmmmmso..',
    '....ohmmmmmmso..',
    '...ohmmmmmmmso..',
    '..osssssssssso..',
    '..oooooooooooo..',
    '................',
  ],
  b: [
    '................',
    '.......oo.......',
    '......ohao......',
    '.......oo.......',
    '.....ohmmso.....',
    '....ohmmhmso....',
    '...ohmmsoomso...',
    '...ommsoo.oso...',
    '....ommmmsso....',
    '.....ohmmso.....',
    '....ohmmmmso....',
    '....ommmmsso....',
    '...ohmmmmmmso...',
    '..osssssssssso..',
    '..oooooooooooo..',
    '................',
  ],
  q: [
    '................',
    '..o...o..o...o..',
    '.oao.oaooao.oao.',
    '..o...o..o...o..',
    '..oh..ommo..so..',
    '..omoommmmooso..',
    '..ohmmmmmmmmso..',
    '...ohmammamso...',
    '...ohmmmmmmso...',
    '....ohmmmmso....',
    '....ommmmsso....',
    '...ohmmmmmmso...',
    '..ohmmmmmmmmso..',
    '..osssssssssso..',
    '..oooooooooooo..',
    '................',
  ],
  k: [
    '................',
    '.......oo.......',
    '......oaao......',
    '.....oaaaao.....',
    '......oaao......',
    '...ooo.oo.ooo...',
    '..ohmmmoommmso..',
    '.ohmmmhmmmammso.',
    '.ohmmmmmmmmmmso.',
    '..osssssssssso..',
    '...ohmmmmmmso...',
    '....ohmmmmso....',
    '...ohmmmmmmso...',
    '..osssssssssso..',
    '..oooooooooooo..',
    '................',
  ],
};

const PALETTES: Record<Side, Record<string, string>> = {
  w: {
    o: '#000000',
    m: '#FFF1E8',
    s: '#C2C3C7',
    h: '#FFFFFF',
    a: '#FFEC27',
  },
  b: {
    o: '#000000',
    m: '#1D2B53',
    s: '#111936',
    h: '#29ADFF',
    a: '#FF77A8',
  },
};

export type SpriteKey = `${Side}_${PieceType}`;

let cachedCanvases: Record<SpriteKey, HTMLCanvasElement> | null = null;
let cachedDataUrls: Record<SpriteKey, string> | null = null;

function buildSpriteCanvas(side: Side, type: PieceType): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const matrix = PIECE_MATRICES[type];
  const palette = PALETTES[side];

  for (let y = 0; y < 16; y += 1) {
    const row = matrix[y];
    for (let x = 0; x < 16; x += 1) {
      const ch = row[x];
      if (ch === '.') continue;
      const color = palette[ch];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  return canvas;
}

export function getSpriteCache(): Record<SpriteKey, HTMLCanvasElement> {
  if (cachedCanvases) return cachedCanvases;
  const sides: Side[] = ['w', 'b'];
  const types: PieceType[] = ['k', 'q', 'r', 'b', 'n', 'p'];
  const map = {} as Record<SpriteKey, HTMLCanvasElement>;
  for (const s of sides) {
    for (const t of types) {
      map[`${s}_${t}`] = buildSpriteCanvas(s, t);
    }
  }
  cachedCanvases = map;
  return map;
}

export function getSpriteDataUrl(side: Side, type: PieceType): string {
  if (!cachedDataUrls) {
    cachedDataUrls = {} as Record<SpriteKey, string>;
    const cache = getSpriteCache();
    for (const key of Object.keys(cache) as SpriteKey[]) {
      cachedDataUrls[key] = cache[key].toDataURL('image/png');
    }
  }
  return cachedDataUrls[`${side}_${type}`];
}
