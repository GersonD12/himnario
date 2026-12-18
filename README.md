# Himnario

Aplicación ligera y rápida para buscar, reproducir y proyectar himnos en la iglesia. Funciona sin internet.

Hecha con **Rust + Tauri 2**: el programa pesa unos pocos MB y usa el motor web que ya viene con Windows (WebView2).

**[⬇ Descargar Himnario para Windows](https://github.com/GersonD12/himnario/releases/latest)** (instalador completo, 1,25 GB, con los himnos incluidos)

> El código de este repositorio **no incluye** letras ni audios; el instalador completo sí los trae. Se puede compilar de dos formas:
> - **Completo** (~1,25 GB): trae los himnos dentro; se instala y listo. Es el que se publica en la página de descargas.
>   Se genera a partir de una carpeta de himnos propia (ver «Instalador completo»).
> - **Liviano** (~1,5 MB): sin himnos; cada iglesia elige su propia carpeta.

## Instalar (Windows 10/11, 64 bits)

1. **Descargar** `Himnario_x.y.z_x64-setup.exe` de la [página de descargas](https://github.com/GersonD12/himnario/releases/latest) (en *Assets*).
2. **Instalar**: doble clic → Siguiente → Instalar. No pide permisos de administrador.
   Si aparece «Windows protegió su PC», pulse **Más información → Ejecutar de todas formas** (el instalador no tiene firma digital).
3. **Abrir**: los himnos ya vienen incluidos. Con el instalador liviano, pulse **«Elegir carpeta de himnos»** y seleccione la carpeta
   del himnario (la que contiene `Letra` y `Musica`), o arrástrela a la ventana. La app la recuerda.

## Uso rápido

| Acción | Cómo |
|---|---|
| Ir a un himno | Escriba el número (p. ej. `245`) y pulse **Enter** |
| Buscar por título | Escriba en el buscador (no importan tildes ni mayúsculas) |
| Siguiente / anterior diapositiva | **→ / ←**, **Av Pág / Re Pág** o clic en la vista previa |
| Reproducir / pausa | **Espacio** o **K** |
| Silenciar | **M** |
| Proyectar | **F5** o **F** (botón de la esquina inferior derecha de la vista) |
| Mostrar / ocultar las diapositivas | **T** |
| Elegir la pantalla de proyección, pantalla negra o blanca | menú de la **tuerca** en la barra de reproducción |
| Quitar proyección | **Esc** |
| Pantalla negra / blanca | **N** / **B** |
| Abrir y reproducir un himno | clic en el himno |
| Agregar a la lista | **+** o clic derecho en el himno |
| Mostrar / ocultar la lista | **L** o el botón «Lista» |

- **Una pantalla:** F5 muestra la proyección a pantalla completa; Esc vuelve al control.
- **Dos pantallas (proyector):** la proyección va sola a la otra pantalla. En **⚙ Ajustes** puede elegir cuál.
- **Modos de audio** (se recuerdan por himno): Solo letra · Instrumental · Cantado. Con audio, la letra avanza sola.
- **Listas:** agregue himnos, reordénelos arrastrando, mézclelos y guárdelos con un nombre. Al terminar un himno, sigue el próximo.
- **Letra generada:** en **⚙ Ajustes → Letra en pantalla** elija entre las *imágenes originales* o la *letra generada*
  (texto con fondo, tipo de letra, tamaño, color, alineación y sombra a su gusto). Requiere `letras.json` en la carpeta
  de himnos (ver abajo). Si encuentra un error en la letra, pulse **✎ Letra** para corregirlo; la corrección se guarda
  en la carpeta de la app y no toca los archivos originales.

## Generar `letras.json` (una sola vez, técnicos)

La letra en texto se saca de las diapositivas con el reconocimiento de texto (OCR) que trae Windows, en español.
No usa internet.

```powershell
cd himnario\herramientas
# 1. Leer todas las diapositivas (unos 20 min; se puede repartir en varias ventanas con -Desde/-Hasta)
powershell -File ocr-letras.ps1 -Carpeta "<carpeta de himnos>" -Salida ocr-1.json
# 2. Limpiar y guardar letras.json en la carpeta de himnos
powershell -File limpiar-letras.ps1 -Entrada ocr-*.json -Salida "<carpeta de himnos>\letras.json" -Revisar revisar-letras.txt -Malas malas.txt
# 3. (Opcional) Releer las diapositivas dudosas con otras variantes y repetir el paso 2 con -Alternativas alt-*.json
powershell -File ocr-letras.ps1 -Carpeta "<carpeta>" -Salida alt-contraste.json -Solo malas.txt -Contraste
powershell -File ocr-letras.ps1 -Carpeta "<carpeta>" -Salida alt-e3.json -Solo malas.txt -Escala 3
```

`revisar-letras.txt` lista las palabras que probablemente se leyeron mal, para corregirlas en la app.

## Formato de la carpeta de himnos

```
<carpeta>/
  Letra/001 - Título/01.jpg, 02.jpg, …   diapositivas (01 = portada)
  Musica/Cantado/001 - Título.mp3
  Musica/Instrumental/001 - Título.mp3
  Resources/index.html                    (opcional) títulos con tildes, temas y tiempos de cada diapositiva
  letras.json                             (opcional) letra en texto, para la «letra generada»
```

La app **solo lee** esa carpeta; nunca la modifica.

## Compilar (técnicos)

Requisitos: [Rust](https://rustup.rs), Visual Studio Build Tools (C++), y `cargo install tauri-cli --version "^2" --locked`.

```powershell
cd himnario
cargo tauri icon app-icon.png   # solo la primera vez
cargo tauri build               # instalador en src-tauri/target/release/bundle/nsis/
cargo tauri dev                 # modo desarrollo
cd src-tauri; cargo test        # pruebas del lector de carpetas
```

### Instalador completo (con los himnos dentro)

Requiere FFmpeg (`winget install Gyan.FFmpeg.Essentials`). El audio se convierte a Opus 48 kbps
(≈ ⅓ del tamaño del MP3 original, misma calidad al oído para el templo).

```powershell
cd himnario
# 1. Preparar contenido-app/ (diapositivas, índice, letras.json y audio en Opus). Se puede repetir: solo convierte lo nuevo.
powershell -File herramientas\empaquetar-contenido.ps1 -Carpeta "<carpeta de himnos>"
# 2. Compilar con el contenido dentro
cargo tauri build --config src-tauri/tauri.contenido.conf.json
```

Al abrirse, la app usa los himnos incluidos; en **⚙ Ajustes** se puede elegir otra carpeta o volver a «Usar incluidos».

## Licencia

Código: [GNU GPL v3](LICENSE).

Esta licencia cubre solo el código. El desarrollador no posee derechos sobre ninguna letra ni música de los himnos; pertenecen a sus
respectivos autores. La aplicación se comparte únicamente con el fin de dar a conocer la Palabra de Dios.
