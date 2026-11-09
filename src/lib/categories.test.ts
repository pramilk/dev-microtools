import { describe, it, expect } from 'vitest';
import { CATEGORIES, CATEGORY_SLUGS, CATEGORY_INTROS, CATEGORY_HEADLINES, categoryFromSlug } from './categories';

describe('categories', () => {
  it('has no duplicate categories', () => {
    expect(new Set(CATEGORIES).size).toBe(CATEGORIES.length);
  });

  it('gives every category a slug, an intro and a headline — and nothing extra', () => {
    for (const map of [CATEGORY_SLUGS, CATEGORY_INTROS, CATEGORY_HEADLINES]) {
      expect(Object.keys(map).sort()).toEqual([...CATEGORIES].sort());
    }
  });

  it('uses unique, URL-safe slugs', () => {
    const slugs = Object.values(CATEGORY_SLUGS);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const slug of slugs) expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });

  it('round-trips every slug back to its category, and rejects unknown ones', () => {
    for (const category of CATEGORIES) expect(categoryFromSlug(CATEGORY_SLUGS[category])).toBe(category);
    expect(categoryFromSlug('nope')).toBeUndefined();
  });

  it('writes a genuine intro and a distinct headline for each category, not a template', () => {
    for (const category of CATEGORIES) expect(CATEGORY_INTROS[category].length).toBeGreaterThan(120);
    const headlines = Object.values(CATEGORY_HEADLINES);
    expect(new Set(headlines).size).toBe(headlines.length);
  });

  it('lists Data right after Format, so the data tools sit beside the formatters', () => {
    expect(CATEGORIES.indexOf('Data')).toBe(CATEGORIES.indexOf('Format') + 1);
    expect(CATEGORY_SLUGS.Data).toBe('data');
  });
});
