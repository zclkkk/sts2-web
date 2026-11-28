// Asset resolution: game res:// paths → compressed web assets (see tools/pipeline/assets/catalog.py).
/* eslint-disable @typescript-eslint/no-explicit-any */
export const A = 'assets/';
interface Frame { page: string; x: number; y: number; w: number; h: number; sw: number; sh: number; ox: number; oy: number; pw: number; ph: number }
const frames = new Map<string, Frame>();
const textures = new Map<string, { out: string; w: number; h: number }>();
export let spineIndex: Record<string, any> = {};
/** Skeletons load from content-hashed js/*.bin copies (vite.config.ts): the CDN in front caches .bin but passes .skel through. */
const skels = import.meta.glob<string>('../../../assets/**/*.skel', { query: '?url', import: 'default', eager: true });
/** Assets.add fields for a skeleton path under assets/. The parser is named: the loader otherwise goes by the .skel extension. */
export const skelSrc = (p: string) => ({ src: skels['../../../assets/' + p] ?? A + p, parser: 'spineSkeletonLoader' });

export async function loadAssetIndex() {
  // Imported, not fetched: it ships as a content-hashed js/ chunk, which the CDN in front caches (it passes .json through).
  const man = JSON.parse((await import('../../../assets/manifest.json?raw')).default);
  for (const t of man.textures) if (!t.error) textures.set(t.src, { out: t.out, w: t.w, h: t.h });
  await Promise.all(man.atlases.flatMap((a: any) => Array.from({ length: a.pages }, async (_, i) => {
    const j = await (await fetch(`${A}atlases/${a.name}-${i}.json`)).json();
    for (const [k, f] of Object.entries<any>(j.frames)) {
      frames.set(`${a.name}/${k}`, { page: A + 'atlases/' + j.meta.image, x: f.frame.x, y: f.frame.y, w: f.frame.w, h: f.frame.h, sw: f.sourceSize.w, sh: f.sourceSize.h, ox: f.spriteSourceSize.x, oy: f.spriteSourceSize.y, pw: j.meta.size.w, ph: j.meta.size.h });
    }
  })));
  try { spineIndex = await (await fetch(A + 'spine-index.json')).json(); } catch { spineIndex = {}; }
}

/** All packed texture source paths under a prefix (e.g. "images/rooms/overgrowth/"). */
export function listImages(prefix: string): string[] {
  return [...textures.keys()].filter((k) => k.startsWith(prefix)).sort();
}

/** res://images/foo/bar.png or images/foo/bar.png → compressed webp URL */
export function imageUrl(res: string | null | undefined): string | null {
  if (!res) return null;
  const p = res.replace(/^res:\/\//, '');
  const t = textures.get(p);
  return t ? A + t.out : null;
}
/** atlases/card_atlas.sprites/ironclad/bash.tres → frame */
export function atlasFrame(res: string | null | undefined, allowMissingArt = true): Frame | null {
  if (!res) return null;
  const m = /atlases\/(\w+)\.sprites\/(.+)\.tres$/.exec(res);
  if (!m) return frames.get(res) ?? null;
  const actual = frameByName(m[1], m[2]);
  if (actual || !allowMissingArt) return actual;
  // AtlasResourceLoader._Load uses shared missing art only after the per-model fallback.
  const missing = m[1] === 'card_atlas' ? 'images/packed/card_portraits/beta' :
    ['potion_atlas', 'potion_outline_atlas'].includes(m[1]) ? 'images/potions/missing_potion' : 'images/powers/missing_power';
  return looseFrame(missing);
}
function looseFrame(path: string): Frame | null {
  const tex = textures.get(path + '.png');
  if (!tex) return null;
  const { w, h } = tex;
  return { page: A + tex.out, x: 0, y: 0, w, h, sw: w, sh: h, ox: 0, oy: 0, pw: w, ph: h };
}
/** AtlasResourceLoader.GetFallbackPath. A loose texture is a single untrimmed frame. */
function fallbackPaths(atlas: string, name: string): string[] {
  switch (atlas) {
    case 'card_atlas': {
      const dir = 'images/packed/card_portraits/';
      const split = name.lastIndexOf('/');
      return split < 0 ? [dir + name] : [dir + name, dir + name.slice(0, split + 1) + 'beta/' + name.slice(split + 1)];
    }
    case 'relic_atlas':
    case 'relic_outline_atlas': return ['images/relics/' + name, 'images/relics/beta/' + name];
    case 'power_atlas': return ['images/powers/' + name, 'images/powers/beta/' + name];
    case 'potion_atlas': return ['images/potions/large/' + name];
    case 'epoch_atlas': return ['images/timeline/epoch_portraits/' + name, 'images/timeline/epoch_portraits/placeholder/' + name];
    default: return [];
  }
}
export function frameByName(atlas: string, name: string): Frame | null {
  const key = `${atlas}/${name}`;
  const packed = frames.get(key);
  if (packed) return packed;
  for (const path of fallbackPaths(atlas, name)) {
    const frame = looseFrame(path);
    if (!frame) continue;
    frames.set(key, frame);
    return frame;
  }
  return null;
}

/** CSS for drawing an atlas frame into a box of width `w` (height follows aspect). Trim margins become padding. */
export function frameStyle(f: Frame | null, w: number, h?: number): Record<string, string> {
  if (!f) return { width: `${w}px`, height: `${h ?? w}px` };
  const sx = w / f.sw;
  const hh = h ?? f.sh * sx;
  const sy = hh / f.sh;
  return {
    width: `${w}px`, height: `${hh}px`,
    boxSizing: 'border-box',
    padding: `${f.oy * sy}px ${(f.sw - f.ox - f.w) * sx}px ${(f.sh - f.oy - f.h) * sy}px ${f.ox * sx}px`,
    backgroundImage: `url(${f.page})`,
    backgroundOrigin: 'content-box',
    backgroundClip: 'content-box',
    backgroundSize: `${f.pw * sx}px ${f.ph * sy}px`,
    backgroundPosition: `${-f.x * sx}px ${-f.y * sy}px`,
    backgroundRepeat: 'no-repeat',
  };
}
/** Image for any game image path (atlas sprite or packed texture). */
export function anyImage(res: string | null | undefined): { url: string } | { frame: Frame } | null {
  const f = atlasFrame(res);
  if (f) return { frame: f };
  const u = imageUrl(res) ?? imageUrl(res?.replace(/\.tres$/, '.png'));
  return u ? { url: u } : null;
}

/** An atlas frame as its own image (data URL) for CSS border-image nine-patches; null until the page has loaded. */
const frameUrls = new Map<Frame, string | null>();
export function frameUrl(f: Frame | null, onReady?: () => void): string | null {
  if (!f) return null;
  if (frameUrls.has(f)) return frameUrls.get(f)!;
  frameUrls.set(f, null);
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = f.sw; c.height = f.sh;
    c.getContext('2d')!.drawImage(img, f.x, f.y, f.w, f.h, f.ox, f.oy, f.w, f.h);
    frameUrls.set(f, c.toDataURL());
    onReady?.();
  };
  img.src = f.page;
  return null;
}
