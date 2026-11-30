import { describe, it, expect, beforeEach } from 'vitest';
import { applyDocumentLocale, setGlobalLocale, translate } from './i18n';

describe('i18n', () => {
  beforeEach(() => {
    localStorage.clear();
    setGlobalLocale('en');
  });

  it('translates keys across English, Bengali, and Arabic and falls back gracefully', () => {
    expect(translate('en', 'nav.dashboard')).toBe('Dashboard');
    expect(translate('bn', 'nav.dashboard')).toBe('ড্যাশবোর্ড');
    expect(translate('ar', 'nav.dashboard')).toBe('لوحة التحكم');
    expect(translate('bn', 'unknown.key', 'Fallback')).toBe('Fallback');
  });

  it('updates document lang and RTL direction for Arabic', () => {
    setGlobalLocale('ar');
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(localStorage.getItem('medsphere_locale')).toBe('ar');

    applyDocumentLocale('bn');
    expect(document.documentElement.lang).toBe('bn');
    expect(document.documentElement.dir).toBe('ltr');
  });
});
