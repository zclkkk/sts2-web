// A scene attachment needs the same localized card face as the DOM UI, drawn in Spine's own layer.
import { render } from 'preact';
import { toCanvas } from 'html-to-image';
import { Texture } from 'pixi.js';
import { Card } from './card';

export async function cardTexture(model: any, pile: number): Promise<Texture> {
  const mount = document.createElement('div');
  const host = document.createElement('div');
  // Include the cost orb, shadow and enchantment tab outside the 300 × 422 face.
  mount.style.cssText = 'position:fixed;left:-1000px;top:0;pointer-events:none';
  mount.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:relative;padding:32px;width:max-content';
  mount.appendChild(host);
  document.body.appendChild(mount);
  try {
    render(<Card card={model} width={300} pile={pile} />, host);
    await document.fonts.ready;
    // The exported SVG is a separate document. Carry over the material filters used
    // by this face so the rarity banner and the character's frame keep their colours.
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    defs.style.cssText = 'position:absolute;width:0;height:0';
    for (const layer of Array.from(host.querySelectorAll<HTMLElement>('[style*="filter"]'))) {
      const id = layer.style.filter.match(/url\(["']?#([^"')]+)/)?.[1];
      const filter = id && document.getElementById(id);
      if (filter && !defs.querySelector('#' + CSS.escape(id))) defs.append(filter.cloneNode(true));
    }
    host.appendChild(defs);
    // CSS border images are separate from backgrounds and masks.
    const plaque = host.querySelector<HTMLElement>('.card-plaque-bg');
    const src = plaque?.style.borderImageSource.match(/url\(["']?([^"')]+)/)?.[1];
    if (plaque && src) {
      const image = new Image();
      image.src = src;
      await image.decode();
      const tile = document.createElement('canvas');
      tile.width = image.naturalWidth; tile.height = image.naturalHeight;
      tile.getContext('2d')!.drawImage(image, 0, 0);
      plaque.style.borderImageSource = 'url(' + tile.toDataURL() + ')';
    }
    const canvas = await toCanvas(host, {pixelRatio: 1});
    return Texture.from(canvas);
  } finally {
    render(null, host);
    mount.remove();
  }
}
