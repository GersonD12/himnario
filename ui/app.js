// Ventana de control del Himnario.
'use strict';

const CFG_DEF = {
  version: 3,
  carpeta: null,
  modos: {},             // modo elegido por himno: { "245": "cantado" }
  modoDefecto: 'cantado', // al elegir un himno suena de inmediato
  pantalla: null,        // índice de pantalla para proyectar (null = automática)
  volumen: 1,
  fundido: true,
  fondo: 'difuminado',
  etiqueta: false,
  tema: 'oscuro',
  listas: {},            // listas guardadas: { "Sábado 7": [12, 245, 88] }
  lista: [],             // lista actual
  listaAbierta: false,   // panel lateral de la lista visible
  miniaturas: true,      // tira de diapositivas bajo la vista
  anchoIndice: null,     // ancho del índice en px (null = automático)
  presentacion: 'imagenes', // 'imagenes' (originales) | 'texto' (letra generada)
  estilo: { ...ESTILO_DEF }, // estilo de la letra generada
  recientes: [],         // últimos himnos abiertos (el más reciente primero)
};

const S = {
  cfg: { ...CFG_DEF },
  bib: null, base: '', sep: '\\',
  porNumero: new Map(), porTitulo: [],
  himno: null, slide: 0, ultimoAuto: -1,
  modo: 'letra', variante: 0,
  velo: null,
  proyectando: false, misma: false, proyeccionCreada: false,
  orden: 'numero', visibles: [], foco: -1, temaAbierto: null,
  lista: [], listaPos: -1, nombreLista: '',
  num: '', numTimer: 0,
  letras: null,          // letras.json de la carpeta (texto sacado de las diapositivas)
  letrasUsuario: {},     // correcciones hechas a mano: { "245": { ref, d: [...] } }
  plantillas: new Map(), // número de himno → plantilla de plantillas.json ({ imagen, tono })
};

const el = {};
for (const id of ['bienvenida', 'bienvenida-error', 'btn-elegir', 'app', 'buscar', 'btn-ajustes', 'estado-proy',
  'lista-himnos', 'titulo-himno', 'btn-agregar', 'vista', 'vista-lienzo', 'vista-vacia', 'miniaturas',
  'lista', 'lista-vacia', 'listas-guardadas', 'btn-mezclar', 'btn-guardar', 'btn-limpiar', 'form-guardar', 'nombre-lista',
  'btn-play', 'btn-siguiente', 'btn-mute', 'tiempo', 'diapo-num', 'volumen', 'modos',
  'ctl-capa', 'linea', 'linea-relleno', 'linea-marcas', 'linea-punto', 'linea-globo',
  'btn-miniaturas', 'btn-engrane', 'menu', 'menu-principal', 'menu-sub', 'menu-volver', 'menu-sub-titulo', 'menu-opciones',
  'mi-pantalla', 'mi-pantalla-v', 'mi-version', 'mi-version-v', 'mi-negro', 'mi-blanco',
  'mi-letra', 'mi-letra-v', 'mi-personalizar', 'personalizar', 'aj-personalizar', 'es-presentacion', 'es-aviso', 'es-editar',
  'es-galeria', 'es-difuminar', 'es-difuminar-l',
  'btn-proyectar', 'numero-tecleado', 'ajustes', 'aj-carpeta', 'aj-cambiar',
  'aj-fondo', 'aj-fundido', 'aj-etiqueta', 'aj-tema', 'aj-avisos', 'audio', 'aj-incluida',
  'btn-lista', 'cuenta-lista', 'btn-cerrar-lista', 'panel-lista', 'divisor', 'indice',
  'btn-editar-letra', 'aj-presentacion', 'aj-sin-letras', 'aj-estilo', 'aj-muestra',
  'es-fondo', 'es-colores', 'es-color1', 'es-color2', 'es-color2-l', 'es-imagen-fila', 'es-imagen', 'es-imagen-nombre',
  'es-oscurecer-l', 'es-oscurecer', 'es-fuente', 'es-escala', 'es-color', 'es-alinear', 'es-negrita', 'es-sombra',
  'es-mayusculas', 'es-estrofa', 'es-restablecer',
  'editor', 'editor-titulo', 'editor-ref', 'editor-texto', 'editor-muestra', 'editor-aviso',
  'editor-original', 'editor-cancelar', 'editor-guardar', 'marca', 'inicio-titulo', 'inicio-grilla', 'inicio-fondo', 'fin', 'fin-titulo', 'fin-grilla',
  'es-imagen-prev']) {
  el[id.replace(/-(\w)/g, (_, c) => c.toUpperCase())] = document.getElementById(id);
}
const audio = el.audio;

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------------- Configuración ----------------

let tGuardar = 0;
function guardarCfg() {
  clearTimeout(tGuardar);
  tGuardar = setTimeout(() => invoke('config_guardar', { valor: S.cfg }).catch(console.error), 300);
}

function aplicarTema() {
  document.documentElement.dataset.tema = S.cfg.tema;
}

// ---------------- Avisos ----------------

let tAviso = 0;
function aviso(texto) {
  let t = $('#aviso');
  if (!t) { t = document.createElement('div'); t.id = 'aviso'; document.body.append(t); }
  t.textContent = texto;
  t.hidden = false;
  clearTimeout(tAviso);
  tAviso = setTimeout(() => { t.hidden = true; }, 2600);
}

// ---------------- Carga de la biblioteca ----------------

function url(rel) {
  return T.core.convertFileSrc(S.base + S.sep + rel.replaceAll('/', S.sep));
}

function mostrarApp() {
  el.bienvenida.hidden = true;
  el.app.hidden = false;
}

function mostrarBienvenida(error) {
  document.body.classList.remove('cargando');
  el.app.hidden = true;
  el.bienvenida.hidden = false;
  el.bienvenidaError.hidden = !error;
  if (error) el.bienvenidaError.textContent = String(error);
}

async function elegirCarpeta() {
  const c = await invoke('elegir_carpeta');
  if (c) await cargar(c).catch((e) => (S.bib ? aviso(String(e)) : mostrarBienvenida(e)));
}

async function cargar(carpeta) {
  // Las tres lecturas a la vez. Letras y plantillas se piden en la carpeta elegida; si la raíz
  // real resulta ser una subcarpeta, se vuelven a leer ahí.
  const leerTextos = (c) => Promise.all(['letras_leer', 'plantillas_leer']
    .map((cmd) => invoke(cmd, { carpeta: c }).catch(() => null)));
  const anticipo = leerTextos(carpeta);
  const bib = await invoke('cargar_biblioteca', { carpeta });
  const [letras, pl] = await (bib.carpeta === carpeta ? anticipo : leerTextos(bib.carpeta));
  detenerAudio();
  S.bib = bib;
  S.base = bib.carpeta;
  S.sep = bib.carpeta.includes('\\') ? '\\' : '/';
  S.porNumero = new Map(bib.himnos.map((h) => [h.numero, h]));
  S.porTitulo = [...bib.himnos].sort((a, b) => a.clave.localeCompare(b.clave, 'es'));
  S.himno = null;
  S.cfg.carpeta = carpeta;
  S.lista = (S.cfg.lista || []).filter((n) => S.porNumero.has(n));
  guardarCfg();
  S.letras = letras && letras.himnos ? letras.himnos : null;
  invalidarIndiceLetras();
  S.plantillas = leerPlantillas(pl);
  sincronizarPlantillas();

  mostrarApp();
  document.body.classList.remove('cargando');
  renderIndice();
  renderLista();
  renderListasGuardadas();
  renderHimno();
  if (bib.avisos.length) console.warn(bib.avisos);
}

// ---------------- Índice y búsqueda ----------------

function nombreTema(i) {
  return i >= 0 && S.bib.temas[i] ? S.bib.temas[i].nombre : 'Otros';
}

/*
 * Búsqueda. Un número busca por número; un texto busca en el título y, desde 3 letras,
 * también en la letra de todos los himnos (sin importar tildes ni mayúsculas).
 * En la letra cada palabra debe aparecer como inicio de palabra: «sol» encuentra
 * «sol» y «soldado», pero no «consolar».
 */
let indiceLetras = null;
function invalidarIndiceLetras() { indiceLetras = null; }

/** Arma (una vez) el texto normalizado de cada himno para buscar en la letra. */
function armarIndiceLetras() {
  indiceLetras = new Map();
  if (!S.bib) return;
  for (const h of S.bib.himnos) {
    const letra = letraDe(h);
    if (!letra || !letra.d) continue;
    const lineas = [];
    for (const d of letra.d) for (const l of d.l || []) if (l && l.trim()) lineas.push(l.trim());
    if (!lineas.length) continue;
    const norm = lineas.map(normalizar);
    indiceLetras.set(h.numero, { lineas, norm, todo: ' ' + norm.join(' ') + ' ' });
  }
}

const VARIANTES = { a: 'aáàâä', e: 'eéèêë', i: 'iíìîï', o: 'oóòôö', u: 'uúùûü', n: 'nñ', c: 'cç' };
/** Expresión que encuentra las palabras buscadas en el texto original (con tildes). */
function regexPalabras(palabras, alInicio) {
  const alts = palabras
    .map((w) => [...w].map((ch) => (VARIANTES[ch] ? `[${VARIANTES[ch]}]` : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join(''))
    .sort((a, b) => b.length - a.length);
  return new RegExp(`${alInicio ? '(?<![\\p{L}\\p{N}])' : ''}(?:${alts.join('|')})`, 'giu');
}

function resaltar(texto, re) {
  let out = '';
  let i = 0;
  re.lastIndex = 0; // matchAll empieza donde quedó lastIndex
  for (const m of texto.matchAll(re)) {
    if (!m[0]) continue;
    out += esc(texto.slice(i, m.index)) + '<mark>' + esc(m[0]) + '</mark>';
    i = m.index + m[0].length;
  }
  return out + esc(texto.slice(i));
}

/** El renglón de la letra que mejor muestra lo buscado (con el siguiente si hace falta). */
function fragmento(info, palabras, qn, re) {
  let mejor = 0;
  let puntos = -1;
  for (let i = 0; i < info.norm.length; i++) {
    const solo = ' ' + info.norm[i] + ' ';
    const doble = solo + (info.norm[i + 1] || '') + ' ';
    let p = 0;
    for (const w of palabras) p += solo.includes(' ' + w) ? 2 : doble.includes(' ' + w) ? 1 : 0;
    if (doble.includes(' ' + qn)) p += 10;
    if (p > puntos) { puntos = p; mejor = i; }
  }
  let texto = info.lineas[mejor];
  const solo = ' ' + info.norm[mejor] + ' ';
  const sig = ' ' + (info.norm[mejor + 1] || '') + ' ';
  if (palabras.some((w) => !solo.includes(' ' + w) && sig.includes(' ' + w))) texto += ' / ' + info.lineas[mejor + 1];
  // Si lo encontrado queda lejos del inicio, recortar para que se vea.
  re.lastIndex = 0;
  const m = re.exec(texto);
  if (m && m.index > 28) {
    const corte = texto.lastIndexOf(' ', m.index - 12);
    if (corte > 0) texto = '…' + texto.slice(corte + 1);
  }
  return resaltar(texto, re);
}

/** Resultados de la búsqueda: [{h, frag, enLetra}] en el orden dado. */
function buscarHimnos(lista, q) {
  if (!q) return lista.map((h) => ({ h }));
  if (/^\d+$/.test(q)) return lista.filter((h) => String(h.numero).startsWith(q)).map((h) => ({ h }));
  const qn = normalizar(q);
  const palabras = qn.split(' ').filter(Boolean);
  if (!palabras.length) return [];
  const reTitulo = regexPalabras(palabras, false);
  const enTitulo = [];
  const enLetra = [];
  const frase = [];
  const buscarLetra = qn.length >= 3 && (S.letras || Object.keys(S.letrasUsuario).length);
  if (buscarLetra && !indiceLetras) armarIndiceLetras();
  const reLetra = buscarLetra ? regexPalabras(palabras, true) : null;
  for (const h of lista) {
    if (palabras.every((p) => h.clave.includes(p))) { enTitulo.push({ h, tit: resaltar(h.titulo, reTitulo) }); continue; }
    if (!buscarLetra) continue;
    const info = indiceLetras.get(h.numero);
    if (!info || !palabras.every((p) => info.todo.includes(' ' + p))) continue;
    const r = { h, frag: fragmento(info, palabras, qn, reLetra), enLetra: true };
    (info.todo.includes(' ' + qn) ? frase : enLetra).push(r);
  }
  // Primero los títulos; luego la letra, con la frase exacta antes que las palabras sueltas.
  return [...enTitulo, ...frase, ...enLetra];
}

function itemHimno(r) {
  const h = r.h || r;
  const sel = h === S.himno ? ' class="sel"' : '';
  const frag = r.frag ? `<span class="frag">${r.frag}</span>` : '';
  return `<li data-n="${h.numero}"${sel}><span class="num">${h.numero}</span><span class="tit">${r.tit || esc(h.titulo)}${frag}</span></li>`;
}

function renderIndice() {
  if (!S.bib) return;
  const q = el.buscar.value.trim();
  const partes = [];
  const visibles = [];
  if (S.orden === 'tema') {
    // Acordeón: se ven todos los temas; solo el abierto muestra sus himnos.
    // Al buscar, se abren todos los temas que tengan resultados.
    const grupos = new Map();
    for (const r of buscarHimnos(S.bib.himnos, q)) {
      let g = grupos.get(r.h.tema);
      if (!g) grupos.set(r.h.tema, (g = []));
      g.push(r);
    }
    for (const [t, rs] of grupos) {
      const abierto = !!q || S.temaAbierto === t;
      partes.push(`<li class="grupo${abierto ? ' abierto' : ''}" data-g="${t}"><span class="flecha">›</span><span class="tit">${esc(nombreTema(t))}</span><span class="cuenta">${rs.length}</span></li>`);
      if (abierto) for (const r of rs) { partes.push(itemHimno(r)); visibles.push(r.h.numero); }
    }
    if (grupos.size) {
      el.listaHimnos.innerHTML = partes.join('');
      S.visibles = visibles;
      S.foco = -1;
      return;
    }
  } else {
    let separado = false;
    const rs = buscarHimnos(S.orden === 'titulo' ? S.porTitulo : S.bib.himnos, q);
    const nLetra = rs.filter((r) => r.enLetra).length;
    for (const r of rs) {
      if (r.enLetra && !separado) {
        separado = true;
        partes.push(`<li class="seccion">En la letra <span class="cuenta">${nLetra}</span></li>`);
      }
      partes.push(itemHimno(r));
      visibles.push(r.h.numero);
    }
  }
  el.listaHimnos.innerHTML = visibles.length ? partes.join('') : '<li class="vacio">Sin resultados</li>';
  S.visibles = visibles;
  S.foco = -1;
}

function alternarTema(t) {
  const abrir = S.temaAbierto !== t;
  S.temaAbierto = abrir ? t : null;
  const arriba = el.listaHimnos.scrollTop;
  renderIndice();
  el.listaHimnos.scrollTop = arriba;
  if (abrir) el.listaHimnos.querySelector(`li[data-g="${t}"]`)?.scrollIntoView({ block: 'start' });
}

function marcarSeleccion() {
  el.listaHimnos.querySelector('li.sel')?.classList.remove('sel');
  if (!S.himno) return;
  // En «Temas», abrir el tema del himno elegido.
  if (S.orden === 'tema' && !el.buscar.value.trim() && S.temaAbierto !== S.himno.tema) {
    S.temaAbierto = S.himno.tema;
    renderIndice();
  }
  const li = el.listaHimnos.querySelector(`li[data-n="${S.himno.numero}"]`);
  if (li) { li.classList.add('sel'); li.scrollIntoView({ block: 'nearest' }); }
}

function moverFoco(d) {
  if (!S.visibles.length) return;
  S.foco = Math.max(0, Math.min(S.visibles.length - 1, S.foco + d));
  el.listaHimnos.querySelector('li.foco')?.classList.remove('foco');
  const li = el.listaHimnos.querySelector(`li[data-n="${S.visibles[S.foco]}"]`);
  if (li) { li.classList.add('foco'); li.scrollIntoView({ block: 'nearest' }); }
}

function confirmarBusqueda() {
  const q = el.buscar.value.trim();
  let n = S.foco >= 0 ? S.visibles[S.foco] : S.visibles[0];
  if (/^\d+$/.test(q) && S.porNumero.has(+q)) n = +q;
  if (n === undefined) return;
  el.buscar.value = '';
  renderIndice();
  el.buscar.blur();
  abrirYReproducir(n);
}

/**
 * Elegir un himno (clic, Enter o número) lo abre y empieza a sonar de inmediato,
 * salvo en modo «Solo letra». Siempre empieza desde la portada, aunque ya sea el himno
 * actual (antes seguía en la diapositiva donde se había quedado).
 */
function abrirYReproducir(num, opciones = {}) {
  return cargarHimno(num, { ...opciones, reproducir: true });
}

// ---------------- Himno actual ----------------

function modoDisponible(h, modo) {
  if (modo === 'cantado' && !h.cantado.length) modo = h.instrumental.length ? 'instrumental' : 'letra';
  if (modo === 'instrumental' && !h.instrumental.length) modo = h.cantado.length ? 'cantado' : 'letra';
  return modo;
}

function cargarHimno(num, { reproducir: rep = false, desdeLista = false } = {}) {
  if (!S.bib) return false; // todavía cargando
  const h = S.porNumero.get(num);
  if (!h) { aviso(`No existe el himno ${num}`); return false; }
  detenerAudio();
  S.himno = h;
  S.slide = 0;
  S.ultimoAuto = -1;
  S.variante = 0;
  S.modo = modoDisponible(h, S.cfg.modos[num] || S.cfg.modoDefecto);
  if (!desdeLista) S.listaPos = S.lista.indexOf(num);
  S.cfg.recientes = [num, ...(S.cfg.recientes || []).filter((n) => n !== num)].slice(0, 12);
  guardarCfg();
  renderHimno();
  marcarSeleccion();
  marcarListaActual();
  mostrarSlide();
  if (rep) reproducir();
  return true;
}

function slideUrl(i) {
  const h = S.himno;
  return h && h.diapositivas[i] ? url(h.dir + '/' + h.diapositivas[i]) : null;
}

// ---------------- Letra generada ----------------

/** Letra en texto del himno: la corregida a mano o la de letras.json. */
function letraDe(h) {
  if (!h) return null;
  return S.letrasUsuario[h.numero] || (S.letras && S.letras[h.numero]) || null;
}

// ---------------- Plantillas (plantillas.json) ----------------
// En «Imágenes originales», los himnos de una plantilla no usan sus diapositivas: se dibuja su
// letra sobre una imagen que comparten varios himnos, siempre con el mismo diseño.

/** plantillas.json → Map(número → { imagen (URL), tono, velo, foco }). Rangos: "1-21", "30, 32, 40-45". */
function leerPlantillas(json) {
  const m = new Map();
  for (const p of (json && json.plantillas) || []) {
    if (!p || !p.imagen || p.himnos == null) continue;
    const pl = { id: p.id || p.imagen, imagen: url(p.imagen), tono: p.tono === 'oscuro' ? 'oscuro' : 'claro', velo: +p.velo || 1,
      foco: p.foco == null ? 0.5 : Math.min(1, Math.max(0, +p.foco || 0)) };
    for (const parte of String(p.himnos).split(',')) {
      const [a, b] = parte.split('-').map((s) => parseInt(s, 10));
      if (!(a > 0)) continue;
      for (let n = a; n <= (b >= a ? b : a); n++) m.set(n, pl);
    }
  }
  return m;
}

/** Plantilla del himno (solo si tiene letra en texto, que es lo que se dibuja). */
function plantillaDe(h) {
  return (h && S.plantillas.get(h.numero) && letraDe(h)) ? S.plantillas.get(h.numero) : null;
}

/**
 * A un himno de plantilla se le pueden quitar las diapositivas (imágenes): entonces su número de
 * diapositivas sale de la letra. `diapositivas` queda con nombres vacíos, solo para contarlas.
 */
function sincronizarPlantillas() {
  for (const h of S.bib.himnos) {
    const letra = plantillaDe(h) && letraDe(h);
    if (!letra || (h.diapositivas.length && h.diapositivas[0])) continue;
    h.diapositivas = letra.d.map(() => '');
  }
}

/** ¿Se usa la plantilla para el himno? (en «Imágenes originales») */
function modoPlantilla(h = S.himno) {
  return S.cfg.presentacion !== 'texto' && !!plantillaDe(h);
}

/** ¿La diapositiva se dibuja (letra generada o plantilla) en vez de mostrar una imagen? */
function modoTexto(h = S.himno) {
  return (S.cfg.presentacion === 'texto' && !!letraDe(h)) || modoPlantilla(h);
}

/** Imagen propia del himno: su primera diapositiva o, si no tiene, la de su plantilla. */
function imagenDelHimno(h) {
  if (h && h.diapositivas[0]) return url(h.dir + '/' + h.diapositivas[0]);
  return h && S.plantillas.get(h.numero) ? S.plantillas.get(h.numero).imagen : null;
}

function fondoSrcDe(h) {
  const e = S.cfg.estilo;
  if (e.fondo === 'incluido') return 'fondos/' + (e.fondoIncluido || FONDOS_INCLUIDOS[0].archivo);
  if (e.fondo === 'original') return imagenDelHimno(h);
  if (e.fondo === 'imagen' && e.imagen) return T.core.convertFileSrc(e.imagen);
  return null;
}

/**
 * Datos de la diapositiva `i` para dibujarla como texto. Con `conPlantilla`, en «Imágenes
 * originales» lleva la plantilla del himno (las muestras de «Personalizar» la omiten).
 */
function diapoTexto(h, i, letra = letraDe(h), conPlantilla = true) {
  const d = (letra && letra.d && letra.d[i]) || { l: [], e: '' };
  const pl = conPlantilla && modoPlantilla(h) ? plantillaDe(h) : null;
  return {
    esTitulo: i === 0,
    numero: h.numero,
    titulo: h.titulo,
    ref: (letra && letra.ref) || '',
    lineas: d.l || [],
    estrofa: S.cfg.estilo.estrofa ? (d.e || '') : '',
    etiqueta: d.e || '',
    plantilla: pl ? { id: pl.id, tono: pl.tono, velo: pl.velo, foco: pl.foco } : null,
    fondoSrc: pl ? pl.imagen : fondoSrcDe(h),
  };
}

// Las diapositivas de texto se dibujan en 16:9 (como el proyector) y se centran en el lienzo.
let lienzoTexto = null;
async function pintarTextoEn(c, d, aspecto = 16 / 9) {
  const bmp = await bitmapFondo(d.fondoSrc);
  ajustarCanvas(c);
  let w = c.width, h = Math.round(w / aspecto);
  if (h > c.height) { h = c.height; w = Math.round(h * aspecto); }
  if (!lienzoTexto || lienzoTexto.width !== w || lienzoTexto.height !== h) lienzoTexto = new OffscreenCanvas(w, h);
  try { dibujarTexto(lienzoTexto, d, S.cfg.estilo, bmp); } catch (e) { console.error(e); }
  const ctx = ctx2d(c);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(lienzoTexto, Math.round((c.width - w) / 2), Math.round((c.height - h) / 2));
}

function renderHimno() {
  const h = S.himno;
  const texto = modoTexto();
  el.tituloHimno.innerHTML = h ? `<span class="n">${h.numero}</span>${esc(h.titulo)}` : 'Elija un himno';
  el.btnAgregar.disabled = !h;
  el.btnEditarLetra.hidden = !(h && S.cfg.presentacion === 'texto');
  el.miniaturas.classList.toggle('texto', texto);
  const [mw, mh] = texto ? [320, 180] : [240, 180];
  el.miniaturas.innerHTML = h
    ? h.diapositivas.map((_, i) =>
      `<button data-i="${i}" title="Diapositiva ${i + 1}"><canvas width="${mw}" height="${mh}"></canvas><span>${i + 1}</span></button>`).join('')
    : '';
  pintarMiniaturas();
  renderModos();
  if (!h) { renderInicio(); mostrarSlide(); }
  ocultarFin();
}

// ---------------- Sugerencias (como YouTube): al abrir la app y al terminar un himno ----------------
// Tres himnos: los últimos que se abrieron y, si no hay historial (o faltan), los primeros.

function sugeridos(excepto) {
  const nums = [];
  for (const n of S.cfg.recientes || []) {
    if (nums.length < 3 && n !== excepto && S.porNumero.has(n)) nums.push(n);
  }
  const conHistorial = nums.length > 0;
  for (const h of S.bib.himnos) {
    if (nums.length >= 3) break;
    if (h.numero !== excepto && !nums.includes(h.numero)) nums.push(h.numero);
  }
  return { nums, conHistorial };
}

function htmlTarjetas(nums) {
  return nums.map((n) => {
    const h = S.porNumero.get(n);
    return `<button class="tarjeta-himno" data-n="${n}" title="${esc(h.titulo)} (clic derecho: agregar a la lista)">` +
      `<span class="mini"><canvas width="480" height="270"></canvas><span class="t-num">${n}</span></span>` +
      `<span class="t-tit">${esc(h.titulo)}</span></button>`;
  }).join('');
}

/** Dibuja la portada de cada tarjeta (una a una, liberando cada imagen al terminar). */
async function pintarPortadas(lienzos, nums, vigente, alPintar) {
  for (let i = 0; i < nums.length; i++) {
    if (!vigente()) return;
    const h = S.porNumero.get(nums[i]);
    try {
      if (modoTexto(h)) {
        const d = diapoTexto(h, 0);
        const bmp = await bitmapFondo(d.fondoSrc);
        if (!vigente()) return;
        dibujarTexto(lienzos[i], d, S.cfg.estilo, bmp);
      } else if (h.diapositivas[0]) {
        const bmp = await decodificar(url(h.dir + '/' + h.diapositivas[0]), 480);
        if (vigente()) dibujarContain(lienzos[i], bmp);
        bmp.close();
      }
      if (alPintar && vigente()) alPintar(i, lienzos[i]);
    } catch { /* portada vacía */ }
  }
}

// Inicio (sin himno abierto): tres sugerencias sobre un fondo oscuro difuminado.
let tokenInicio = 0;
function renderInicio() {
  const mio = ++tokenInicio;
  if (!S.bib) return;
  const { nums, conHistorial } = sugeridos(null);
  el.inicioTitulo.textContent = conHistorial ? 'Vistos recientemente' : 'Sugerencias para empezar';
  el.inicioGrilla.innerHTML = htmlTarjetas(nums);
  const fondo = el.inicioFondo;
  ctx2d(fondo).clearRect(0, 0, fondo.width, fondo.height);
  // Las portadas se dibujan después de que la lista ya se ve.
  requestAnimationFrame(() => setTimeout(() => {
    pintarPortadas(el.inicioGrilla.querySelectorAll('canvas'), nums, () => mio === tokenInicio, (i, c) => {
      // La primera portada, ampliada y difuminada, hace de fondo.
      if (i === 0) ctx2d(fondo).drawImage(c, 0, 0, fondo.width, fondo.height);
    });
  }));
}

// Final del himno: la última diapositiva se ve oscurecida y difuminada, con tres sugerencias encima.
let tokenFin = 0;
function mostrarFin() {
  const mio = ++tokenFin;
  if (!S.himno || !S.bib) return;
  const { nums, conHistorial } = sugeridos(S.himno.numero);
  el.finTitulo.textContent = conHistorial ? 'Vistos recientemente' : 'Sugerencias';
  el.finGrilla.innerHTML = htmlTarjetas(nums);
  el.fin.hidden = false;
  enviarFin(); // en la pantalla grande aparecen ya; las portadas llegan al pintarse
  pintarPortadas(el.finGrilla.querySelectorAll('canvas'), nums, () => mio === tokenFin && !el.fin.hidden)
    .then(() => { if (mio === tokenFin && !el.fin.hidden) enviarFin(); });
}
function ocultarFin() {
  if (el.fin.hidden) return;
  tokenFin++;
  el.fin.hidden = true;
  el.finGrilla.innerHTML = '';
  enviarFin();
}

/** Copia las sugerencias del final a la proyección (pantalla grande o segunda pantalla: siempre). */
function enviarFin() {
  if (!S.proyeccionCreada) return;
  const activo = S.proyectando && !el.fin.hidden;
  const fin = !activo ? null : {
    titulo: el.finTitulo.textContent,
    items: [...el.finGrilla.querySelectorAll('[data-n]')].map((b) => {
      const c = b.querySelector('canvas');
      let img = '';
      try { img = c.toDataURL('image/jpeg', 0.85); } catch { /* sin portada */ }
      return { n: +b.dataset.n, titulo: S.porNumero.get(+b.dataset.n).titulo, img };
    }),
  };
  emitTo('proyeccion', 'fin', fin).catch(() => {});
}

/** Vuelve al inicio (como el logo de YouTube): cierra el himno actual. */
function irAInicio() {
  if (!S.bib || !S.himno) return;
  detenerAudio();
  S.himno = null;
  S.slide = 0;
  renderHimno();
  marcarSeleccion();
  marcarListaActual();
}

for (const grilla of [el.inicioGrilla, el.finGrilla]) {
  grilla.addEventListener('click', (e) => {
    const b = e.target.closest('[data-n]');
    if (!b) return;
    // Las tarjetas están dentro de la vista, cuyo clic pasa a la siguiente diapositiva:
    // sin esto el himno recién abierto saltaba a la segunda diapositiva.
    e.stopPropagation();
    abrirYReproducir(+b.dataset.n);
  });
  grilla.addEventListener('contextmenu', (e) => {
    const b = e.target.closest('[data-n]');
    if (!b) return;
    e.preventDefault();
    agregarALista(+b.dataset.n);
  });
}
// Clic fuera de las tarjetas: quitar la pantalla final y ver la diapositiva limpia.
el.fin.addEventListener('click', (e) => { if (!e.target.closest('[data-n]')) ocultarFin(); });
el.marca.addEventListener('click', () => abrirAcerca());

// Miniaturas: una a una, pequeñas, liberando cada imagen al terminar.
let tokenMini = 0;
async function pintarMiniaturas() {
  const mio = ++tokenMini;
  const h = S.himno;
  if (!h) return;
  const lienzos = el.miniaturas.querySelectorAll('canvas');
  if (modoTexto(h)) {
    const letra = letraDe(h);
    const bmp = await bitmapFondo(diapoTexto(h, 0, letra).fondoSrc);
    for (let i = 0; i < lienzos.length; i++) {
      if (mio !== tokenMini) return;
      try { dibujarTexto(lienzos[i], diapoTexto(h, i, letra), S.cfg.estilo, bmp); } catch (e) { console.error(e); }
    }
    return;
  }
  for (let i = 0; i < lienzos.length; i++) {
    if (mio !== tokenMini) return; // cambió el himno
    try {
      const bmp = await decodificar(slideUrl(i), lienzos[i].width);
      if (mio === tokenMini) dibujarContain(lienzos[i], bmp);
      bmp.close();
    } catch { /* miniatura vacía */ }
  }
}

// Vista previa grande. Se guarda solo la imagen actual ya descomprimida (≈8 MB), así
// redimensionar la ventana o abrir la lista vuelve a pintar sin descomprimir otra vez.
let tokenVista = 0;
let vistaBmp = null, vistaSrc = null;
async function pintarVista() {
  const h = S.himno;
  // Diapositiva dibujada (letra generada o plantilla): puede no tener imagen propia.
  const dibujada = !!h && S.slide < h.diapositivas.length && modoTexto();
  const src = dibujada ? null : slideUrl(S.slide);
  const mio = ++tokenVista;
  el.vistaLienzo.hidden = !(src || dibujada);
  el.vistaVacia.hidden = !!(src || dibujada);
  if (dibujada) {
    vistaBmp?.close(); vistaBmp = null; vistaSrc = null;
    const d = diapoTexto(S.himno, S.slide);
    await bitmapFondo(d.fondoSrc);
    if (mio === tokenVista) await pintarTextoEn(el.vistaLienzo, d);
    return;
  }
  if (src !== vistaSrc) {
    vistaBmp?.close();
    vistaBmp = null;
    vistaSrc = null;
    if (!src) return;
    let bmp;
    try { bmp = await decodificar(src); } catch (e) { console.error(e); return; }
    if (mio !== tokenVista) { bmp.close(); return; } // ya se pidió otra diapositiva
    vistaBmp = bmp;
    vistaSrc = src;
  }
  if (!vistaBmp) return;
  ajustarCanvas(el.vistaLienzo);
  dibujarContain(el.vistaLienzo, vistaBmp);
}
let tRedibujo = 0;
new ResizeObserver(() => {
  cancelAnimationFrame(tRedibujo);
  tRedibujo = requestAnimationFrame(pintarVista);
}).observe(el.vista);

function mostrarSlide() {
  pintarVista();
  el.vista.classList.toggle('negro', S.velo === 'negro');
  el.vista.classList.toggle('blanco', S.velo === 'blanco');
  el.miNegro.setAttribute('aria-checked', S.velo === 'negro');
  el.miBlanco.setAttribute('aria-checked', S.velo === 'blanco');
  actualizarLinea();

  el.miniaturas.querySelector('.sel')?.classList.remove('sel');
  const m = el.miniaturas.children[S.slide];
  if (m) { m.classList.add('sel'); m.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }

  // Precarga (solo el archivo comprimido) de la siguiente diapositiva.
  const sig = modoTexto() ? null : slideUrl(S.slide + 1);
  if (sig) obtenerBlob(sig).catch(() => {});
  enviarProyeccion();
}

/** Vuelve a dibujar todo lo que muestra la letra (tras cambiar el estilo o la letra). */
function refrescarLetra() {
  sincronizarPlantillas(); // la letra corregida puede tener otro número de diapositivas
  if (S.himno) S.slide = Math.min(S.slide, Math.max(0, S.himno.diapositivas.length - 1));
  renderHimno();
  mostrarSlide();
  pintarMuestra(); // vista previa del modal «Personalizar», si está abierto
}

function irSlide(i, { desdeAudio = false } = {}) {
  const h = S.himno;
  if (!h || !h.diapositivas.length) return;
  i = Math.max(0, Math.min(h.diapositivas.length - 1, i));
  if (!desdeAudio) ocultarFin();
  if (i === S.slide) return;
  S.slide = i;
  // También en pausa: así, al reanudar, el audio sigue desde la diapositiva elegida.
  if (!desdeAudio && audioDelHimno()) {
    const t = i === 0 ? 0 : h.tiempos[i - 1];
    if (t !== undefined) {
      audio.currentTime = t / 1000;
      S.ultimoAuto = i;
    }
  }
  mostrarSlide();
}

function siguiente() {
  const h = S.himno;
  if (!h) return;
  if (S.slide < h.diapositivas.length - 1) return irSlide(S.slide + 1);
  // Al final del himno, pasar al siguiente de la lista.
  if (S.listaPos >= 0 && S.listaPos < S.lista.length - 1) siguienteDeLista(false);
}

function anterior() {
  if (S.himno) irSlide(S.slide - 1);
}

// ---------------- Audio ----------------

function sonando() { return !audio.paused && !audio.ended; }

/** ¿Está cargado (sonando o en pausa) el audio del himno y modo actuales? */
function audioDelHimno() {
  return !!audio.getAttribute('src') && archivosModo().map(url).includes(audio.src);
}

function archivosModo() {
  const h = S.himno;
  if (!h) return [];
  return S.modo === 'cantado' ? h.cantado : S.modo === 'instrumental' ? h.instrumental : [];
}

function reproducir() {
  if (!S.himno || S.modo === 'letra') return;
  const arr = archivosModo();
  const rel = arr[S.variante] || arr[0];
  if (!rel) return;
  const src = url(rel);
  if (audio.src !== src) {
    audio.src = src;
    // Empieza en la diapositiva actual.
    const t = S.slide === 0 ? 0 : S.himno.tiempos[S.slide - 1];
    audio.currentTime = (t || 0) / 1000;
  }
  audio.play().catch((e) => {
    if (e.name === 'AbortError') return; // se cambió de himno antes de empezar: no es un error
    console.error(e);
    aviso('No se pudo reproducir el audio');
  });
}

function alternarPlay() {
  if (!S.himno) return;
  if (S.modo === 'letra') { aviso('Modo «Solo letra»: elija Instrumental o Cantado'); return; }
  sonando() ? audio.pause() : reproducir();
}

function detenerAudio() {
  clearInterval(tSync); // sin esto, un último tic del audio anterior movería la letra
  audio.pause();
  if (audio.getAttribute('src')) {
    audio.removeAttribute('src');
    audio.load(); // libera el archivo y la memoria
  }
  actualizarTransporte();
}

function slideParaTiempo(ms) {
  const t = S.himno.tiempos;
  let k = 0;
  while (k < t.length && ms >= t[k]) k++;
  return Math.min(k, S.himno.diapositivas.length - 1);
}

let tSync = 0;
function sincronizar() {
  if (!S.himno || !sonando()) return;
  // Solo el audio del himno actual mueve la letra (evita un tic tardío del anterior).
  const actual = archivosModo().map(url);
  if (!actual.includes(audio.src)) return;
  const k = slideParaTiempo(audio.currentTime * 1000);
  if (k !== S.ultimoAuto) {
    S.ultimoAuto = k;
    if (k !== S.slide) irSlide(k, { desdeAudio: true });
  }
  actualizarProgreso();
}

function actualizarProgreso() {
  actualizarLinea();
}

function icono(boton, nombre) {
  boton.querySelector('use').setAttribute('href', '#i-' + nombre);
}

function actualizarTransporte() {
  const conAudio = !!S.himno && S.modo !== 'letra' && archivosModo().length > 0;
  el.btnPlay.disabled = !conAudio;
  icono(el.btnPlay, sonando() ? 'pause' : 'play');
  el.btnPlay.title = sonando() ? 'Pausa (Espacio)' : 'Reproducir (Espacio)';
  el.btnSiguiente.disabled = !S.himno;
  renderMarcas();
  actualizarLinea();
}

// ---------------- Línea de tiempo (como en los reproductores de video) ----------------
// Con audio: avanza con el tiempo y marca dónde cambia cada diapositiva.
// Sin audio («Solo letra» o aún sin reproducir): un tramo por diapositiva.

function conTiempo() {
  return !!audio.getAttribute('src') && isFinite(audio.duration) && audio.duration > 0;
}

function renderMarcas() {
  const h = S.himno;
  if (!h) { el.lineaMarcas.innerHTML = ''; return; }
  const n = h.diapositivas.length;
  let pos = [];
  if (conTiempo()) {
    const d = audio.duration * 1000;
    pos = h.tiempos.slice(0, n - 1).map((t) => t / d).filter((p) => p > 0 && p < 1);
  } else {
    for (let k = 1; k < n; k++) pos.push(k / n);
  }
  el.lineaMarcas.innerHTML = pos.map((p) => `<span style="left:${(p * 100).toFixed(3)}%"></span>`).join('');
}

function actualizarLinea() {
  actualizarLineaVista();
  enviarCtl();
}
function actualizarLineaVista() {
  const h = S.himno;
  el.vista.classList.toggle('sin-himno', !h);
  if (!h) return;
  const n = h.diapositivas.length;
  let frac;
  if (conTiempo()) {
    frac = audio.currentTime / audio.duration;
    el.tiempo.textContent = `${fmtTiempo(audio.currentTime)} / ${fmtTiempo(audio.duration)}`;
  } else {
    frac = n ? (S.slide + 1) / n : 0;
    el.tiempo.textContent = '';
  }
  frac = Math.max(0, Math.min(1, frac));
  el.lineaRelleno.style.width = (frac * 100) + '%';
  el.lineaPunto.style.left = (frac * 100) + '%';
  el.diapoNum.textContent = n ? `${S.slide + 1} / ${n}` : '';
}

/** Qué hay en la posición `frac` (0..1) de la línea: { tiempo, diapo } */
function enLinea(frac) {
  const h = S.himno, n = h.diapositivas.length;
  if (conTiempo()) {
    const t = frac * audio.duration;
    return { tiempo: t, diapo: slideParaTiempo(t * 1000) };
  }
  return { tiempo: null, diapo: Math.min(n - 1, Math.floor(frac * n)) };
}

function fracDe(e) {
  const r = el.linea.getBoundingClientRect();
  return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
}

function irALinea(frac) {
  ocultarFin();
  const p = enLinea(frac);
  if (p.tiempo !== null) {
    audio.currentTime = p.tiempo;
    S.ultimoAuto = p.diapo;
    if (p.diapo !== S.slide) irSlide(p.diapo, { desdeAudio: true });
    actualizarLinea();
  } else irSlide(p.diapo);
}

el.linea.addEventListener('pointerdown', (e) => {
  if (!S.himno || e.button !== 0) return;
  e.preventDefault();
  el.linea.setPointerCapture(e.pointerId);
  el.linea.classList.add('arrastrando');
  irALinea(fracDe(e));
  const mover = (ev) => irALinea(fracDe(ev));
  el.linea.addEventListener('pointermove', mover);
  el.linea.addEventListener('lostpointercapture', () => {
    el.linea.removeEventListener('pointermove', mover);
    el.linea.classList.remove('arrastrando');
  }, { once: true });
});
el.linea.addEventListener('pointermove', (e) => {
  if (!S.himno) return;
  const f = fracDe(e);
  const p = enLinea(f);
  el.lineaGlobo.hidden = false;
  el.lineaGlobo.style.left = (f * 100) + '%';
  el.lineaGlobo.textContent = (p.tiempo !== null ? fmtTiempo(p.tiempo) + ' · ' : '') +
    (p.diapo === 0 ? 'Portada' : `Diapositiva ${p.diapo + 1}`);
});
el.linea.addEventListener('pointerleave', () => { el.lineaGlobo.hidden = true; });

// ---------------- Mostrar / ocultar los controles (como en los videos) ----------------
let tOcultar = 0;
function mostrarControles() {
  el.vista.classList.remove('oculto');
  clearTimeout(tOcultar);
  if (sonando() && el.menu.hidden) tOcultar = setTimeout(() => el.vista.classList.add('oculto'), 2600);
}
el.vista.addEventListener('pointermove', mostrarControles);
el.vista.addEventListener('pointerleave', () => {
  clearTimeout(tOcultar);
  if (sonando() && el.menu.hidden) el.vista.classList.add('oculto');
});

audio.addEventListener('play', () => {
  ocultarFin();
  clearInterval(tSync);
  tSync = setInterval(sincronizar, 100);
  actualizarTransporte();
  mostrarControles();
});
audio.addEventListener('pause', () => {
  clearInterval(tSync);
  actualizarTransporte();
  clearTimeout(tOcultar);
  el.vista.classList.remove('oculto');
});
audio.addEventListener('loadedmetadata', () => { renderMarcas(); actualizarLinea(); });
audio.addEventListener('seeked', actualizarProgreso);
audio.addEventListener('ended', () => {
  clearInterval(tSync);
  actualizarTransporte();
  // Al terminar, los controles quedan a la vista (también en pantalla grande).
  clearTimeout(tOcultar);
  el.vista.classList.remove('oculto');
  enviarCtl({ fin: true });
  // Reproducción automática de la lista; si no sigue otro himno, sugerencias como en YouTube.
  if (S.listaPos >= 0 && S.listaPos < S.lista.length - 1) setTimeout(() => siguienteDeLista(true), 1500);
  else mostrarFin();
});
audio.addEventListener('error', () => { if (audio.getAttribute('src')) aviso('No se pudo abrir el audio de este himno'); });

function renderModos() {
  const h = S.himno;
  for (const b of el.modos.children) {
    const m = b.dataset.modo;
    b.classList.toggle('activo', m === S.modo);
    b.disabled = !h || (m === 'cantado' && !h.cantado.length) || (m === 'instrumental' && !h.instrumental.length);
  }
  const arr = archivosModo();
  el.miVersion.hidden = arr.length < 2;
  if (arr.length > 1) el.miVersionV.textContent = nombreVersion(arr[S.variante] || arr[0]);
  actualizarTransporte();
}

function nombreVersion(rel) {
  return rel.split('/').pop().replace(/\.[^.]+$/, '').replace(/^\d+\s*-\s*/, '');
}

function cambiarVersion(i) {
  const seguia = sonando();
  const pos = audio.currentTime;
  S.variante = i;
  detenerAudio();
  renderModos();
  if (seguia) { reproducir(); audio.currentTime = pos; }
}

function cambiarModo(m) {
  if (!S.himno || m === S.modo) return;
  const seguia = sonando();
  const pos = audio.currentTime;
  S.modo = m;
  S.variante = 0;
  S.cfg.modos[S.himno.numero] = m;
  S.cfg.modoDefecto = m;
  guardarCfg();
  detenerAudio();
  renderModos();
  if (seguia && m !== 'letra') {
    reproducir();
    audio.currentTime = pos;
  }
}

// ---------------- Lista de reproducción ----------------

function renderLista() {
  el.lista.innerHTML = S.lista.map((n, i) => {
    const h = S.porNumero.get(n);
    return `<li draggable="true" data-i="${i}"${i === S.listaPos ? ' class="actual"' : ''}><span class="num">${n}</span><span class="tit">${esc(h ? h.titulo : '')}</span><button class="quitar" title="Quitar">✕</button></li>`;
  }).join('');
  el.listaVacia.hidden = S.lista.length > 0;
  el.cuentaLista.textContent = S.lista.length;
  el.cuentaLista.hidden = !S.lista.length;
  S.cfg.lista = S.lista;
  guardarCfg();
}

/** Muestra u oculta el panel lateral de la lista. No bloquea el resto de la ventana. */
function mostrarLista(abrir = !S.cfg.listaAbierta) {
  S.cfg.listaAbierta = abrir;
  document.body.classList.toggle('lista-abierta', abrir);
  el.panelLista.inert = !abrir;
  el.btnLista.classList.toggle('activo', abrir);
  guardarCfg();
}

function marcarListaActual() {
  el.lista.querySelector('li.actual')?.classList.remove('actual');
  el.lista.children[S.listaPos]?.classList.add('actual');
}

function agregarALista(n) {
  S.lista.push(n);
  if (S.himno && S.himno.numero === n) S.listaPos = S.lista.length - 1;
  renderLista();
  el.cuentaLista.classList.remove('pulso');
  void el.cuentaLista.offsetWidth; // reinicia la animación
  el.cuentaLista.classList.add('pulso');
  aviso(`Himno ${n} agregado a la lista`);
}

function agregarActual() {
  if (S.himno) agregarALista(S.himno.numero);
}

function siguienteDeLista(rep) {
  const n = S.lista[S.listaPos + 1];
  if (n === undefined) return;
  S.listaPos++;
  cargarHimno(n, { reproducir: rep, desdeLista: true });
}

function renderListasGuardadas() {
  const nombres = Object.keys(S.cfg.listas).sort((a, b) => a.localeCompare(b, 'es'));
  el.listasGuardadas.innerHTML = '<option value="">Abrir…</option>' +
    nombres.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('') +
    (nombres.length ? '<option value="__borrar">Borrar una lista…</option>' : '');
}

let borrando = false;
el.listasGuardadas.addEventListener('change', () => {
  const v = el.listasGuardadas.value;
  el.listasGuardadas.value = '';
  if (v === '__borrar') { borrando = true; aviso('Elija la lista que desea borrar'); return; }
  if (!v || !S.cfg.listas[v]) return;
  if (borrando) {
    borrando = false;
    delete S.cfg.listas[v];
    renderListasGuardadas();
    guardarCfg();
    aviso(`Lista «${v}» borrada`);
    return;
  }
  S.lista = S.cfg.listas[v].filter((n) => S.porNumero.has(n));
  S.listaPos = S.himno ? S.lista.indexOf(S.himno.numero) : -1;
  S.nombreLista = v;
  renderLista();
  aviso(`Lista «${v}» abierta`);
});

el.lista.addEventListener('click', (e) => {
  const li = e.target.closest('li');
  if (!li) return;
  const i = +li.dataset.i;
  if (e.target.closest('.quitar')) {
    S.lista.splice(i, 1);
    if (S.listaPos === i) S.listaPos = -1; else if (S.listaPos > i) S.listaPos--;
    renderLista();
    return;
  }
  S.listaPos = i;
  marcarListaActual();
  abrirYReproducir(S.lista[i], { desdeLista: true });
});

// Reordenar arrastrando.
let arrastrado = -1;
el.lista.addEventListener('dragstart', (e) => {
  const li = e.target.closest('li');
  arrastrado = +li.dataset.i;
  li.classList.add('arrastrado');
  e.dataTransfer.effectAllowed = 'move';
});
el.lista.addEventListener('dragend', () => {
  arrastrado = -1;
  el.lista.querySelectorAll('.arrastrado, .sobre').forEach((x) => x.classList.remove('arrastrado', 'sobre'));
});
el.lista.addEventListener('dragover', (e) => {
  if (arrastrado < 0) return;
  e.preventDefault();
  const li = e.target.closest('li');
  el.lista.querySelector('.sobre')?.classList.remove('sobre');
  li?.classList.add('sobre');
});
el.lista.addEventListener('drop', (e) => {
  e.preventDefault();
  const li = e.target.closest('li');
  if (arrastrado < 0) return;
  const destino = li ? +li.dataset.i : S.lista.length - 1;
  const actual = S.lista[S.listaPos];
  const [n] = S.lista.splice(arrastrado, 1);
  S.lista.splice(destino, 0, n);
  if (S.listaPos >= 0) S.listaPos = S.lista.indexOf(actual);
  renderLista();
});

el.btnMezclar.addEventListener('click', () => {
  const a = S.lista;
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  S.listaPos = S.himno ? a.indexOf(S.himno.numero) : -1;
  renderLista();
});

let tLimpiar = 0;
el.btnLimpiar.addEventListener('click', () => {
  if (!S.lista.length) return;
  if (el.btnLimpiar.dataset.confirmar) {
    clearTimeout(tLimpiar);
    delete el.btnLimpiar.dataset.confirmar;
    el.btnLimpiar.textContent = 'Limpiar';
    S.lista = [];
    S.listaPos = -1;
    S.nombreLista = '';
    el.formGuardar.hidden = true;
    renderLista();
    return;
  }
  el.btnLimpiar.dataset.confirmar = '1';
  el.btnLimpiar.textContent = '¿Seguro?';
  tLimpiar = setTimeout(() => { delete el.btnLimpiar.dataset.confirmar; el.btnLimpiar.textContent = 'Limpiar'; }, 3000);
});

el.btnGuardar.addEventListener('click', () => {
  if (!S.lista.length) { aviso('La lista está vacía'); return; }
  el.formGuardar.hidden = !el.formGuardar.hidden;
  if (!el.formGuardar.hidden) {
    el.nombreLista.value = S.nombreLista; // si vino de una lista guardada, se actualiza esa
    el.nombreLista.focus();
    el.nombreLista.select();
  }
});
el.formGuardar.addEventListener('submit', (e) => {
  e.preventDefault();
  const nombre = el.nombreLista.value.trim();
  if (!nombre) return;
  S.cfg.listas[nombre] = [...S.lista];
  S.nombreLista = nombre;
  guardarCfg();
  renderListasGuardadas();
  el.nombreLista.value = '';
  el.formGuardar.hidden = true;
  aviso(`Lista «${nombre}» guardada`);
});

// ---------------- Proyección ----------------

function estadoProyeccion() {
  const texto = S.himno && modoTexto();
  return {
    src: slideUrl(S.slide),
    sig: texto ? null : slideUrl(S.slide + 1),
    texto: texto ? { d: diapoTexto(S.himno, S.slide), estilo: S.cfg.estilo } : null,
    velo: S.velo,
    etiqueta: S.cfg.etiqueta && S.himno ? `${S.himno.numero} · ${S.himno.titulo}` : '',
    fundido: S.cfg.fundido,
    fondo: S.cfg.fondo,
  };
}

function enviarProyeccion() {
  if (S.proyeccionCreada) emitTo('proyeccion', 'mostrar', estadoProyeccion()).catch(() => {});
}

async function proyectar() {
  try {
    S.misma = await invoke('proyeccion_abrir', { pantalla: S.cfg.pantalla });
    S.proyeccionCreada = true;
    S.proyectando = true;
    actualizarEstadoProyeccion();
    enviarProyeccion();
    if (S.misma) aviso('Proyección en esta pantalla: pulse Esc para volver');
  } catch (e) {
    aviso('No se pudo abrir la proyección: ' + e);
  }
}

async function quitarProyeccion() {
  await invoke('proyeccion_ocultar').catch(console.error);
  S.proyectando = false;
  actualizarEstadoProyeccion();
}

function actualizarEstadoProyeccion() {
  el.estadoProy.hidden = !S.proyectando;
  el.vista.classList.toggle('en-vivo', S.proyectando);
  icono(el.btnProyectar, S.proyectando ? 'cast-stop' : 'cast');
  el.btnProyectar.classList.toggle('activo', S.proyectando);
  el.btnProyectar.title = S.proyectando ? 'Dejar de proyectar (Esc)' : 'Proyectar (F5 · F)';
  enviarCtl();
  enviarFin();
}

/*
 * Controles en «pantalla grande»: cuando la proyección cubre esta misma pantalla, la ventana de
 * proyección muestra la barra del reproductor y el cursor al mover el ratón (como YouTube en
 * pantalla completa). En una segunda pantalla (la del público) nunca aparecen.
 */
let ctlUltimo = '';
function enviarCtl(extra) {
  if (!S.proyeccionCreada) return;
  const activo = S.proyectando && S.misma;
  if (!activo) {
    if (ctlUltimo !== 'off') emitTo('proyeccion', 'ctl-estado', { activo: false }).catch(() => {});
    ctlUltimo = 'off';
    return;
  }
  const h = S.himno;
  const n = h ? h.diapositivas.length : 0;
  const frac = !h ? 0 : conTiempo() ? audio.currentTime / audio.duration : n ? (S.slide + 1) / n : 0;
  const e = {
    activo: true,
    sonando: sonando(),
    conAudio: !el.btnPlay.disabled,
    frac: +Math.max(0, Math.min(1, frac)).toFixed(4),
    tiempo: el.tiempo.textContent,
    diapo: el.diapoNum.textContent,
    mudo: audio.muted || audio.volume === 0,
    vol: audio.muted ? 0 : Math.round(audio.volume * 100),
    titulo: h ? `${h.numero} · ${h.titulo}` : '',
    ...extra,
  };
  const k = JSON.stringify(e);
  if (k === ctlUltimo) return;
  ctlUltimo = k;
  emitTo('proyeccion', 'ctl-estado', e).catch(() => {});
}

// Lo que se pulsa en la barra de la pantalla grande.
listen('ctl', ({ payload: c }) => {
  switch (c.a) {
    case 'play': alternarPlay(); break;
    case 'sig': siguiente(); break;
    case 'mute': alternarSilencio(); break;
    case 'vol':
      audio.volume = Math.max(0, Math.min(1, c.v / 100));
      audio.muted = false;
      actualizarVolumen();
      S.cfg.volumen = audio.volume;
      guardarCfg();
      break;
    case 'ir': if (S.himno) irALinea(c.v); break;
    case 'salir': quitarProyeccion(); break;
    // Sugerencias del final en la pantalla grande.
    case 'abrir': abrirYReproducir(c.v); break;
    case 'agregar': agregarALista(c.v); break;
    case 'cerrar-fin': ocultarFin(); break;
  }
});

function alternarVelo(tipo) {
  S.velo = S.velo === tipo ? null : tipo;
  mostrarSlide();
}

listen('proyeccion-lista', () => {
  enviarProyeccion();
  ctlUltimo = '';
  enviarCtl();
  enviarFin();
  if (!S.misma) T.window.getCurrentWindow().setFocus();
});
listen('proyeccion-oculta', () => { S.proyectando = false; actualizarEstadoProyeccion(); });
listen('tecla', (e) => manejarTecla({ ...e.payload, target: document.body, preventDefault() {} }));

// ---------------- Teclado ----------------

function teclearNumero(d) {
  if (S.num.length >= 3) S.num = '';
  S.num += d;
  el.numeroTecleado.innerHTML = `${S.num}<small>Enter para abrir · Esc para cancelar</small>`;
  el.numeroTecleado.hidden = false;
  clearTimeout(S.numTimer);
  S.numTimer = setTimeout(cancelarNumero, 4000);
}
function cancelarNumero() {
  S.num = '';
  el.numeroTecleado.hidden = true;
}
function confirmarNumero() {
  const n = +S.num;
  cancelarNumero();
  if (n) abrirYReproducir(n);
}

async function alternarPantallaCompleta() {
  const w = T.window.getCurrentWindow();
  await w.setFullscreen(!(await w.isFullscreen()));
}

function manejarTecla(e) {
  if (el.ajustes.open || el.editor.open || el.personalizar.open || document.getElementById('acerca').open) return;
  const k = e.key;
  const t = e.target;
  const enCampo = t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA');

  if (k === 'F5') { e.preventDefault(); S.proyectando ? quitarProyeccion() : proyectar(); return; }
  if (k === 'F11') { e.preventDefault(); alternarPantallaCompleta(); return; }
  if (e.ctrlKey && (k === 'f' || k === 'F')) { e.preventDefault(); el.buscar.focus(); el.buscar.select(); return; }
  if (k === 'Escape') {
    if (!el.menu.hidden) cerrarMenu();
    else if (S.num) cancelarNumero();
    else if (t === el.buscar && el.buscar.value) { el.buscar.value = ''; renderIndice(); }
    else if (t === el.nombreLista) { el.formGuardar.hidden = true; t.blur(); }
    else if (S.proyectando) quitarProyeccion();
    else if (enCampo) t.blur();
    return;
  }

  if (t === el.buscar) {
    if (k === 'ArrowDown') { e.preventDefault(); moverFoco(1); }
    else if (k === 'ArrowUp') { e.preventDefault(); moverFoco(-1); }
    else if (k === 'Enter') { e.preventDefault(); confirmarBusqueda(); }
    return;
  }
  if (enCampo || e.ctrlKey || e.altKey || e.metaKey) return;

  if (/^[0-9]$/.test(k)) { e.preventDefault(); teclearNumero(k); return; }
  if (S.num && k === 'Backspace') {
    S.num = S.num.slice(0, -1);
    S.num ? teclearNumero('') : cancelarNumero();
    return;
  }
  if (k === 'Enter') { if (S.num) { e.preventDefault(); confirmarNumero(); } return; }

  let hecho = true;
  switch (k) {
    case 'ArrowRight': case 'ArrowDown': case 'PageDown': siguiente(); break;
    case 'ArrowLeft': case 'ArrowUp': case 'PageUp': anterior(); break;
    case 'Home': irSlide(0); break;
    case 'End': if (S.himno) irSlide(S.himno.diapositivas.length - 1); break;
    case ' ': case 'k': case 'K': alternarPlay(); break;
    case 'm': case 'M': alternarSilencio(); break;
    case 'f': case 'F': S.proyectando ? quitarProyeccion() : proyectar(); break;
    case 't': case 'T': alternarMiniaturas(); break;
    case 'n': case 'N': alternarVelo('negro'); break;
    case 'b': case 'B': alternarVelo('blanco'); break;
    case '+': agregarActual(); break;
    case 'l': case 'L': mostrarLista(); break;
    default: hecho = false;
  }
  if (hecho) e.preventDefault();
}

document.addEventListener('keydown', manejarTecla);

// Los botones y deslizadores no se quedan con el foco: así las flechas y el Espacio
// siempre controlan las diapositivas y el audio.
// Como en YouTube, el buscador solo recibe el teclado mientras se usa: al hacer clic en
// cualquier otro lugar suelta el foco y los atajos quedan libres.
document.addEventListener('mousedown', (e) => {
  const campo = document.activeElement;
  if (campo.matches('input, select') && !campo.closest('dialog') && !campo.contains(e.target)) campo.blur();
  if (e.target.closest('button') && !e.target.closest('dialog')) e.preventDefault();
});
for (const x of [el.volumen, el.listasGuardadas]) {
  x.addEventListener('change', () => x.blur());
}
el.volumen.addEventListener('pointerup', () => el.volumen.blur());

// ---------------- Volumen, diapositivas y menú de la tuerca ----------------

function actualizarVolumen() {
  const mudo = audio.muted || audio.volume === 0;
  icono(el.btnMute, mudo ? 'mute' : 'volume');
  el.btnMute.title = mudo ? 'Activar sonido (M)' : 'Silenciar (M)';
  el.volumen.value = audio.muted ? 0 : Math.round(audio.volume * 100);
  enviarCtl();
}
function alternarSilencio() {
  if (audio.volume === 0) { audio.volume = 0.5; audio.muted = false; }
  else audio.muted = !audio.muted;
  actualizarVolumen();
}
el.btnMute.addEventListener('click', alternarSilencio);

function alternarMiniaturas(mostrar = !S.cfg.miniaturas) {
  S.cfg.miniaturas = mostrar;
  el.miniaturas.hidden = !mostrar;
  el.btnMiniaturas.classList.toggle('activo', mostrar);
  el.btnMiniaturas.title = (mostrar ? 'Ocultar' : 'Mostrar') + ' las diapositivas (T)';
  guardarCfg();
}
el.btnMiniaturas.addEventListener('click', () => alternarMiniaturas());
el.btnSiguiente.addEventListener('click', siguiente);

// Menú: principal (Pantalla, Versión, Negro, Blanco) y un submenú con opciones.
function abrirMenu() {
  el.menuPrincipal.hidden = false;
  el.menuSub.hidden = true;
  el.menu.hidden = false;
  el.btnEngrane.classList.add('abierto');
  mostrarControles();
  actualizarNombrePantalla();
  // Letra: imágenes originales o letra generada (solo si hay letras.json).
  el.miLetra.hidden = !S.letras;
  el.miPersonalizar.hidden = !S.letras;
  el.miLetraV.textContent = S.cfg.presentacion === 'texto' ? 'Generada' : 'Imágenes';
}
function cerrarMenu() {
  el.menu.hidden = true;
  el.btnEngrane.classList.remove('abierto');
  mostrarControles();
}
el.btnEngrane.addEventListener('click', () => (el.menu.hidden ? abrirMenu() : cerrarMenu()));
// Clic fuera del menú: se cierra.
document.addEventListener('pointerdown', (e) => {
  if (!el.menu.hidden && !e.target.closest('#menu, #btn-engrane')) cerrarMenu();
});
// Los clics en los controles o el menú no pasan de diapositiva.
for (const x of [el.ctlCapa, el.menu]) x.addEventListener('click', (e) => e.stopPropagation());

function submenu(titulo, opciones, elegir) {
  el.menuSubTitulo.textContent = titulo;
  el.menuOpciones.innerHTML = opciones.map((o, i) =>
    `<button class="menu-opcion${o.elegida ? ' elegida' : ''}" data-i="${i}">${esc(o.texto)}</button>`).join('');
  el.menuOpciones.onclick = (e) => {
    const b = e.target.closest('.menu-opcion');
    if (!b) return;
    elegir(opciones[+b.dataset.i].valor);
    cerrarMenu();
  };
  el.menuPrincipal.hidden = true;
  el.menuSub.hidden = false;
}
el.menuVolver.addEventListener('click', () => { el.menuSub.hidden = true; el.menuPrincipal.hidden = false; });

let pantallasCache = [];
async function actualizarNombrePantalla() {
  pantallasCache = await invoke('pantallas').catch(() => []);
  const p = pantallasCache.find((x) => x.indice === S.cfg.pantalla);
  el.miPantallaV.textContent = p ? p.nombre : 'Automática';
}
el.miPantalla.addEventListener('click', async () => {
  await actualizarNombrePantalla();
  const ops = [{ texto: 'Automática (otra pantalla si hay)', valor: null, elegida: S.cfg.pantalla == null }]
    .concat(pantallasCache.map((p) => ({
      texto: `${p.nombre} · ${p.ancho}×${p.alto}${p.principal ? ' · principal' : ''}${p.control ? ' · esta ventana' : ''}`,
      valor: p.indice, elegida: S.cfg.pantalla === p.indice,
    })));
  submenu('Pantalla de proyección', ops, (v) => {
    S.cfg.pantalla = v;
    guardarCfg();
    if (S.proyectando) proyectar();
    aviso('Proyección: ' + (v == null ? 'pantalla automática' : `pantalla ${v + 1}`));
  });
});
el.miVersion.addEventListener('click', () => {
  const arr = archivosModo();
  submenu('Versión del audio', arr.map((r, i) => ({ texto: nombreVersion(r), valor: i, elegida: i === S.variante })), cambiarVersion);
});
el.miLetra.addEventListener('click', () => {
  submenu('Letra en pantalla', [
    { texto: 'Imágenes originales', valor: 'imagenes', elegida: S.cfg.presentacion !== 'texto' },
    { texto: 'Letra generada', valor: 'texto', elegida: S.cfg.presentacion === 'texto' },
  ], cambiarPresentacion);
});
el.miPersonalizar.addEventListener('click', () => { cerrarMenu(); abrirPersonalizar(); });
el.miNegro.addEventListener('click', () => alternarVelo('negro'));
el.miBlanco.addEventListener('click', () => alternarVelo('blanco'));

// ---------------- Ajustes ----------------

async function abrirAjustes() {
  const esIncluida = S.incluida && S.bib && S.bib.carpeta.startsWith(S.incluida);
  el.ajCarpeta.textContent = esIncluida ? 'Himnos incluidos con la app' : S.base;
  el.ajCarpeta.title = S.base;
  el.ajIncluida.hidden = !S.incluida || esIncluida;
  el.ajFondo.value = S.cfg.fondo;
  el.ajFundido.checked = S.cfg.fundido;
  el.ajEtiqueta.checked = S.cfg.etiqueta;
  el.ajTema.value = S.cfg.tema;
  const n = S.bib ? S.bib.himnos.length : 0;
  el.ajAvisos.textContent = `${n} himnos cargados.` + (S.bib && S.bib.avisos.length ? ` ${S.bib.avisos.length} aviso(s): ${S.bib.avisos.slice(0, 3).join(' ')}` : '');
  llenarEstilo();
  el.ajustes.showModal();
}

// ---------------- Personalizar la letra generada (modal propio) ----------------

function abrirPersonalizar() {
  llenarEstilo();
  el.personalizar.showModal();
  pintarMuestra();
}

/** Imágenes originales ↔ letra generada (desde la tuerca, Ajustes o el modal). */
function cambiarPresentacion(v) {
  if (v === 'texto' && !S.letras) { aviso('No hay letra en texto (letras.json) para estos himnos'); return; }
  S.cfg.presentacion = v;
  guardarCfg();
  llenarEstilo();
  refrescarLetra();
  pintarMuestra();
  aviso(v === 'texto' ? 'Se muestra la letra generada' : 'Se muestran las imágenes originales');
}

el.esFuente.innerHTML = FUENTES.map((f) => `<option value="${f}" style="font-family:'${f}'">${f}</option>`).join('');

const CAMPOS_ESTILO = [
  // [elemento, clave, tipo]
  [el.esFondo, 'fondo', 'texto'], [el.esColor1, 'color1', 'texto'], [el.esColor2, 'color2', 'texto'],
  [el.esOscurecer, 'oscurecer', 'inverso'], [el.esDifuminar, 'difuminar', 'numero'],
  [el.esFuente, 'fuente', 'texto'], [el.esEscala, 'escala', 'numero'],
  [el.esColor, 'color', 'texto'], [el.esAlinear, 'alinear', 'texto'], [el.esNegrita, 'negrita', 'check'],
  [el.esSombra, 'sombra', 'check'], [el.esMayusculas, 'mayusculas', 'check'], [el.esEstrofa, 'estrofa', 'check'],
];

function llenarEstilo() {
  const e = S.cfg.estilo;
  el.ajPresentacion.value = S.cfg.presentacion;
  el.ajPresentacion.options[1].disabled = !S.letras;
  el.ajSinLetras.hidden = !!S.letras;
  el.ajPersonalizar.disabled = !S.letras;
  const texto = S.cfg.presentacion === 'texto';
  for (const b of el.esPresentacion.children) {
    b.classList.toggle('activo', b.dataset.v === S.cfg.presentacion);
    b.disabled = b.dataset.v === 'texto' && !S.letras;
  }
  el.ajEstilo.classList.toggle('apagado', !texto);
  el.esAviso.textContent = texto
    ? 'Los cambios se ven al momento en la vista y en la proyección.'
    : 'Ahora se muestran las imágenes originales. Elija «Letra generada» para usar este estilo.';
  el.esEditar.disabled = !(S.himno && letraDe(S.himno));
  el.esEditar.title = S.himno ? `Corregir la letra del himno ${S.himno.numero}` : 'Elija un himno primero';
  for (const [x, k, t] of CAMPOS_ESTILO) {
    if (t === 'check') x.checked = !!e[k];
    else if (t === 'inverso') x.value = 100 - (e[k] ?? 0);
    else x.value = e[k];
  }
  // Mostrar solo los controles que sirven para el fondo elegido.
  const conImagen = e.fondo === 'original' || e.fondo === 'imagen' || e.fondo === 'incluido';
  el.esColores.hidden = !(e.fondo === 'color' || e.fondo === 'degradado');
  el.esColor2L.hidden = e.fondo !== 'degradado';
  el.esImagenFila.hidden = e.fondo !== 'imagen';
  el.esGaleria.hidden = e.fondo !== 'incluido';
  el.esOscurecerL.hidden = !conImagen;
  el.esDifuminarL.hidden = !conImagen;
  el.esImagenNombre.textContent = e.imagen ? 'Imagen elegida' : 'Ninguna imagen elegida';
  el.esImagenPrev.style.backgroundImage = e.imagen ? `url("${T.core.convertFileSrc(e.imagen)}")` : '';
  el.esImagenPrev.hidden = !e.imagen;
  el.esImagen.lastChild.textContent = e.imagen ? 'Cambiar imagen…' : 'Elegir de mi computadora…';
  for (const b of el.esGaleria.children) b.classList.toggle('elegido', b.dataset.f === e.fondoIncluido);
}

/** Himno y diapositiva de ejemplo para la vista previa (el actual o el 1). */
function ejemploMuestra() {
  const h = S.himno || (S.bib && S.bib.himnos[0]);
  if (!h) return null;
  const letra = letraDe(h);
  const i = S.himno && S.slide > 0 ? S.slide : (letra && letra.d.length > 1 ? 1 : 0);
  return { h, i, letra };
}

let tMuestra = 0;
function pintarMuestra() {
  cancelAnimationFrame(tMuestra);
  tMuestra = requestAnimationFrame(async () => {
    if (!el.personalizar.open) return;
    const ej = ejemploMuestra();
    if (!ej) return;
    await pintarTextoEn(el.ajMuestra, diapoTexto(ej.h, ej.i, ej.letra, false));
  });
}

let tEstilo = 0;
function estiloCambiado() {
  guardarCfg();
  llenarEstilo();
  pintarMuestra();
  // La ventana principal y la proyección se actualizan un instante después (al soltar el control).
  clearTimeout(tEstilo);
  tEstilo = setTimeout(refrescarLetra, 120);
}

for (const [x, k, t] of CAMPOS_ESTILO) {
  x.addEventListener('input', () => {
    S.cfg.estilo[k] = t === 'check' ? x.checked : t === 'numero' ? +x.value : t === 'inverso' ? 100 - x.value : x.value;
    // La imagen del himno trae el título escrito: se difumina para que no compita con la letra.
    if (k === 'fondo' && x.value === 'original' && (S.cfg.estilo.difuminar || 0) < 50) S.cfg.estilo.difuminar = 60;
    estiloCambiado();
  });
}

// Galería de fondos incluidos.
el.esGaleria.innerHTML = FONDOS_INCLUIDOS.map((f) =>
  `<button type="button" data-f="${f.archivo}" title="${f.nombre}"><img src="fondos/${f.archivo}" alt="${f.nombre}" loading="lazy" decoding="async"></button>`).join('');
el.esGaleria.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  S.cfg.estilo.fondo = 'incluido';
  S.cfg.estilo.fondoIncluido = b.dataset.f;
  estiloCambiado();
});
el.ajPresentacion.addEventListener('change', () => cambiarPresentacion(el.ajPresentacion.value));
el.ajPersonalizar.addEventListener('click', () => { el.ajustes.close(); abrirPersonalizar(); });
el.esPresentacion.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b && !b.disabled && b.dataset.v !== S.cfg.presentacion) cambiarPresentacion(b.dataset.v);
});
el.esEditar.addEventListener('click', () => abrirEditor());
el.esImagen.addEventListener('click', async () => {
  const ruta = await invoke('elegir_imagen_fondo').catch((e) => { aviso(String(e)); return null; });
  if (!ruta) return;
  S.cfg.estilo.imagen = ruta;
  S.cfg.estilo.fondo = 'imagen';
  estiloCambiado();
});
el.esRestablecer.addEventListener('click', () => {
  S.cfg.estilo = { ...ESTILO_DEF, imagen: S.cfg.estilo.imagen };
  estiloCambiado();
});

// ---------------- Corregir la letra de un himno ----------------

function letraATexto(letra) {
  return (letra?.d || []).slice(1)
    .map((d) => (d.e ? `[${d.e}]\n` : '') + (d.l || []).join('\n'))
    .join('\n\n');
}

function textoALetra(texto, ref) {
  const d = [{ l: [], e: '' }];
  for (const bloque of texto.replace(/\r/g, '').split(/\n\s*\n/)) {
    const ls = bloque.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!ls.length) continue;
    let e = '';
    const m = /^\[(.+)\]$/.exec(ls[0]);
    if (m) { e = m[1].trim(); ls.shift(); }
    d.push({ l: ls, e });
  }
  return { ref: ref.trim(), d };
}

/** Número de diapositiva (1 = primera de letra) donde está el cursor del editor. */
function diapoDelCursor() {
  const antes = el.editorTexto.value.slice(0, el.editorTexto.selectionStart).replace(/\r/g, '');
  return antes.split(/\n\s*\n/).length;
}

function avisoEditor() {
  const h = S.himno;
  const letra = textoALetra(el.editorTexto.value, el.editorRef.value);
  const n = letra.d.length, esperadas = h.diapositivas.length;
  el.editorAviso.textContent = n === esperadas
    ? `${n - 1} diapositivas de letra (más la portada): coincide con el audio.`
    : `Hay ${n - 1} diapositivas de letra; las imágenes originales tienen ${esperadas - 1}. Con audio, la letra se adelantará o atrasará.`;
  el.editorAviso.classList.toggle('error', n !== esperadas);
  return letra;
}

let tEditor = 0;
function muestraEditor() {
  clearTimeout(tEditor);
  tEditor = setTimeout(() => {
    const letra = avisoEditor();
    const i = Math.min(diapoDelCursor(), letra.d.length - 1);
    pintarTextoEn(el.editorMuestra, diapoTexto(S.himno, i, letra));
  }, 60);
}

function abrirEditor() {
  const h = S.himno;
  if (!h) return;
  const letra = letraDe(h);
  el.editorTitulo.textContent = `Letra del himno ${h.numero} · ${h.titulo}`;
  el.editorRef.value = letra?.ref || '';
  el.editorTexto.value = letraATexto(letra);
  el.editorOriginal.disabled = !S.letrasUsuario[h.numero];
  el.editor.showModal();
  // Cursor en la diapositiva que se está viendo.
  const bloques = el.editorTexto.value.split('\n\n');
  const pos = bloques.slice(0, Math.max(0, S.slide - 1)).join('\n\n').length + (S.slide > 1 ? 2 : 0);
  el.editorTexto.setSelectionRange(pos, pos);
  el.editorTexto.focus();
  muestraEditor();
}

async function guardarLetrasUsuario() {
  invalidarIndiceLetras();
  await invoke('datos_guardar', { nombre: 'letras-usuario', valor: S.letrasUsuario });
}

el.btnEditarLetra.addEventListener('click', abrirEditor);
for (const ev of ['input', 'click', 'keyup']) el.editorTexto.addEventListener(ev, muestraEditor);
el.editorRef.addEventListener('input', muestraEditor);
el.editorCancelar.addEventListener('click', () => el.editor.close());
el.editorGuardar.addEventListener('click', async () => {
  const h = S.himno;
  S.letrasUsuario[h.numero] = textoALetra(el.editorTexto.value, el.editorRef.value);
  try {
    await guardarLetrasUsuario();
    el.editor.close();
    aviso(`Letra del himno ${h.numero} guardada`);
    refrescarLetra();
  } catch (e) { aviso('No se pudo guardar: ' + e); }
});
el.editorOriginal.addEventListener('click', async () => {
  const h = S.himno;
  delete S.letrasUsuario[h.numero];
  try { await guardarLetrasUsuario(); } catch (e) { aviso('No se pudo guardar: ' + e); }
  el.editor.close();
  aviso(`Himno ${h.numero}: se usa otra vez el texto original`);
  refrescarLetra();
});

el.ajFondo.addEventListener('change', () => { S.cfg.fondo = el.ajFondo.value; guardarCfg(); enviarProyeccion(); });
el.ajFundido.addEventListener('change', () => { S.cfg.fundido = el.ajFundido.checked; guardarCfg(); enviarProyeccion(); });
el.ajEtiqueta.addEventListener('change', () => { S.cfg.etiqueta = el.ajEtiqueta.checked; guardarCfg(); enviarProyeccion(); });
el.ajTema.addEventListener('change', () => { S.cfg.tema = el.ajTema.value; aplicarTema(); guardarCfg(); });
el.ajCambiar.addEventListener('click', () => { el.ajustes.close(); elegirCarpeta(); });
el.ajIncluida.addEventListener('click', async () => {
  el.ajustes.close();
  try { await cargar(S.incluida); S.cfg.carpeta = null; guardarCfg(); aviso('Se usan los himnos incluidos'); }
  catch (e) { aviso(String(e)); }
});

// ---------------- Acerca de ----------------

let datosAcerca = null;
async function abrirAcerca() {
  if (!datosAcerca) datosAcerca = await invoke('acerca');
  const a = datosAcerca;
  $('#acerca-version').textContent = `Versión ${a.version}`;
  $('#acerca-proposito').textContent = a.proposito;
  const autor = $('#acerca-autor');
  autor.hidden = !a.desarrollador;
  if (a.desarrollador) autor.innerHTML = `Desarrollado por <b>${esc(a.desarrollador)}</b>`;
  $('#acerca-web').hidden = !a.sitio_web;
  $('#acerca').showModal();
}
$('#acerca-web').addEventListener('click', () => invoke('abrir_sitio_web').catch((e) => aviso(String(e))));
$('#acerca-calet').addEventListener('click', () => invoke('abrir_calet').catch((e) => aviso(String(e))));
document.getElementById('btn-acerca').addEventListener('click', abrirAcerca);
for (const m of document.querySelectorAll('.logo-bienvenida, #bienvenida h1')) {
  m.style.cursor = 'pointer';
  m.title = 'Acerca de Himnario';
  m.addEventListener('click', abrirAcerca);
}
document.querySelector('.ver-acerca').addEventListener('click', (e) => { e.preventDefault(); abrirAcerca(); });

// ---------------- Eventos de la interfaz ----------------

el.btnElegir.addEventListener('click', elegirCarpeta);
el.btnAjustes.addEventListener('click', abrirAjustes);
el.buscar.addEventListener('input', renderIndice);
document.querySelector('.pestanas').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  S.orden = b.dataset.orden;
  for (const x of b.parentElement.children) x.classList.toggle('activa', x === b);
  renderIndice();
  marcarSeleccion();
});
// Clic: abrir y reproducir. Clic derecho: agregar a la lista.
el.listaHimnos.addEventListener('click', (e) => {
  const g = e.target.closest('li.grupo');
  if (g) { alternarTema(+g.dataset.g); return; }
  const li = e.target.closest('li[data-n]');
  if (li) abrirYReproducir(+li.dataset.n);
});
el.listaHimnos.addEventListener('contextmenu', (e) => {
  const li = e.target.closest('li[data-n]');
  if (!li) return;
  e.preventDefault();
  agregarALista(+li.dataset.n);
  li.classList.remove('agregado');
  void li.offsetWidth;
  li.classList.add('agregado');
});
// Sin el menú del navegador (Atrás, Recargar…) fuera de los campos de texto.
document.addEventListener('contextmenu', (e) => {
  if (!e.target.closest('input, textarea')) e.preventDefault();
});

el.btnLista.addEventListener('click', () => mostrarLista());
el.btnCerrarLista.addEventListener('click', () => mostrarLista(false));

// Cambiar el ancho del índice arrastrando su borde derecho.
function aplicarAnchoIndice() {
  const w = S.cfg.anchoIndice;
  if (w) document.documentElement.style.setProperty('--col-izq', `min(${w}px, 45vw)`);
  else document.documentElement.style.removeProperty('--col-izq');
}
el.divisor.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  el.divisor.setPointerCapture(e.pointerId);
  document.body.classList.add('redimensionando');
  const x0 = e.clientX;
  const w0 = el.indice.getBoundingClientRect().width;
  const mover = (ev) => {
    S.cfg.anchoIndice = Math.round(Math.max(200, Math.min(window.innerWidth * 0.45, w0 + ev.clientX - x0)));
    aplicarAnchoIndice();
  };
  el.divisor.addEventListener('pointermove', mover);
  el.divisor.addEventListener('lostpointercapture', () => {
    el.divisor.removeEventListener('pointermove', mover);
    document.body.classList.remove('redimensionando');
    guardarCfg();
  }, { once: true });
});
el.divisor.addEventListener('dblclick', () => {
  S.cfg.anchoIndice = null;
  aplicarAnchoIndice();
  guardarCfg();
});
el.miniaturas.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) irSlide(+b.dataset.i);
});
el.vista.addEventListener('click', siguiente);
el.btnAgregar.addEventListener('click', agregarActual);
el.btnPlay.addEventListener('click', alternarPlay);
el.volumen.addEventListener('input', () => {
  audio.volume = el.volumen.value / 100;
  audio.muted = false;
  actualizarVolumen();
  S.cfg.volumen = audio.volume;
  guardarCfg();
});
el.modos.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b && !b.disabled) cambiarModo(b.dataset.modo);
});
el.btnProyectar.addEventListener('click', () => (S.proyectando ? quitarProyeccion() : proyectar()));

// Arrastrar la carpeta de himnos a la ventana.
listen('tauri://drag-enter', () => document.body.classList.add('arrastrando'));
listen('tauri://drag-leave', () => document.body.classList.remove('arrastrando'));
listen('tauri://drag-drop', (e) => {
  document.body.classList.remove('arrastrando');
  const p = e.payload && e.payload.paths && e.payload.paths[0];
  if (p) cargar(p).catch((err) => (S.bib ? aviso(String(err)) : mostrarBienvenida(err)));
});

// ---------------- Inicio ----------------

// Sombras y difuminados: se activan cuando la ventana ya se pintó (ver estilo.css).
const marcarPintado = () => document.body.classList.add('pintado');
new PerformanceObserver(marcarPintado).observe({ type: 'paint', buffered: true });
setTimeout(marcarPintado, 3000); // por si el motor no avisa

(async function iniciar() {
  const leer = (cmd, args) => invoke(cmd, args).catch(() => null);
  const [guardada, lu, incluida] = await Promise.all([
    leer('config_leer'), leer('datos_leer', { nombre: 'letras-usuario' }), leer('carpeta_incluida')]);
  if (guardada && typeof guardada === 'object') {
    S.cfg = { ...CFG_DEF, ...guardada };
    // v0.1.0 guardaba «Solo letra» como modo por defecto sin que nadie lo eligiera.
    if (!guardada.version) S.cfg.modoDefecto = CFG_DEF.modoDefecto;
    S.cfg.estilo = { ...ESTILO_DEF, ...(guardada.estilo || {}) };
    // v3: el fondo por defecto pasa a ser uno de los fondos incluidos (antes: imagen del himno difuminada).
    if ((guardada.version || 0) < 3 && S.cfg.estilo.fondo === 'original') {
      S.cfg.estilo.fondo = ESTILO_DEF.fondo;
      S.cfg.estilo.oscurecer = ESTILO_DEF.oscurecer;
    }
  }
  S.cfg.version = CFG_DEF.version;
  if (lu && typeof lu === 'object') S.letrasUsuario = lu;
  aplicarTema();
  aplicarAnchoIndice();
  mostrarLista(!!S.cfg.listaAbierta);
  // Las animaciones del panel solo después del primer pintado (no al abrir la app).
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add('animar')));
  audio.volume = S.cfg.volumen;
  actualizarVolumen();
  alternarMiniaturas(S.cfg.miniaturas !== false);
  // Instalador completo: los himnos vienen incluidos y se usan si no se eligió otra carpeta
  // (o si la elegida ya no existe).
  S.incluida = incluida;
  const carpeta = S.cfg.carpeta || S.incluida;
  if (!carpeta) return mostrarBienvenida();
  // La ventana se ve de inmediato; los himnos aparecen al terminar de leerlos.
  document.body.classList.add('cargando');
  mostrarApp();
  try {
    await cargar(carpeta);
  } catch (e) {
    if (S.incluida && carpeta !== S.incluida) {
      try { await cargar(S.incluida); aviso('No se encontró la carpeta elegida: se usan los himnos incluidos'); return; } catch { /* sigue */ }
    }
    mostrarBienvenida(e);
  }
})();
