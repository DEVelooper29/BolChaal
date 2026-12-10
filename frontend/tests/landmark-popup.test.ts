// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createLandmarkPopupContent, formatLandmarkCategory } from '@/lib/map/landmarkPopup';
import type { RouteLandmark } from '@/types';

const landmark: RouteLandmark = {
  id: 'node:1', osmId: '1', osmType: 'node', name: 'Mahalakshmi Enterprises',
  aliases: [], category: 'wholesale', latitude: 12.9, longitude: 77.7,
  source: 'openstreetmap', distanceFromRoute: 5, distanceAlongRoute: 40,
  routeProgress: .1, side: 'near route',
};

describe('landmark popup card', () => {
  it('shows the name and formatted category with an accessible decorative icon', () => {
    const card = createLandmarkPopupContent(landmark);
    expect(card.querySelector('h3')?.textContent).toBe(landmark.name);
    expect(card.querySelector('.landmark-popup-category')?.textContent).toBe('Wholesale');
    expect(card.querySelector('svg')).not.toBeNull();
    expect(card.querySelector('.landmark-popup-icon')?.getAttribute('aria-hidden')).toBe('true');
    expect(card.querySelector('.landmark-popup-aliases')).toBeNull();
  });

  it('renders untrusted names and aliases as plain text', () => {
    const card = createLandmarkPopupContent({ ...landmark, name: '<img src=x>', aliases: ['<script>bad</script>'] });
    expect(card.querySelector('h3')?.textContent).toBe('<img src=x>');
    expect(card.querySelector('.landmark-popup-alias-values')?.textContent).toBe('<script>bad</script>');
    expect(card.querySelector('img, script')).toBeNull();
  });

  it('formats category labels and omits redundant aliases', () => {
    expect(formatLandmarkCategory('fast_food')).toBe('Fast food');
    expect(formatLandmarkCategory(null)).toBe('Landmark');
    const card = createLandmarkPopupContent({ ...landmark, aliases: [landmark.name, '', 'Local shop', 'Local shop'] });
    expect(card.querySelector('.landmark-popup-alias-values')?.textContent).toBe('Local shop');
  });

  it('uses the supplied Hindi display name while keeping aliases as plain text', () => {
    const card = createLandmarkPopupContent({
      ...landmark,
      displayName: 'महालक्ष्मी एंटरप्राइजेज',
      displayAliases: ['महाबलिपुरम रोड'],
    } as RouteLandmark);
    expect(card.querySelector('h3')?.textContent).toBe('महालक्ष्मी एंटरप्राइजेज');
    expect(card.querySelector('.landmark-popup-alias-values')?.textContent).toBe('महाबलिपुरम रोड');
  });

});
