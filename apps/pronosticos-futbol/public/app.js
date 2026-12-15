// Mejora progresiva: recordatorio de tiempo de uso ("reality check") cada 30 minutos.
// El sitio funciona completo sin JavaScript.
(() => {
  const KEY = 'pf_session_start';
  const INTERVAL = 30 * 60 * 1000;
  let start = Number(sessionStorage.getItem(KEY));
  if (!start) { start = Date.now(); sessionStorage.setItem(KEY, String(start)); }
  const box = document.getElementById('reality-check');
  if (!box) return;
  function show() {
    const mins = Math.round((Date.now() - start) / 60000);
    box.textContent = '';
    const p = document.createElement('p');
    p.textContent = `Llevas ${mins} minutos en el sitio. ¿Quieres hacer una pausa?`;
    const link = document.createElement('a');
    link.href = '/juego-responsable';
    link.textContent = 'Opciones de juego responsable';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-secondary';
    btn.textContent = 'Seguir';
    btn.addEventListener('click', () => { box.hidden = true; });
    box.append(p, link, document.createElement('br'), btn);
    box.hidden = false;
  }
  const elapsed = Date.now() - start;
  const first = INTERVAL - (elapsed % INTERVAL);
  setTimeout(() => { show(); setInterval(show, INTERVAL); }, first);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') box.hidden = true; });
})();
