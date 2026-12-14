/**
 * Images du jeu (générées via ChatGPT, voir `tools/art/`), chargées depuis `www/img/`.
 * Tant qu'une image manque ou se charge, le rendu dessine sa version de repli :
 * le jeu reste jouable sans aucune image.
 */

const cache = new Map<string, HTMLImageElement | null>();
let onLoad: () => void = () => {};

/** Appelé à chaque image chargée, pour redessiner la carte. */
export function onAssetLoaded(fn: () => void): void {
  onLoad = fn;
}

/** Image prête à dessiner, ou null (absente ou en cours de chargement). */
export function image(path: string): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const hit = cache.get(path);
  if (hit !== undefined) return hit && hit.complete && hit.naturalWidth > 0 ? hit : null;
  const img = new Image();
  cache.set(path, img);
  img.onload = () => onLoad();
  img.onerror = () => cache.set(path, null);
  img.src = 'img/' + path;
  return null;
}
