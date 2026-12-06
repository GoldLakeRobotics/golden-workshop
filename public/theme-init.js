// Applies the theme before first paint. Mirrors src/app/theme.ts. External so the page needs no inline script.
try {
  const t = localStorage.getItem('golden-workshop:theme')
  if (t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches))
    document.documentElement.classList.add('dark')
} catch {
  // Storage unavailable: keep the default.
}
