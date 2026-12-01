// Utilidades compartidas por la ventana de control y la de proyección.
'use strict';

const T = window.__TAURI__;
const invoke = T.core.invoke;
const { emitTo, listen } = T.event;

/** Igual que `biblioteca::normalizar` en Rust: minúsculas, sin tildes ni signos. */
function normalizar(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function fmtTiempo(seg) {
  if (!isFinite(seg) || seg < 0) seg = 0;
  const m = Math.floor(seg / 60), s = Math.floor(seg % 60);
  return m + ':' + String(s).padStart(2, '0');
}

const $ = (sel, raiz = document) => raiz.querySelector(sel);

// ---------- Imágenes con memoria controlada ----------
// Se guardan solo los JPG comprimidos (≈80 KB c/u) de las últimas diapositivas.
// Cada imagen se descomprime, se pinta en un <canvas> y se libera de inmediato (bitmap.close()),
// así la memoria no crece aunque se recorran cientos de himnos.

const blobs = new Map();
const MAX_BLOBS = 40;

function obtenerBlob(url) {
  let p = blobs.get(url);
  if (p) {
    blobs.delete(url); // mover al final (más reciente)
    blobs.set(url, p);
    return p;
  }
  p = fetch(url).then((r) => {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.blob();
  });
  p.catch(() => blobs.delete(url));
  blobs.set(url, p);
  if (blobs.size > MAX_BLOBS) blobs.delete(blobs.keys().next().value);
  return p;
}

/** Ajusta el tamaño interno del canvas a su tamaño en pantalla (nitidez en pantallas HiDPI). */
function ajustarCanvas(c) {
  const r = c.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(r.width * dpr));
  const h = Math.max(1, Math.round(r.height * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
}

/**
 * Contexto 2D dibujado por CPU. Medido: el canvas acelerado por GPU guarda una copia de cada
 * imagen dibujada (+340 MB tras 84 diapositivas); por CPU, +3 MB y la misma calidad.
 */
function ctx2d(c) {
  return c.getContext('2d', { willReadFrequently: true });
}

/** Dibuja la imagen completa, centrada y sin recortar. */
function dibujarContain(c, bmp) {
  const ctx = ctx2d(c);
  const s = Math.min(c.width / bmp.width, c.height / bmp.height);
  const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, Math.round((c.width - w) / 2), Math.round((c.height - h) / 2), w, h);
}

/**
 * Descomprime `url`; devuelve el ImageBitmap (quien lo usa debe llamar a close()).
 * Con `ancho`, la imagen se descomprime ya reducida (más rápido y con menos memoria).
 */
async function decodificar(url, ancho) {
  const blob = await obtenerBlob(url);
  return ancho
    ? createImageBitmap(blob, { resizeWidth: ancho, resizeQuality: 'medium' })
    : createImageBitmap(blob);
}

// ---------- Letra generada: texto sobre un fondo, con el estilo de Ajustes ----------

const ESTILO_DEF = {
  fuente: 'Segoe UI',
  negrita: true,
  escala: 100,          // tamaño de letra, en %
  color: '#FFFFFF',
  alinear: 'center',    // 'center' | 'left'
  sombra: true,
  mayusculas: false,
  estrofa: true,        // número de estrofa en la esquina
  // 'incluido' (fondos que trae la app) | 'original' (imagen del himno) | 'color' | 'degradado' | 'imagen' (propia)
  fondo: 'incluido',
  fondoIncluido: 'fondo-1.jpg',
  color1: '#1E2A44',
  color2: '#0B0E14',
  imagen: null,         // ruta de la imagen propia (copiada en la carpeta de la app)
  difuminar: 0,         // % de difuminado de la imagen de fondo
  oscurecer: 30,        // % de oscuridad sobre la imagen de fondo (100 − opacidad)
};

// Fondos incluidos con la app (generados con Higgsfield). Están en ui/fondos/.
const FONDOS_INCLUIDOS = [
  { archivo: 'fondo-1.jpg', nombre: 'Luz celestial' },
  { archivo: 'fondo-2.jpg', nombre: 'Amanecer' },
  { archivo: 'fondo-3.jpg', nombre: 'Ondas esmeralda' },
  { archivo: 'fondo-4.jpg', nombre: 'Violeta' },
];

const FUENTES = ['Segoe UI', 'Bahnschrift', 'Calibri', 'Candara', 'Arial', 'Verdana', 'Trebuchet MS', 'Tahoma',
  'Georgia', 'Cambria', 'Palatino Linotype', 'Book Antiqua', 'Times New Roman'];

// Una sola imagen de fondo descomprimida a la vez (la del himno actual o la propia).
let fondoActual = { src: null, p: null };
function bitmapFondo(src) {
  if (!src) return Promise.resolve(null);
  if (fondoActual.src !== src) {
    const viejo = fondoActual.p;
    fondoActual = { src, p: decodificar(src, 1920).catch(() => null) };
    // Se libera un momento después, por si algún dibujo todavía la está usando.
    if (viejo) setTimeout(() => viejo.then((b) => b && b.close()), 2000);
  }
  return fondoActual.p;
}

// El fondo ya preparado (difuminado y oscurecido) se guarda por tamaño: así cambiar de
// diapositiva solo dibuja el texto encima.
const capasFondo = new Map();
function capaFondo(W, H, est, bmp, src) {
  const clave = [W, H, est.fondo, est.color1, est.color2, est.oscurecer, est.difuminar, bmp ? src : ''].join('|');
  let cv = capasFondo.get(clave);
  if (cv) { capasFondo.delete(clave); capasFondo.set(clave, cv); return cv; }
  cv = new OffscreenCanvas(W, H);
  const x = cv.getContext('2d', { willReadFrequently: true });
  const conImagen = (est.fondo === 'original' || est.fondo === 'imagen' || est.fondo === 'incluido') && bmp;
  if (conImagen) {
    x.fillStyle = '#000';
    x.fillRect(0, 0, W, H);
    // Difuminado: de 0 a 100 % (100 % ≈ un radio del 5 % del ancho).
    const radio = Math.round(W * (est.difuminar || 0) / 100 * 0.05);
    const difuminar = radio > 0;
    // Cubrir todo (recortando lo que sobre); un poco más grande si se difumina, para que no se vean bordes.
    const s = Math.max(W / bmp.width, H / bmp.height) * (difuminar ? 1.12 : 1);
    const w = bmp.width * s, h = bmp.height * s;
    if (difuminar) x.filter = `blur(${radio}px)`;
    x.imageSmoothingQuality = 'high';
    x.drawImage(bmp, (W - w) / 2, (H - h) / 2, w, h);
    x.filter = 'none';
    x.fillStyle = `rgba(0,0,0,${(est.oscurecer ?? 50) / 100})`;
    x.fillRect(0, 0, W, H);
  } else if (est.fondo === 'degradado') {
    const g = x.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, est.color1);
    g.addColorStop(1, est.color2);
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
  } else {
    x.fillStyle = est.fondo === 'color' ? est.color1 : '#000';
    x.fillRect(0, 0, W, H);
  }
  capasFondo.set(clave, cv);
  if (capasFondo.size > 4) capasFondo.delete(capasFondo.keys().next().value);
  return cv;
}

/** Parte un texto en renglones que quepan en `maxW` con la fuente actual de `ctx`. */
function partirRenglones(ctx, texto, maxW) {
  const res = [];
  let linea = '';
  for (const p of texto.split(/\s+/)) {
    const prueba = linea ? linea + ' ' + p : p;
    if (linea && ctx.measureText(prueba).width > maxW) { res.push(linea); linea = p; } else linea = prueba;
  }
  if (linea) res.push(linea);
  return res;
}

/**
 * Dibuja una diapositiva de letra generada.
 * d = { esTitulo, numero, titulo, ref, lineas: [..], estrofa, fondoSrc }
 * bmp = imagen de fondo ya descomprimida (o null).
 */
function dibujarTexto(c, d, est, bmp) {
  const W = c.width, H = c.height;
  const ctx = ctx2d(c);
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(capaFondo(W, H, est, bmp, d.fondoSrc), 0, 0);

  const fam = `"${est.fuente}", "Segoe UI", sans-serif`;
  const peso = est.negrita ? 700 : 400;
  const fuente = (px, p = peso, cursiva = false) => `${cursiva ? 'italic ' : ''}${p} ${Math.max(1, px)}px ${fam}`;
  const may = (s) => (est.mayusculas ? s.toLocaleUpperCase('es') : s);
  const izq = est.alinear === 'left';
  const maxW = W * (izq ? 0.84 : 0.88), maxH = H * 0.82;
  const esc = (est.escala || 100) / 100;

  // Bloques de texto: { t, f (tamaño relativo), p (peso), i (cursiva), a (opacidad) }
  let fs = H * (d.esTitulo ? 0.105 : 0.074) * esc;
  let bloques;
  if (d.esTitulo) {
    ctx.font = fuente(fs);
    bloques = [{ t: String(d.numero), f: 0.85, p: 700, a: 0.8 }];
    for (const r of partirRenglones(ctx, may(d.titulo || ''), maxW)) bloques.push({ t: r, f: 1 });
    if (d.ref) bloques.push({ t: d.ref, f: 0.42, p: 400, i: true, a: 0.85, sep: 0.5 });
  } else {
    bloques = (d.lineas || []).map((t) => ({ t: may(t), f: 1 }));
  }
  if (!bloques.length) return;

  // Ajustar el tamaño para que todo quepa (nunca más grande de lo elegido).
  const alto = (b) => b.f * 1.32 + (b.sep || 0);
  let ancho = 0, total = 0;
  for (const b of bloques) {
    ctx.font = fuente(fs * b.f, b.p ?? peso, b.i);
    ancho = Math.max(ancho, ctx.measureText(b.t).width);
    total += fs * alto(b);
  }
  const k = Math.min(1, maxW / Math.max(1, ancho), maxH / Math.max(1, total));
  fs *= k;
  total *= k;

  ctx.save();
  ctx.fillStyle = est.color;
  ctx.textAlign = izq ? 'left' : 'center';
  ctx.textBaseline = 'middle';
  if (est.sombra) {
    ctx.shadowColor = 'rgba(0,0,0,.8)';
    ctx.shadowBlur = fs * 0.14;
    ctx.shadowOffsetX = ctx.shadowOffsetY = fs * 0.05;
  }
  const x = izq ? (W - maxW) / 2 : W / 2;
  let y = (H - total) / 2;
  for (const b of bloques) {
    const h = fs * alto(b);
    ctx.globalAlpha = b.a ?? 1;
    ctx.font = fuente(fs * b.f, b.p ?? peso, b.i);
    ctx.fillText(b.t, x, y + (b.sep ? fs * b.sep : 0) + (h - (b.sep ? fs * b.sep : 0)) / 2);
    y += h;
  }
  if (d.estrofa && !d.esTitulo) {
    ctx.globalAlpha = 0.7;
    ctx.textAlign = 'left';
    ctx.font = fuente(Math.min(fs * 0.6, H * 0.05), 700);
    ctx.fillText(d.estrofa, W * 0.035, H * 0.07);
  }
  ctx.restore();
}

/** Dibuja la diapositiva `d` (letra generada) con su fondo; devuelve una promesa. */
async function pintarTexto(c, d, est) {
  const bmp = await bitmapFondo(d.fondoSrc);
  try { dibujarTexto(c, d, est, bmp); } catch (e) { console.error(e); }
}
