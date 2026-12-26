{
  for (const b of document.querySelectorAll('[data-copy]')) b.addEventListener('click', async () => {
    const t = document.getElementById(b.dataset.copy);
    try { await navigator.clipboard.writeText(t.value) } catch { t.select(); document.execCommand('copy') }
    b.textContent = 'Copied'; setTimeout(() => b.textContent = 'Copy prompt', 1500);
  });
  for (const b of document.querySelectorAll('[data-confirm]')) b.addEventListener('click', e => { if (!confirm(b.dataset.confirm)) e.preventDefault() });
  const o = document.getElementById('other'), r = document.getElementById('amt-other');
  if (o && r) { o.addEventListener('input', () => r.checked = true); r.addEventListener('change', () => o.focus()) }
}
