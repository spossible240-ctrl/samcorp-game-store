import apexHeroImg from '../assets/images/apex_horizon_hero_1796203457146.jpg';
import apexCircuitImg from '../assets/images/apex_horizon_circuit_1796203457149.jpg';
import apexCockpitImg from '../assets/images/apex_horizon_cockpit_1796203455332.jpg';
import orbitalVanguardImg from '../assets/images/game_orbital_vanguard_1796203456644.jpg';
import ironProtocolImg from '../assets/images/game_iron_protocol_1796203457034.jpg';
import veloceRallyImg from '../assets/images/game_veloce_rally_1796203457179.jpg';

const BUNDLED_SRC_ASSETS: Record<string, string> = {
  '/src/assets/images/apex_horizon_hero_1796203457146.jpg': apexHeroImg,
  '/src/assets/images/apex_horizon_circuit_1796203457149.jpg': apexCircuitImg,
  '/src/assets/images/apex_horizon_cockpit_1796203455332.jpg': apexCockpitImg,
  '/src/assets/images/game_orbital_vanguard_1796203456644.jpg': orbitalVanguardImg,
  '/src/assets/images/game_iron_protocol_1796203457034.jpg': ironProtocolImg,
  '/src/assets/images/game_veloce_rally_1796203457179.jpg': veloceRallyImg,
};

export const FLAGSHIP_APEX_ARTWORK = {
  hero: apexHeroImg,
  circuit: apexCircuitImg,
  cockpit: apexCockpitImg,
};

/**
 * Resolves game artwork URLs safely so Vite-bundled key art renders consistently
 * across local Vite dev, static `./dist`, and Cloudflare Workers static assets.
 */
export function resolveGameArtworkSrc(src: string, gameId?: string): string {
  const trimmed = (src || '').trim();
  if (trimmed && BUNDLED_SRC_ASSETS[trimmed]) {
    return BUNDLED_SRC_ASSETS[trimmed];
  }
  if (trimmed) {
    return trimmed;
  }
  if (gameId === 'apex-horizon') return apexHeroImg;
  if (gameId === 'orbital-vanguard') return orbitalVanguardImg;
  if (gameId === 'iron-protocol') return ironProtocolImg;
  if (gameId === 'veloce-rally-26') return veloceRallyImg;
  return '';
}

/**
 * Enriches product gallery thumbnails for flagship titles when high-resolution key art
 * exists in the bundled asset catalog without duplicating existing screenshots.
 */
export function getEnrichedGalleryImages(
  gameId: string,
  heroImage: string,
  coverImage: string,
  screenshots: string[]
): string[] {
  const raw = [...screenshots];
  if (gameId === 'apex-horizon') {
    for (const art of [apexHeroImg, apexCircuitImg, apexCockpitImg]) {
      if (!raw.includes(art)) {
        raw.push(art);
      }
    }
  }
  const deduped: string[] = [];
  for (const item of raw) {
    const resolved = resolveGameArtworkSrc(item, gameId);
    if (resolved && !deduped.includes(resolved)) {
      deduped.push(resolved);
    }
  }
  if (deduped.length === 0) {
    const fallback = resolveGameArtworkSrc(heroImage || coverImage, gameId);
    if (fallback) deduped.push(fallback);
  }
  return deduped;
}
