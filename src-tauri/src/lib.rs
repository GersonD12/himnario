mod biblioteca;

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

type Res<T> = Result<T, String>;

// ---------------- Acerca de ----------------
// Datos del autor: edítelos aquí (es el único lugar).

/// Nombre del desarrollador.
const DESARROLLADOR: &str = "GPM";
/// Página web del desarrollador. Vacío = no se muestra el botón.
const SITIO_WEB: &str = "https://gersond12.github.io/";
const PROPOSITO: &str =
    "Creado con el propósito de mejorar la adoración en las iglesias: \
     una herramienta sencilla, rápida y confiable para alabar a Dios.";

#[derive(Serialize)]
struct Acerca {
    version: &'static str,
    desarrollador: &'static str,
    proposito: &'static str,
    sitio_web: &'static str,
}

#[tauri::command]
fn acerca() -> Acerca {
    Acerca {
        version: env!("CARGO_PKG_VERSION"),
        desarrollador: DESARROLLADOR,
        proposito: PROPOSITO,
        sitio_web: SITIO_WEB,
    }
}

/// Abre en el navegador solo el sitio del desarrollador (no acepta otras URL).
#[tauri::command]
fn abrir_sitio_web(app: AppHandle) -> Res<()> {
    use tauri_plugin_opener::OpenerExt;
    if SITIO_WEB.is_empty() {
        return Err("Sin sitio web configurado".into());
    }
    app.opener().open_url(SITIO_WEB, None::<&str>).map_err(texto)
}

/// Sitio recomendado de juegos bíblicos.
const CALET: &str = "https://calet.app/";

/// Abre en el navegador solo calet.app (no acepta otras URL).
#[tauri::command]
fn abrir_calet(app: AppHandle) -> Res<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_url(CALET, None::<&str>).map_err(texto)
}

fn texto<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

// ---------------- Carpeta de himnos ----------------

#[tauri::command]
async fn elegir_carpeta(app: AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .set_title("Elegir carpeta de himnos")
        .blocking_pick_folder()
        .and_then(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
}

/// Carpeta de himnos que viene dentro del instalador completo (`<instalación>/contenido`).
/// `None` en el instalador liviano.
#[tauri::command]
fn carpeta_incluida(app: AppHandle) -> Option<String> {
    let d = app.path().resource_dir().ok()?.join("contenido");
    // Con plantillas, «Letra» puede quedar vacía (y el instalador no incluye carpetas vacías).
    ["Letra", "Musica", "Plantillas"]
        .iter()
        .any(|c| d.join(c).is_dir())
        .then(|| d.to_string_lossy().into_owned())
}

#[tauri::command]
async fn cargar_biblioteca(app: AppHandle, carpeta: String) -> Res<biblioteca::Biblioteca> {
    let b = tauri::async_runtime::spawn_blocking(move || biblioteca::cargar(Path::new(&carpeta)))
        .await
        .map_err(texto)??;
    // Permite al webview leer imágenes y audio solo dentro de esta carpeta.
    app.asset_protocol_scope()
        .allow_directory(&b.carpeta, true)
        .map_err(texto)?;
    Ok(b)
}

// ---------------- Datos del usuario (JSON en la carpeta de la app) ----------------
// `config.json`: ajustes y listas. `letras-usuario.json`: letras corregidas a mano.

fn dir_datos(app: &AppHandle) -> Res<PathBuf> {
    let d = app.path().app_config_dir().map_err(texto)?;
    fs::create_dir_all(&d).map_err(texto)?;
    Ok(d)
}

fn ruta_datos(app: &AppHandle, nombre: &str) -> Res<PathBuf> {
    // Solo nombres conocidos: la interfaz no puede escribir en cualquier lugar.
    let archivo = match nombre {
        "config" => "config.json",
        "letras-usuario" => "letras-usuario.json",
        _ => return Err(format!("Datos desconocidos: {nombre}")),
    };
    Ok(dir_datos(app)?.join(archivo))
}

fn leer_json(ruta: &Path) -> serde_json::Value {
    fs::read(ruta)
        .ok()
        // Tolera la marca BOM de UTF-8 (p. ej. si se editó con el Bloc de notas).
        .and_then(|b| serde_json::from_slice(b.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&b)).ok())
        .unwrap_or(serde_json::Value::Null)
}

fn escribir_json(ruta: &Path, valor: &serde_json::Value, bonito: bool) -> Res<()> {
    let tmp = ruta.with_extension("json.tmp");
    let bytes = if bonito { serde_json::to_vec_pretty(valor) } else { serde_json::to_vec(valor) };
    fs::write(&tmp, bytes.map_err(texto)?).map_err(texto)?;
    // Reemplazo atómico: nunca queda un archivo a medio escribir.
    fs::rename(&tmp, ruta).map_err(texto)
}

#[tauri::command]
async fn datos_leer(app: AppHandle, nombre: String) -> Res<serde_json::Value> {
    Ok(leer_json(&ruta_datos(&app, &nombre)?))
}

#[tauri::command]
async fn datos_guardar(app: AppHandle, nombre: String, valor: serde_json::Value) -> Res<()> {
    escribir_json(&ruta_datos(&app, &nombre)?, &valor, nombre == "config")
}

#[tauri::command]
async fn config_leer(app: AppHandle) -> serde_json::Value {
    datos_leer(app, "config".into()).await.unwrap_or(serde_json::Value::Null)
}

#[tauri::command]
async fn config_guardar(app: AppHandle, valor: serde_json::Value) -> Res<()> {
    datos_guardar(app, "config".into(), valor).await
}

/// Lee `letras.json` (letra en texto, generada con herramientas/limpiar-letras.ps1)
/// de la carpeta de himnos. `Null` si no existe.
#[tauri::command]
async fn letras_leer(carpeta: String) -> serde_json::Value {
    tauri::async_runtime::spawn_blocking(move || leer_json(&Path::new(&carpeta).join("letras.json")))
        .await
        .unwrap_or(serde_json::Value::Null)
}

/// Lee `plantillas.json` de la carpeta de himnos: imágenes que comparten varios himnos en
/// «Imágenes originales» (su letra se dibuja encima). `Null` si no existe.
#[tauri::command]
async fn plantillas_leer(carpeta: String) -> serde_json::Value {
    tauri::async_runtime::spawn_blocking(move || leer_json(&Path::new(&carpeta).join("plantillas.json")))
        .await
        .unwrap_or(serde_json::Value::Null)
}

// ---------------- Imagen de fondo propia ----------------

fn dir_fondos(app: &AppHandle) -> Res<PathBuf> {
    let d = dir_datos(app)?.join("fondos");
    fs::create_dir_all(&d).map_err(texto)?;
    Ok(d)
}

/// Pide una imagen y la copia a la carpeta de la app (así sigue funcionando
/// aunque el original se mueva o se borre). Devuelve la ruta de la copia.
#[tauri::command]
async fn elegir_imagen_fondo(app: AppHandle) -> Res<Option<String>> {
    let Some(origen) = app
        .dialog()
        .file()
        .set_title("Elegir imagen de fondo")
        .add_filter("Imágenes", &["jpg", "jpeg", "png", "webp", "bmp", "gif"])
        .blocking_pick_file()
        .and_then(|f| f.into_path().ok())
    else {
        return Ok(None);
    };
    let ext = origen
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_else(|| "jpg".into());
    let dir = dir_fondos(&app)?;
    // Solo se guarda un fondo: se borran los anteriores.
    if let Ok(viejos) = fs::read_dir(&dir) {
        for v in viejos.flatten() {
            let _ = fs::remove_file(v.path());
        }
    }
    // Nombre nuevo cada vez para que el webview no muestre la imagen anterior en caché.
    let marca = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let destino = dir.join(format!("fondo-{marca}.{ext}"));
    fs::copy(&origen, &destino).map_err(texto)?;
    Ok(Some(destino.to_string_lossy().into_owned()))
}

// ---------------- Pantallas y proyección ----------------

#[derive(Serialize)]
struct Pantalla {
    indice: usize,
    nombre: String,
    ancho: u32,
    alto: u32,
    principal: bool,
    /// La pantalla donde está ahora la ventana de control.
    control: bool,
}

fn pos_monitor(m: &tauri::Monitor) -> (i32, i32) {
    (m.position().x, m.position().y)
}

#[tauri::command]
async fn pantallas(app: AppHandle) -> Vec<Pantalla> {
    let prim = app.primary_monitor().ok().flatten().map(|m| pos_monitor(&m));
    let ctrl = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
        .map(|m| pos_monitor(&m));
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .enumerate()
        .map(|(i, m)| Pantalla {
            indice: i,
            nombre: format!("Pantalla {}", i + 1),
            ancho: m.size().width,
            alto: m.size().height,
            principal: Some(pos_monitor(m)) == prim,
            control: Some(pos_monitor(m)) == ctrl,
        })
        .collect()
}

/// Abre (o mueve) la ventana de proyección a pantalla completa.
/// `pantalla`: índice elegido; si es `None` usa la primera pantalla distinta a la del control.
/// Devuelve `true` si la proyección quedó en la misma pantalla que el control.
#[tauri::command]
async fn proyeccion_abrir(app: AppHandle, pantalla: Option<usize>) -> Res<bool> {
    let mons = app.available_monitors().map_err(texto)?;
    let ctrl = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten());
    let pos_ctrl = ctrl.as_ref().map(pos_monitor);

    let destino = pantalla
        .and_then(|i| mons.get(i).cloned())
        .or_else(|| mons.iter().find(|m| Some(pos_monitor(m)) != pos_ctrl).cloned())
        .or(ctrl)
        .or_else(|| mons.first().cloned());
    let misma = destino.as_ref().map(pos_monitor) == pos_ctrl;

    let (win, nueva) = match app.get_webview_window("proyeccion") {
        Some(w) => (w, false),
        None => {
            let w = WebviewWindowBuilder::new(&app, "proyeccion", WebviewUrl::App("proyeccion.html".into()))
                .title("Himnario — Proyección")
                .decorations(false)
                .visible(false)
                .focused(false)
                .build()
                .map_err(texto)?;
            (w, true)
        }
    };

    if let Some(m) = destino {
        let _ = win.set_fullscreen(false);
        win.set_position(*m.position()).map_err(texto)?;
        win.set_size(*m.size()).map_err(texto)?;
    }
    win.set_fullscreen(true).map_err(texto)?;
    // Una ventana nueva se muestra sola al terminar de cargar (evita destello blanco).
    if !nueva {
        win.show().map_err(texto)?;
        if misma {
            let _ = win.set_focus();
        }
    }
    Ok(misma)
}

#[tauri::command]
async fn proyeccion_ocultar(app: AppHandle) -> Res<()> {
    if let Some(w) = app.get_webview_window("proyeccion") {
        w.hide().map_err(texto)?;
    }
    if let Some(m) = app.get_webview_window("main") {
        let _ = m.set_focus();
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // El webview puede mostrar la imagen de fondo elegida por el usuario.
            if let Ok(d) = dir_fondos(app.handle()) {
                let _ = app.asset_protocol_scope().allow_directory(&d, false);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            acerca,
            abrir_sitio_web,
            abrir_calet,
            elegir_carpeta,
            carpeta_incluida,
            cargar_biblioteca,
            config_leer,
            config_guardar,
            datos_leer,
            datos_guardar,
            letras_leer,
            plantillas_leer,
            elegir_imagen_fondo,
            pantallas,
            proyeccion_abrir,
            proyeccion_ocultar
        ])
        .on_window_event(|w, e| {
            // Cerrar el control cierra toda la app (incluida la proyección).
            if w.label() == "main" && matches!(e, WindowEvent::CloseRequested { .. }) {
                w.app_handle().exit(0);
            }
            // Cerrar la proyección solo la oculta (reabrir es instantáneo).
            if w.label() == "proyeccion" {
                if let WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    let _ = w.hide();
                    let _ = w.app_handle().emit_to("main", "proyeccion-oculta", ());
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("no se pudo iniciar Himnario");
}
