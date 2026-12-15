//! Lectura de la carpeta de himnos.
//!
//! Formato soportado (programa original "Himnario Adventista – Edición PC"):
//!
//! ```text
//! <carpeta>/
//!   Letra/NNN - Título/01.jpg, 02.jpg, …     (diapositivas; 01 = portada)
//!   Musica/Cantado/NNN - Título.mp3
//!   Musica/Instrumental/NNN - Título.mp3
//!   Resources/index.html                       (títulos con tildes, temas y tiempos)
//! ```
//!
//! Nunca se escribe nada en la carpeta: solo lectura.

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize)]
pub struct Himno {
    pub numero: u32,
    pub titulo: String,
    /// Título normalizado (minúsculas, sin tildes ni signos) para buscar.
    pub clave: String,
    /// Índice en `Biblioteca::temas`, o -1 si no tiene tema.
    pub tema: i32,
    /// Carpeta de las diapositivas, relativa a la raíz (con `/`).
    pub dir: String,
    /// Nombres de archivo de las diapositivas, en orden.
    pub diapositivas: Vec<String>,
    /// Milisegundos en los que se pasa a la diapositiva siguiente.
    pub tiempos: Vec<u32>,
    /// Audios cantados (rutas relativas). El primero es el principal.
    pub cantado: Vec<String>,
    /// Audios instrumentales (rutas relativas). El primero es el principal.
    pub instrumental: Vec<String>,
}

#[derive(Serialize)]
pub struct Tema {
    pub nombre: String,
    pub desde: u32,
    pub hasta: u32,
}

#[derive(Serialize)]
pub struct Biblioteca {
    /// Raíz real del contenido (puede ser una subcarpeta de la elegida).
    pub carpeta: String,
    pub himnos: Vec<Himno>,
    pub temas: Vec<Tema>,
    pub avisos: Vec<String>,
}

struct Meta {
    titulo: String,
    tiempos: Vec<u32>,
}

pub fn cargar(elegida: &Path) -> Result<Biblioteca, String> {
    let raiz = resolver_raiz(elegida).ok_or_else(|| {
        "No se encontró la carpeta «Letra» ni «Musica». Elija la carpeta del himnario.".to_string()
    })?;
    let mut avisos = Vec::new();

    // 1. Metadatos (opcionales): títulos con tildes, tiempos y temas.
    let (metas, temas) = match buscar_index(&raiz).and_then(|p| fs::read(p).ok()) {
        Some(bytes) => {
            let html = String::from_utf8_lossy(&bytes);
            (leer_himnos_html(&html), leer_temas_html(&html))
        }
        None => {
            avisos.push("No se encontró Resources/index.html: se usarán los nombres de carpeta.".into());
            (HashMap::new(), Vec::new())
        }
    };

    // 2 y 3. Diapositivas (cientos de carpetas: en paralelo) y audios, a la vez.
    let carpetas = listar_numerados(&raiz.join("Letra"), true);
    let hilos = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(2, 8);
    let trozo = carpetas.len().div_ceil(hilos).max(1);
    let (mut letras, cantado, instrumental) = std::thread::scope(|s| {
        let tareas: Vec<_> = carpetas
            .chunks(trozo)
            .map(|parte| s.spawn(move || parte.iter().filter_map(leer_diapositivas).collect::<Vec<_>>()))
            .collect();
        let can = s.spawn(|| agrupar_audios(&raiz, "Cantado"));
        let ins = agrupar_audios(&raiz, "Instrumental");
        let letras: HashMap<u32, (String, Vec<String>)> =
            tareas.into_iter().flat_map(|t| t.join().unwrap_or_default()).collect();
        (letras, can.join().unwrap_or_default(), ins)
    });

    // 4. Unir todo.
    let mut numeros: Vec<u32> = letras
        .keys()
        .chain(metas.keys())
        .chain(cantado.keys())
        .chain(instrumental.keys())
        .copied()
        .collect();
    numeros.sort_unstable();
    numeros.dedup();

    let mut himnos = Vec::with_capacity(numeros.len());
    for num in numeros {
        let letra = letras.remove(&num);
        let meta = metas.get(&num);
        let nombre_dir = letra.as_ref().map(|(n, _)| n.as_str());

        let titulo = meta
            .map(|m| m.titulo.clone())
            .filter(|t| !t.is_empty())
            .or_else(|| nombre_dir.map(titulo_de_nombre))
            .unwrap_or_else(|| format!("Himno {num}"));

        let elegir = |m: &HashMap<u32, Vec<Audio>>| -> Vec<String> {
            let mut v = m.get(&num).cloned().unwrap_or_default();
            // El audio cuyo nombre coincide con la carpeta de letra va primero.
            let nd = nombre_dir.unwrap_or("").trim();
            v.sort_by(|a, b| {
                (a.stem.trim() != nd, a.stem.len(), &a.stem).cmp(&(b.stem.trim() != nd, b.stem.len(), &b.stem))
            });
            // Copias del mismo archivo con otro nombre (mismo tamaño exacto): se muestra una sola.
            let mut vistos = Vec::with_capacity(v.len());
            v.into_iter()
                .filter(|a| {
                    let nuevo = !vistos.contains(&a.bytes);
                    vistos.push(a.bytes);
                    nuevo
                })
                .map(|a| a.rel)
                .collect()
        };
        let can = elegir(&cantado);
        let ins = elegir(&instrumental);

        let (dir, diapositivas) = match letra {
            Some((nombre, imgs)) => (format!("Letra/{nombre}"), imgs),
            None => {
                avisos.push(format!("Himno {num}: sin diapositivas de letra."));
                (String::new(), Vec::new())
            }
        };

        let tema = temas
            .iter()
            .position(|t| num >= t.desde && num <= t.hasta)
            .map_or(-1, |i| i as i32);

        himnos.push(Himno {
            numero: num,
            clave: normalizar(&titulo),
            titulo,
            tema,
            dir,
            diapositivas,
            tiempos: tiempos_de(num, meta),
            cantado: can,
            instrumental: ins,
        });
    }

    if himnos.is_empty() {
        return Err("La carpeta no contiene himnos.".into());
    }

    Ok(Biblioteca {
        carpeta: raiz.to_string_lossy().into_owned(),
        himnos,
        temas,
        avisos,
    })
}

/// Tiempos de cambio de diapositiva. El 614 «Amenes» viene sin tiempos en index.html (y sin cantado
/// real): portada y, a los 3 s, la diapositiva con toda la letra.
fn tiempos_de(num: u32, meta: Option<&Meta>) -> Vec<u32> {
    match meta.map(|m| m.tiempos.clone()).unwrap_or_default() {
        t if t.is_empty() && num == 614 => vec![3000],
        t => t,
    }
}

/// Acepta la carpeta del himnario o la carpeta que la contiene.
fn resolver_raiz(p: &Path) -> Option<PathBuf> {
    let es_raiz = |d: &Path| {
        d.join("Letra").is_dir() || d.join("Musica").is_dir() || d.join("Plantillas").is_dir()
    };
    if es_raiz(p) {
        return Some(p.to_path_buf());
    }
    fs::read_dir(p)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .find(|d| d.is_dir() && es_raiz(d))
}

fn buscar_index(raiz: &Path) -> Option<PathBuf> {
    [
        raiz.join("Resources").join("index.html"),
        raiz.join("HimnarioAdventista.app/Contents/Resources/Resources/index.html"),
    ]
    .into_iter()
    .find(|p| p.is_file())
}

struct Entrada {
    num: u32,
    /// Nombre sin extensión.
    nombre: String,
    ruta: PathBuf,
    bytes: u64,
}

/// Entradas `NNN - Nombre` de una carpeta.
/// Usa el tipo y tamaño que ya trae el listado (sin consultar cada archivo otra vez).
fn listar_numerados(dir: &Path, carpetas: bool) -> Vec<Entrada> {
    let Ok(rd) = fs::read_dir(dir) else { return Vec::new() };
    rd.flatten()
        .filter_map(|e| {
            let tipo = e.file_type().ok()?;
            if tipo.is_dir() != carpetas {
                return None;
            }
            let ruta = e.path();
            let nombre = if carpetas {
                e.file_name().to_string_lossy().into_owned()
            } else {
                ruta.file_stem()?.to_string_lossy().into_owned()
            };
            let num = numero_inicial(&nombre).filter(|&n| n > 0)?;
            let bytes = if carpetas { 0 } else { e.metadata().map_or(0, |m| m.len()) };
            Some(Entrada { num, nombre, ruta, bytes })
        })
        .collect()
}

fn leer_diapositivas(c: &Entrada) -> Option<(u32, (String, Vec<String>))> {
    let mut imgs: Vec<String> = fs::read_dir(&c.ruta)
        .ok()?
        .flatten()
        .filter_map(|e| {
            let n = e.file_name().to_string_lossy().into_owned();
            let l = n.to_ascii_lowercase();
            (l.ends_with(".jpg") || l.ends_with(".jpeg") || l.ends_with(".png") || l.ends_with(".webp"))
                .then_some(n)
        })
        .collect();
    if imgs.is_empty() {
        return None;
    }
    imgs.sort_by(|a, b| orden_natural(a, b));
    Some((c.num, (c.nombre.clone(), imgs)))
}

#[derive(Clone)]
struct Audio {
    stem: String,
    rel: String,
    bytes: u64,
}

fn agrupar_audios(raiz: &Path, modo: &str) -> HashMap<u32, Vec<Audio>> {
    let mut m: HashMap<u32, Vec<Audio>> = HashMap::new();
    for e in listar_numerados(&raiz.join("Musica").join(modo), false) {
        let ext = e
            .ruta
            .extension()
            .map(|x| x.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        if !matches!(ext.as_str(), "mp3" | "ogg" | "m4a" | "wav" | "opus") {
            continue;
        }
        let archivo = e.ruta.file_name().unwrap().to_string_lossy();
        m.entry(e.num).or_default().push(Audio {
            rel: format!("Musica/{modo}/{archivo}"),
            stem: e.nombre,
            bytes: e.bytes,
        });
    }
    m
}

fn numero_inicial(s: &str) -> Option<u32> {
    let d: String = s.chars().take_while(|c| c.is_ascii_digit()).collect();
    d.parse().ok()
}

/// "001 - Cantad alegres al Senor" -> "Cantad alegres al Senor"
fn titulo_de_nombre(n: &str) -> String {
    n.trim_start_matches(|c: char| c.is_ascii_digit())
        .trim_start_matches([' ', '-', '_', '.'])
        .trim()
        .to_string()
}

/// Ordena "2.jpg" antes que "10.jpg".
fn orden_natural(a: &str, b: &str) -> std::cmp::Ordering {
    match (numero_inicial(a), numero_inicial(b)) {
        (Some(x), Some(y)) if x != y => x.cmp(&y),
        _ => a.cmp(b),
    }
}

pub fn normalizar(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars().flat_map(char::to_lowercase) {
        let c = match c {
            'á' | 'à' | 'ä' | 'â' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'ñ' => 'n',
            c => c,
        };
        if c.is_alphanumeric() {
            o.push(c);
        } else if !o.is_empty() && !o.ends_with(' ') {
            o.push(' ');
        }
    }
    while o.ends_with(' ') {
        o.pop();
    }
    o
}

// ---------- Lectura mínima de index.html (sin dependencias) ----------

fn atributo<'a>(etiqueta: &'a str, nombre: &str) -> Option<&'a str> {
    let clave = format!("{nombre}=\"");
    let i = etiqueta.find(&clave)? + clave.len();
    let f = etiqueta[i..].find('"')?;
    Some(&etiqueta[i..i + f])
}

fn decodificar(s: &str) -> String {
    if !s.contains('&') {
        return s.trim().to_string();
    }
    let mut o = s.to_string();
    for (e, c) in [
        ("&aacute;", "á"), ("&eacute;", "é"), ("&iacute;", "í"), ("&oacute;", "ó"), ("&uacute;", "ú"),
        ("&Aacute;", "Á"), ("&Eacute;", "É"), ("&Iacute;", "Í"), ("&Oacute;", "Ó"), ("&Uacute;", "Ú"),
        ("&ntilde;", "ñ"), ("&Ntilde;", "Ñ"), ("&uuml;", "ü"), ("&iquest;", "¿"), ("&iexcl;", "¡"),
        ("&quot;", "\""), ("&#39;", "'"), ("&nbsp;", " "), ("&lt;", "<"), ("&gt;", ">"), ("&amp;", "&"),
    ] {
        o = o.replace(e, c);
    }
    o.trim().to_string()
}

fn leer_himnos_html(html: &str) -> HashMap<u32, Meta> {
    let mut m = HashMap::new();
    let mut resto = html;
    while let Some(i) = resto.find("class=\"himn\"") {
        let ini = resto[..i].rfind('<').unwrap_or(i);
        let fin = resto[i..].find('>').map_or(resto.len(), |f| i + f);
        let tag = &resto[ini..fin];
        resto = &resto[fin..];
        let Some(num) = atributo(tag, "data-number").and_then(|n| n.trim().parse().ok()) else {
            continue;
        };
        let tiempos = atributo(tag, "data-times")
            .unwrap_or("")
            .split(',')
            .filter_map(|t| t.trim().parse().ok())
            .collect();
        m.insert(
            num,
            Meta {
                titulo: decodificar(atributo(tag, "data-title").unwrap_or("")),
                tiempos,
            },
        );
    }
    m
}

fn leer_temas_html(html: &str) -> Vec<Tema> {
    let mut v = Vec::new();
    let mut resto = html;
    while let Some(i) = resto.find("data-range=\"") {
        resto = &resto[i + 12..];
        let Some(f) = resto.find('"') else { break };
        let rango = &resto[..f];
        let Some((a, b)) = rango.split_once('-') else { continue };
        let (Ok(desde), Ok(hasta)) = (a.trim().parse(), b.trim().parse()) else { continue };
        // Texto del <a> que sigue.
        let Some(fa) = resto.find("</a>") else { break };
        let nombre = resto[..fa].rsplit('>').next().map(decodificar).unwrap_or_default();
        v.push(Tema { nombre, desde, hasta });
    }
    v
}

#[cfg(test)]
mod pruebas {
    use super::*;

    #[test]
    fn normaliza() {
        assert_eq!(normalizar("¡Oh, cuánto amo a Cristo!"), "oh cuanto amo a cristo");
        assert_eq!(normalizar("Señor"), "senor");
    }

    #[test]
    fn lee_html() {
        let h = r##"<li id="x" class="item" data-range="1-52">
              <a href="#" title="t">Culto</a></li>
            <span class="himn" data-number="5" data-title="A ti, glorioso Dios" data-slides="7" data-times="9000,33000"></span>"##;
        let t = leer_temas_html(h);
        assert_eq!(t.len(), 1);
        assert_eq!(t[0].nombre, "Culto");
        let m = leer_himnos_html(h);
        assert_eq!(m[&5].titulo, "A ti, glorioso Dios");
        assert_eq!(m[&5].tiempos, vec![9000, 33000]);
    }

    /// Prueba con contenido real: `HIMNARIO_CONTENIDO=<carpeta> cargo test -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn contenido_real() {
        let Ok(c) = std::env::var("HIMNARIO_CONTENIDO") else { return };
        let t = std::time::Instant::now();
        let b = cargar(Path::new(&c)).expect("cargar");
        let ms = t.elapsed().as_millis();
        let sin_letra = b.himnos.iter().filter(|h| h.diapositivas.is_empty()).count();
        let sin_can = b.himnos.iter().filter(|h| h.cantado.is_empty()).count();
        let sin_ins = b.himnos.iter().filter(|h| h.instrumental.is_empty()).count();
        let sin_tiempos = b.himnos.iter().filter(|h| h.tiempos.is_empty()).count();
        let json = serde_json::to_vec(&b).unwrap().len();
        println!(
            "himnos={} temas={} sin_letra={} sin_cantado={} sin_instrumental={} sin_tiempos={} json={}KB tiempo={}ms",
            b.himnos.len(), b.temas.len(), sin_letra, sin_can, sin_ins, sin_tiempos, json / 1024, ms
        );
        for t in &b.temas {
            println!("  tema {} {}-{}", t.nombre, t.desde, t.hasta);
        }
        for n in [1u32, 457, 509, 614] {
            let h = b.himnos.iter().find(|h| h.numero == n).unwrap();
            println!("  {} «{}» diap={} t={} can={:?}", n, h.titulo, h.diapositivas.len(), h.tiempos.len(), h.cantado);
        }
        println!("avisos: {:?}", b.avisos);
        assert!(b.himnos.len() >= 614);
    }

    #[test]
    fn titulos() {
        assert_eq!(titulo_de_nombre("001 - Cantad alegres al Senor"), "Cantad alegres al Senor");
        assert_eq!(orden_natural("2.jpg", "10.jpg"), std::cmp::Ordering::Less);
    }
}
