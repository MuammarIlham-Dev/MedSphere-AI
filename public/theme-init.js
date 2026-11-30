(() => {
  try {
    const stored = window.localStorage.getItem('medsphere-theme');
    const override = stored === 'light' || stored === 'dark' ? stored : null;
    const prefersDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const resolved = override ?? (prefersDark ? 'dark' : 'light');
    document.documentElement.classList.toggle('dark', resolved === 'dark');
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', override ?? 'light dark');
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
})();
