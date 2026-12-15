// Ventana de proyección: solo muestra lo que envía la ventana de control.
'use strict';

const capas = [$('#a'), $('#b')];
const fondo = $('#fondo');
const velo = $('#velo');
const etiqueta = $('#etiqueta');
let activa = 0;
let actual = null;
let turno = 0;

async function mostrarImagen(src, forzar = false) {
  if (src === actual && !forzar) return;
  actual = src;
  const mio = ++turno;
  if (!src) {
    capas.forEach((c) => c.classList.remove('visible'));
    fondo.classList.remove('visible');
    return;
  }
  let bmp;
  try { bmp = await decodificar(src); } catch (e) { console.error(e); return; }
  if (mio !== turno) { bmp.close(); return; } // llegó otra diapositiva mientras se decodificaba
  const sig = capas[1 - activa];
  ajustarCanvas(sig);
  dibujarContain(sig, bmp);
  ctx2d(fondo).drawImage(bmp, 0, 0, fondo.width, fondo.height);
  bmp.close(); // libera la imagen descomprimida
  sig.classList.add('visible');
  capas[activa].classList.remove('visible');
  activa = 1 - activa;
  fondo.classList.add('visible');
}

// Letra generada: el texto se dibuja aquí, a la resolución de la pantalla de proyección.
let textoActual = null; // JSON de la última diapositiva de texto mostrada
async function mostrarTexto(t, forzar = false) {
  const clave = JSON.stringify(t);
  if (clave === textoActual && !forzar) return;
  textoActual = clave;
  actual = null;
  const mio = ++turno;
  const bmp = await bitmapFondo(t.d.fondoSrc);
  if (mio !== turno) return;
  const sig = capas[1 - activa];
  ajustarCanvas(sig);
  try { dibujarTexto(sig, t.d, t.estilo, bmp); } catch (e) { console.error(e); return; }
  sig.classList.add('visible');
  capas[activa].classList.remove('visible');
  activa = 1 - activa;
  fondo.classList.remove('visible'); // el texto ocupa toda la pantalla: sin relleno a los lados
}

let ultimo = null;
listen('mostrar', ({ payload: p }) => {
  ultimo = p;
  document.body.classList.toggle('fundido', !!p.fundido);
  document.body.classList.toggle('difuminado', p.fondo === 'difuminado');
  velo.className = p.velo || '';
  etiqueta.textContent = p.etiqueta || '';
  if (p.texto) { mostrarTexto(p.texto); return; }
  textoActual = null;
  mostrarImagen(p.src);
  if (p.sig) obtenerBlob(p.sig).catch(() => {});
});

// Si cambia el tamaño (otra pantalla, otra resolución), se vuelve a pintar nítido.
let tRedibujo = 0;
window.addEventListener('resize', () => {
  clearTimeout(tRedibujo);
  tRedibujo = setTimeout(() => {
    if (ultimo && ultimo.texto) mostrarTexto(ultimo.texto, true);
    else mostrarImagen(actual, true);
  }, 120);
});

// Las teclas pulsadas aquí las maneja la ventana de control.
document.addEventListener('keydown', (e) => {
  e.preventDefault();
  emitTo('main', 'tecla', { key: e.key, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey }).catch(() => {});
});
// Clic izquierdo = siguiente diapositiva; clic derecho = anterior (fuera de la barra de controles).
document.addEventListener('mousedown', (e) => {
  if (e.target.closest('#ctl, #ctl-cab, #fin')) return;
  const key = e.button === 2 ? 'ArrowLeft' : 'ArrowRight';
  emitTo('main', 'tecla', { key }).catch(() => {});
});
document.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- Controles en «pantalla grande» (como YouTube en pantalla completa) ----------
// Solo cuando la proyección cubre la pantalla de control. Aparecen con el cursor al mover
// el ratón y se ocultan solos tras unos segundos sin moverlo.
const ctl = $('#ctl');
const ctlCab = $('#ctl-cab');
const linea = $('#linea');
const vol = $('#vol');
let ctlActivo = false;
let sobreCtl = false;
let tCtl = 0;

function mostrarCtl() {
  if (!ctlActivo) return;
  document.body.classList.add('con-ctl');
  clearTimeout(tCtl);
  tCtl = setTimeout(ocultarCtl, 2800);
}
function ocultarCtl() {
  clearTimeout(tCtl);
  if (sobreCtl && ctlActivo) { tCtl = setTimeout(ocultarCtl, 2800); return; }
  document.body.classList.remove('con-ctl');
}
function accion(a, v) { emitTo('main', 'ctl', { a, v }).catch(() => {}); }
function iconoCtl(b, n) { b.querySelector('use').setAttribute('href', '#i-' + n); }

listen('ctl-estado', ({ payload: e }) => {
  ctlActivo = !!e.activo;
  if (!ctlActivo) { sobreCtl = false; ocultarCtl(); return; }
  const play = $('#b-play');
  play.disabled = !e.conAudio;
  iconoCtl(play, e.sonando ? 'pause' : 'play');
  play.title = e.sonando ? 'Pausa (Espacio)' : 'Reproducir (Espacio)';
  iconoCtl($('#b-mute'), e.mudo ? 'mute' : 'volume');
  if (document.activeElement !== vol) vol.value = e.vol;
  $('#relleno').style.width = e.frac * 100 + '%';
  $('#punto').style.left = e.frac * 100 + '%';
  $('#tiempo').textContent = e.tiempo || '';
  $('#diapo').textContent = e.diapo || '';
  ctlCab.textContent = e.titulo || '';
  if (e.fin) mostrarCtl(); // al terminar el himno
});

document.addEventListener('mousemove', mostrarCtl);
for (const zona of [ctl, ctlCab]) {
  zona.addEventListener('pointerenter', () => { sobreCtl = true; });
  zona.addEventListener('pointerleave', () => { sobreCtl = false; mostrarCtl(); });
}
ctl.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-a]');
  if (b) { accion(b.dataset.a); b.blur(); }
});
vol.addEventListener('input', () => accion('vol', +vol.value));
vol.addEventListener('pointerup', () => vol.blur());

function fracLinea(e) {
  const r = linea.getBoundingClientRect();
  return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
}
linea.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  linea.setPointerCapture(e.pointerId);
  accion('ir', fracLinea(e));
  const mover = (ev) => accion('ir', fracLinea(ev));
  linea.addEventListener('pointermove', mover);
  linea.addEventListener('lostpointercapture', () => linea.removeEventListener('pointermove', mover), { once: true });
});

// ---------- Final del himno: sugerencias (en cualquier pantalla de proyección) ----------
// Clic en una tarjeta = reproducir ese himno; clic derecho = agregar a la lista;
// clic fuera de las tarjetas = quitar las sugerencias y ver la diapositiva.
const fin = $('#fin');
const finGrilla = $('#fin-grilla');
listen('fin', ({ payload: f }) => {
  if (!f || !f.items || !f.items.length) { fin.hidden = true; finGrilla.replaceChildren(); return; }
  $('#fin-titulo').textContent = f.titulo || 'Sugerencias';
  finGrilla.replaceChildren(...f.items.map((it) => {
    const b = document.createElement('button');
    b.dataset.n = it.n;
    b.title = it.titulo + ' (clic derecho: agregar a la lista)';
    const mini = document.createElement('span');
    mini.className = 'mini';
    if (it.img) { const img = document.createElement('img'); img.src = it.img; img.alt = ''; mini.append(img); }
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = it.n;
    mini.append(num);
    const tit = document.createElement('span');
    tit.className = 'tit';
    tit.textContent = it.titulo;
    b.append(mini, tit);
    return b;
  }));
  fin.hidden = false;
});
fin.addEventListener('click', (e) => {
  const b = e.target.closest('[data-n]');
  accion(b ? 'abrir' : 'cerrar-fin', b ? +b.dataset.n : undefined);
});
fin.addEventListener('contextmenu', (e) => {
  const b = e.target.closest('[data-n]');
  if (b) accion('agregar', +b.dataset.n);
});

// Mostrar la ventana solo cuando ya está pintada de negro (sin destello blanco).
(async () => {
  const w = T.window.getCurrentWindow();
  await w.show();
  emitTo('main', 'proyeccion-lista', null).catch(() => {});
})();
