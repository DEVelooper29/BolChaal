import type { RouteLandmark } from '@/types';
import type { UiLanguage } from '@/lib/i18n';
import { uiText } from '@/lib/i18n';
import { hindiPlaceName } from '@/lib/placeNames';

const SVG_NS = 'http://www.w3.org/2000/svg';

function categoryPaths(category: string): string[] {
  if (/shop|business|store|wholesale|market|retail|supermarket/.test(category)) {
    return ['M3 9l2-5h14l2 5v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0V9Z', 'M5 14v6h14v-6M10 20v-5h4v5'];
  }
  if (/hospital|pharmacy|clinic|medical/.test(category)) return ['M12 3v18M3 12h18'];
  if (/bus|rail|station|transport/.test(category)) return ['M5 17V6a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v11H5ZM5 10h14M7 17v3m10-3v3M8 14h.01M16 14h.01'];
  if (/restaurant|cafe|food|bakery/.test(category)) return ['M4 3v6a3 3 0 0 0 6 0V3M7 3v18M16 3c-2 3-2 7 0 9h3M19 3v18'];
  return ['M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z', 'M12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'];
}

export function formatLandmarkCategory(category: string | null, language: UiLanguage = 'English'): string {
  const label = (category ?? '').trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (!label) return uiText(language, 'Landmark');
  const normalized = label.toLowerCase();
  return uiText(language, normalized) === normalized
    ? label.charAt(0).toUpperCase() + label.slice(1)
    : uiText(language, normalized);
}

export function createLandmarkPopupContent(landmark: RouteLandmark, language: UiLanguage = 'English'): HTMLElement {
  const card = document.createElement('article');
  card.className = 'landmark-popup-card';

  const header = document.createElement('div');
  header.className = 'landmark-popup-header';
  const icon = document.createElement('div');
  icon.className = 'landmark-popup-icon';
  icon.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const d of categoryPaths((landmark.category ?? '').toLowerCase())) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  icon.append(svg);

  const details = document.createElement('div');
  details.className = 'landmark-popup-details';
  const eyebrow = document.createElement('div');
  eyebrow.className = 'landmark-popup-eyebrow';
  eyebrow.textContent = uiText(language, 'Route landmark');
  const name = document.createElement('h3');
  name.className = 'landmark-popup-name';
  name.textContent = hindiPlaceName(landmark.name, language);
  const category = document.createElement('div');
  category.className = 'landmark-popup-category';
  category.textContent = formatLandmarkCategory(landmark.category, language);
  details.append(eyebrow, name, category);
  header.append(icon, details);
  card.append(header);

  const aliases = landmark.aliases.filter(alias => alias.trim() && alias.trim().toLowerCase() !== landmark.name.trim().toLowerCase());
  if (aliases.length) {
    const section = document.createElement('div');
    section.className = 'landmark-popup-aliases';
    const label = document.createElement('div');
    label.className = 'landmark-popup-alias-label';
    label.textContent = uiText(language, 'Also known as');
    const values = document.createElement('div');
    values.className = 'landmark-popup-alias-values';
    values.textContent = [...new Set(aliases)].map(alias => hindiPlaceName(alias, language)).join(' · ');
    section.append(label, values);
    card.append(section);
  }
  return card;
}
