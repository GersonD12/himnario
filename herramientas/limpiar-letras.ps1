<#
  Limpia el texto que sacó ocr-letras.ps1 y genera letras.json para la app.
  Uso:  powershell -File limpiar-letras.ps1 -Entrada ocr-*.json -Salida "<carpeta de himnos>\letras.json" -Revisar revisar-letras.txt

  Correcciones (todas automáticas, sin internet):
   - Pie de la diapositiva (ícono + número o «coro»)  -> número de estrofa.
   - Renglones con sangría (continuación)             -> se unen al renglón anterior.
   - «-» o «_» al final -> «.»;  «i»/«j» antes de mayúscula -> «¡»;  «10» -> «Lo».
   - Palabras partidas («Cúmp lase») o pegadas («yfiel»), usando el vocabulario de todo el himnario.
   - Coros repetidos: si un mismo renglón aparece varias veces con diferencias, se usa la versión más común.
  Lo que sigue dudoso se anota en el archivo -Revisar para corregirlo a mano en la app.
#>
param(
  [Parameter(Mandatory)][string[]]$Entrada,
  [Parameter(Mandatory)][string]$Salida,
  [string]$Revisar,
  # Otras lecturas (otra escala o más contraste) de algunas diapositivas: se usa la mejor de cada una.
  [string[]]$Alternativas = @(),
  # Archivo donde anotar las diapositivas que siguen mal («245:3» por renglón), para releerlas.
  [string]$Malas
)
$ErrorActionPreference = 'Stop'
$ord = [StringComparer]::Ordinal

# ---------- Leer ----------
$crudo = [ordered]@{}
foreach ($patron in $Entrada) {
  foreach ($f in Get-ChildItem $patron) {
    $j = [IO.File]::ReadAllText($f.FullName, [Text.Encoding]::UTF8) | ConvertFrom-Json
    foreach ($p in $j.PSObject.Properties) { $crudo[$p.Name] = $p.Value }
  }
}
$numeros = $crudo.Keys | Sort-Object { [int]$_ }

# ---------- Elegir la mejor lectura de cada diapositiva ----------
# Puntaje: palabras conocidas (usadas en 3 o más himnos) suman, desconocidas restan.
if ($Alternativas.Count) {
  $base = New-Object 'System.Collections.Generic.Dictionary[string,int]' ([StringComparer]::Ordinal)
  foreach ($n in $numeros) {
    $vs = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)
    foreach ($d in $crudo[$n]) { foreach ($l in @($d)) { foreach ($m in [regex]::Matches([string]$l.t, '\p{L}+')) { [void]$vs.Add($m.Value.ToLowerInvariant()) } } }
    foreach ($w in $vs) { $base[$w] = 1 + $(if ($base.ContainsKey($w)) { $base[$w] } else { 0 }) }
  }
  function Puntaje($lineas) {
    $p = 0
    foreach ($l in @($lineas)) {
      if (-not $l -or $l.y -gt 600) { continue }
      foreach ($m in [regex]::Matches([string]$l.t, '\p{L}{2,}')) {
        $w = $m.Value.ToLowerInvariant()
        if ($base.ContainsKey($w) -and $base[$w] -ge 3) { $p++ } else { $p -= 2 }
      }
    }
    $p
  }
  $mejoradas = 0
  foreach ($patron in $Alternativas) {
    foreach ($f in Get-ChildItem $patron) {
      $j = [IO.File]::ReadAllText($f.FullName, [Text.Encoding]::UTF8) | ConvertFrom-Json
      foreach ($p in $j.PSObject.Properties) {
        $n = $p.Name
        if (-not $crudo.Contains($n)) { continue }
        $ds = @($p.Value)
        for ($k = 1; $k -lt $ds.Count -and $k -lt @($crudo[$n]).Count; $k++) {
          if ($null -eq $ds[$k] -or @($ds[$k]).Count -eq 0) { continue }
          if ((Puntaje $ds[$k]) -gt (Puntaje $crudo[$n][$k])) { $crudo[$n][$k] = $ds[$k]; $mejoradas++ }
        }
      }
    }
  }
  Write-Host "Diapositivas mejoradas con otra lectura: $mejoradas"
}

function Mediana($xs) {
  $a = @($xs | Sort-Object)
  if (-not $a.Count) { return 0 }
  $a[[math]::Floor($a.Count / 2)]
}

# ---------- Fase 1: renglones, pie y referencia ----------
$himnos = [ordered]@{}
$unidos = 0
foreach ($n in $numeros) {
  $diaps = @($crudo[$n])
  $ref = ''
  $diapos = New-Object System.Collections.ArrayList
  for ($k = 0; $k -lt $diaps.Count; $k++) {
    $ls = @($diaps[$k] | Where-Object { $_ -and $_.t })
    if ($k -eq 0) {
      # Portada: solo interesa la cita bíblica (el título viene del índice).
      $r = $ls | Where-Object { $_.y -gt 450 -and $_.t -match '\d' } | Select-Object -First 1
      if ($r) {
        $ref = ($r.t -split ' ' | ForEach-Object {
            if ($_ -match '\d|:') { ($_ -replace '[oO]', '0' -replace '[lI|]', '1' -replace '[zZ]', '2') } else { $_ } }) -join ' '
        $ref = $ref -replace '^[^\p{L}\d]+', '' -replace '[\-_.,;]+$', ''
      }
      [void]$diapos.Add(@{ l = @(); e = '' })
      continue
    }
    $estrofa = ''
    $cuerpo = @()
    foreach ($l in $ls) {
      if ($l.y -gt 600) {
        if ($l.t -match '(?i)coro') { $estrofa = 'Coro' }
        elseif ($l.t -match '(\d+)\s*$') {
          $d = $Matches[1]
          if ($d.Length -ge 2 -and $d[0] -eq '1') { $d = $d.Substring(1) } # el ícono se lee como «1»
          $estrofa = $d
        }
        continue
      }
      $cuerpo += $l
    }
    $hMed = Mediana ($cuerpo | Where-Object { $_.t.Length -gt 3 } | ForEach-Object { [double]$_.h })
    $cuerpo = @($cuerpo | Where-Object {
        ($_.t -replace '[^\p{L}]', '').Length -ge 2 -and ($hMed -eq 0 -or [double]$_.h -ge 0.5 * $hMed) } | Sort-Object { [double]$_.y })
    $minX = ($cuerpo | ForEach-Object { [double]$_.x } | Measure-Object -Minimum).Minimum
    $lineas = New-Object System.Collections.ArrayList
    foreach ($l in $cuerpo) {
      $sangria = [double]$l.x - $minX
      # Continuación con sangría (y que no empiece con mayúscula: eso es un verso nuevo).
      if ($lineas.Count -and $sangria -ge 12 -and $sangria -le 70 -and $l.t -cnotmatch '^[¡¿"(]?[A-ZÁÉÍÓÚÑ]') {
        $lineas[$lineas.Count - 1] = $lineas[$lineas.Count - 1] + ' ' + $l.t
        $script:unidos++
      } else { [void]$lineas.Add([string]$l.t) }
    }
    [void]$diapos.Add(@{ l = @($lineas); e = $estrofa })
  }
  $himnos[$n] = @{ ref = $ref; d = $diapos }
}

# ---------- Fase 2: arreglos de caracteres ----------
function Arreglar-Caracteres([string]$t) {
  $t = ($t -replace '\s+', ' ').Trim()
  $t = $t -replace '\s*[_\-•]+$', '.'                      # punto final leído como - _ •
  $t = $t -replace '[|•@$*„{}\\<>\[\]#+]', ''              # basura del OCR
  $t = $t -creplace '(^|[\s"(])[ij](?=[A-ZÁÉÍÓÚÑ])', '$1¡' # ¡ leído como i / j
  $t = $t -creplace '^10(?= \p{Ll})', 'Lo'
  $t = $t -creplace '(?<=\s)10(?= \p{Ll})', 'lo'
  # 1 y 0 dentro de palabras: «1a» -> «la», «a1» -> «al»
  $t = [regex]::Replace($t, '(?<![\d:])\b(?=[\p{L}01]*\p{L})(?=[\p{L}]*[01])[\p{L}01]+\b(?![\d:])', {
      param($m) $m.Value.Replace('1', 'l').Replace('0', 'o') })
  ($t -replace '\s+', ' ').Trim()
}
foreach ($n in $numeros) { foreach ($d in $himnos[$n].d) { $d.l = @($d.l | ForEach-Object { Arreglar-Caracteres $_ }) } }

# ---------- Vocabulario de todo el himnario ----------
$enHimnos = New-Object 'System.Collections.Generic.Dictionary[string,int]' $ord  # palabra -> cuántos himnos la usan
$veces = New-Object 'System.Collections.Generic.Dictionary[string,int]' $ord     # palabra -> veces en total
$formas = New-Object 'System.Collections.Generic.Dictionary[string,hashtable]' $ord
$pares = New-Object 'System.Collections.Generic.Dictionary[string,int]' $ord     # «palabra palabra» -> veces
$rePalabra = [regex]'\p{L}+'
function Contar-Vocabulario {
  $enHimnos.Clear(); $veces.Clear(); $formas.Clear(); $pares.Clear()
  foreach ($n in $numeros) {
    $vistas = New-Object 'System.Collections.Generic.HashSet[string]' $ord
    $textos = @($himnos[$n].d | ForEach-Object { $_.l }) + @($crudo[$n][0] | ForEach-Object { $_.t })
    foreach ($t in $textos) {
      $ant = $null
      foreach ($m in $rePalabra.Matches([string]$t)) {
        $w = $m.Value.ToLowerInvariant()
        if ($ant) { $pk = "$ant $w"; $pares[$pk] = 1 + $(if ($pares.ContainsKey($pk)) { $pares[$pk] } else { 0 }) }
        $ant = $w
        $veces[$w] = 1 + $(if ($veces.ContainsKey($w)) { $veces[$w] } else { 0 })
        if (-not $formas.ContainsKey($w)) { $formas[$w] = @{} }
        $formas[$w][$m.Value] = 1 + [int]$formas[$w][$m.Value]
        if ($vistas.Add($w)) { $enHimnos[$w] = 1 + $(if ($enHimnos.ContainsKey($w)) { $enHimnos[$w] } else { 0 }) }
      }
    }
  }
}
function FrecH([string]$w) { $w = $w.ToLowerInvariant(); if ($enHimnos.ContainsKey($w)) { $enHimnos[$w] } else { 0 } }
function FrecV([string]$w) { $w = $w.ToLowerInvariant(); if ($veces.ContainsKey($w)) { $veces[$w] } else { 0 } }
function FrecP([string]$a, [string]$b) { $k = $a.ToLowerInvariant() + ' ' + $b.ToLowerInvariant(); if ($pares.ContainsKey($k)) { $pares[$k] } else { 0 } }
function Forma([string]$w) {
  # La forma más usada en el himnario («jesucristo» -> «Jesucristo»).
  $f = $formas[$w.ToLowerInvariant()]
  if (-not $f) { return $w }
  ($f.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 1).Key
}
$sueltas = @('y', 'a', 'o', 'e', 'u')

function Sin-Tildes([string]$w) {
  $n = $w.Normalize([Text.NormalizationForm]::FormD)
  ([regex]::Replace($n, '\p{Mn}', '')).Normalize([Text.NormalizationForm]::FormC)
}
# palabra sin tildes -> la forma con tildes más usada (solo palabras que llevan tilde)
$conTilde = New-Object 'System.Collections.Generic.Dictionary[string,string]' $ord
function Indexar-Tildes {
  $conTilde.Clear()
  foreach ($w in @($enHimnos.Keys)) {
    $s = Sin-Tildes $w
    if ($s -ceq $w) { continue }
    if (-not $conTilde.ContainsKey($s) -or $enHimnos[$w] -gt $enHimnos[$conTilde[$s]]) { $conTilde[$s] = $w }
  }
}

# Separa una palabra pegada en palabras que aparecen juntas en otra parte del himnario
# (hasta 3 partes). «yfiel» -> «y fiel», «LoadalHijo» -> «Load al Hijo».
# Devuelve @(texto, cuántas veces aparecen juntas) o $null si no hay buena opción.
function Separar([string]$t, [int]$prof = 0) {
  $mejor = $null; $puntos = 0; $juntasMejor = 0
  for ($i = 1; $i -lt $t.Length; $i++) {
    $p = $t.Substring(0, $i); $q = $t.Substring($i)
    if ($p.Length -eq 1 -and $sueltas -notcontains $p.ToLowerInvariant()) { continue }
    $hp = FrecH $p
    if ($hp -lt 3) { continue }
    $qq = if ($q -ceq $q.ToLowerInvariant()) { Forma $q } else { $q }
    $cands = @()
    if (($q.Length -gt 1 -or $sueltas -contains $q.ToLowerInvariant()) -and (FrecH $q) -ge 3) {
      $cands += , @("$p $qq", (FrecP $p $q), [math]::Min($hp, (FrecH $q)))
    }
    if ($prof -lt 3 -and $q.Length -ge 3) {
      $r = Separar $q ($prof + 1)
      if ($r) {
        $primera = ($r[0] -split ' ')[0]
        $cands += , @("$p $($r[0])", [math]::Min((FrecP $p $primera), $r[1]), [math]::Min($hp, 3))
      }
    }
    foreach ($c in $cands) {
      if ($c[1] -lt 1) { continue }
      $s = $c[1] * $c[2]
      if ($s -gt $puntos) { $puntos = $s; $mejor = $c[0]; $juntasMejor = $c[1] }
    }
  }
  if ($mejor) { , @($mejor, $juntasMejor) } else { $null }
}

function Corregir-Linea([string]$t) {
  # Palabras partidas: «Cúmp lase» -> «Cúmplase» (se revisa cada par de palabras seguidas).
  $ch = New-Object System.Collections.Generic.List[string]
  foreach ($x in ($t -split ' ')) { $ch.Add($x) }
  for ($i = 0; $i -lt $ch.Count - 1; $i++) {
    if ($ch[$i] -notmatch '(\p{L}+)$') { continue }
    $a = $Matches[1]
    if ($ch[$i + 1] -notmatch '^(\p{L}+)') { continue }
    $b = $Matches[1]
    $ab = $a + $b
    $ha = FrecH $a; $hb = FrecH $b
    if ((FrecV $ab) -ge 1 -and (($ha -le 2 -and $hb -le 2) -or (FrecH $ab) -ge [math]::Min($ha, $hb))) {
      $ch[$i] = $ch[$i] + $ch[$i + 1]
      $ch.RemoveAt($i + 1)
      $i--
    }
  }
  $t = $ch -join ' '
  # Palabras pegadas o con letra de más/menos al inicio
  [regex]::Replace($t, '\p{L}+', {
      param($m)
      $w = $m.Value
      if ($w.Length -lt 3) { return $w }
      if ((FrecH $w) -gt 1) {
        # Error que se repite en varios himnos («alseñor»): se separa solo si las
        # dos palabras juntas son mucho más comunes que la palabra pegada.
        if ((FrecH $w) -gt 6) { return $w }
        $s = Separar $w
        if ($s -and $s[1] -ge 3 -and $s[1] -ge 3 * (FrecV $w)) { return $s[0] }
        return $w
      }
      $low = $w.ToLowerInvariant()
      # ¡ leído como i / j delante de una palabra conocida: «itierra» -> «¡tierra»
      if (($low[0] -eq 'i' -or $low[0] -eq 'j') -and (FrecH $w.Substring(1)) -ge 4) { return '¡' + $w.Substring(1) }
      # J perdida: «erusalén» -> «Jerusalén»
      if ((FrecV ('j' + $low)) -ge 2) { return Forma ('j' + $low) }
      # Tilde perdida: «Espiritu» -> «Espíritu» (solo si la forma con tilde es común)
      $sin = Sin-Tildes $low
      if ($conTilde.ContainsKey($sin)) {
        $c = $conTilde[$sin]
        if ($c -cne $low -and (FrecH $c) -ge 5) {
          $f = Forma $c
          if ($w -cmatch '^\p{Lu}') { $f = $f.Substring(0, 1).ToUpperInvariant() + $f.Substring(1) }
          return $f
        }
      }
      $s = Separar $w
      if ($s) { return $s[0] }
      $w
    })
}

Contar-Vocabulario
Indexar-Tildes
foreach ($pasada in 1, 2) {
  foreach ($n in $numeros) { foreach ($d in $himnos[$n].d) { $d.l = @($d.l | ForEach-Object { Corregir-Linea $_ }) } }
  Contar-Vocabulario
  Indexar-Tildes
}

# ---------- Citas bíblicas: nombre del libro ----------
$libros = @('Génesis', 'Éxodo', 'Levítico', 'Números', 'Deuteronomio', 'Josué', 'Jueces', 'Rut', 'Samuel', 'Reyes',
  'Crónicas', 'Esdras', 'Nehemías', 'Ester', 'Job', 'Salmo', 'Salmos', 'Proverbios', 'Eclesiastés', 'Cantares', 'Isaías',
  'Jeremías', 'Lamentaciones', 'Ezequiel', 'Daniel', 'Oseas', 'Joel', 'Amós', 'Abdías', 'Jonás', 'Miqueas', 'Nahúm',
  'Habacuc', 'Sofonías', 'Hageo', 'Zacarías', 'Malaquías', 'Mateo', 'Marcos', 'Lucas', 'Juan', 'Hechos', 'Romanos',
  'Corintios', 'Gálatas', 'Efesios', 'Filipenses', 'Colosenses', 'Tesalonicenses', 'Timoteo', 'Tito', 'Filemón',
  'Hebreos', 'Santiago', 'Pedro', 'Judas', 'Apocalipsis')
function Distancia([string]$a, [string]$b) {
  $a = (Sin-Tildes $a).ToLowerInvariant(); $b = (Sin-Tildes $b).ToLowerInvariant()
  $p = 0..$b.Length
  for ($i = 1; $i -le $a.Length; $i++) {
    $c = @($i) + (@(0) * $b.Length)
    for ($j = 1; $j -le $b.Length; $j++) {
      $costo = [int]($a[$i - 1] -ne $b[$j - 1])
      $c[$j] = [math]::Min([math]::Min($c[$j - 1] + 1, $p[$j] + 1), $p[$j - 1] + $costo)
    }
    $p = $c
  }
  $p[$b.Length]
}
function Libro-Cercano([string]$x) {
  $m = $libros | Sort-Object { Distancia $x $_ } | Select-Object -First 1
  , @($m, (Distancia $x $m))
}
foreach ($n in $numeros) {
  $toks = @(($himnos[$n].ref -replace '[|]', ' ') -split '\s+' | Where-Object { $_ })
  $himnos[$n].ref = ''
  # El libro es la palabra justo antes del capítulo (lo de antes suele ser el ícono mal leído).
  $iNum = -1
  for ($i = 0; $i -lt $toks.Count; $i++) { if ($toks[$i] -match '^\d') { $iNum = $i; break } }
  if ($iNum -lt 1) { continue }
  $lib = $toks[$iNum - 1]; $num = ''
  if ($lib -cmatch '^([1-3IL])(\p{Lu}\p{L}{2,})$') { $num = ($Matches[1] -replace '[IL]', '1'); $lib = $Matches[2] }
  elseif ($iNum -ge 2 -and $toks[$iNum - 2] -cmatch '^(1|2|3|I|II|L)$') { $num = ($toks[$iNum - 2] -replace 'II', '2' -replace '[IL]', '1') }
  $c = Libro-Cercano $lib
  if ($c[1] -gt $(if ($lib.Length -le 4) { 1 } else { 2 })) { continue }   # no se reconoce: mejor sin cita
  # Solo estos libros llevan número delante (un «I» suelto antes de «Salmo» es el ícono).
  if (@('Samuel', 'Reyes', 'Crónicas', 'Corintios', 'Tesalonicenses', 'Timoteo', 'Pedro') -notcontains $c[0] -and
    -not ($c[0] -eq 'Juan' -and $toks[$iNum - 1] -cmatch '^[1-3]')) { $num = '' }
  $capitulo = ($toks[$iNum..($toks.Count - 1)] -join ' ')
  $capitulo = [regex]::Replace($capitulo, "(?<=\d)\s*[.'’;:]+\s*(?=\d)", ':')
  $capitulo = $capitulo -replace '[^\d:,\-–\s]', '' -replace '\s+', ' '
  $himnos[$n].ref = ((@($num, $c[0], $capitulo.Trim()) | Where-Object { $_ }) -join ' ')
}

# ---------- Coros repetidos: la versión más común ----------
# Solo une versiones que difieren en espacios (mayúsculas y puntuación pueden cambiar con razón).
foreach ($n in $numeros) {
  $grupos = New-Object 'System.Collections.Generic.Dictionary[string,object]' $ord
  foreach ($d in $himnos[$n].d) {
    foreach ($t in $d.l) {
      $clave = ($t -replace '\s', '')
      if (-not $grupos.ContainsKey($clave)) { $grupos[$clave] = New-Object 'System.Collections.Generic.Dictionary[string,int]' $ord }
      $g = $grupos[$clave]; $g[$t] = 1 + $(if ($g.ContainsKey($t)) { $g[$t] } else { 0 })
    }
  }
  foreach ($d in $himnos[$n].d) {
    $d.l = @($d.l | ForEach-Object {
        $g = $grupos[($_ -replace '\s', '')]
        if ($g.Count -gt 1) { ($g.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 1).Key } else { $_ }
      })
  }
}

# ---------- Guardar ----------
$json = [ordered]@{ version = 1; origen = 'OCR de las diapositivas originales'; himnos = [ordered]@{} }
foreach ($n in $numeros) {
  $json.himnos[$n] = [ordered]@{
    ref = $himnos[$n].ref
    d   = @($himnos[$n].d | ForEach-Object { [ordered]@{ l = @($_.l); e = $_.e } })
  }
}
[IO.File]::WriteAllText($Salida, ($json | ConvertTo-Json -Depth 8 -Compress), (New-Object Text.UTF8Encoding $false))

# ---------- Lista de dudosos ----------
# Palabra «probablemente mal leída»: rara y a una letra de distancia de una palabra común,
# muy larga (palabras pegadas), sin vocales o con mayúsculas en medio.
$vecinos = New-Object 'System.Collections.Generic.HashSet[string]' $ord
# (Las diferencias en las 2 últimas letras no cuentan: suelen ser plurales o conjugaciones.)
foreach ($w in @($enHimnos.Keys)) {
  if ($enHimnos[$w] -lt 5) { continue }
  for ($i = 0; $i -lt $w.Length - 2; $i++) { [void]$vecinos.Add($w.Remove($i, 1)) }
}
$comunes = New-Object 'System.Collections.Generic.HashSet[string]' $ord
foreach ($w in @($enHimnos.Keys)) { if ($enHimnos[$w] -ge 5) { [void]$comunes.Add($w) } }
function Parece-Error([string]$w) {
  $low = $w.ToLowerInvariant()
  if ($low.Length -ge 14 -or $low -notmatch '[aeiouáéíóúü]' -or $w -cmatch '\p{Ll}\p{Lu}') { return $true }
  if ($vecinos.Contains($low)) { return $true }                    # le falta una letra
  for ($i = 0; $i -lt $low.Length - 2; $i++) {                     # le sobra una letra
    if ($comunes.Contains($low.Remove($i, 1))) { return $true }
  }
  $false
}
$total = 0; $conDudas = 0
$informe = New-Object System.Collections.ArrayList
$listaMalas = New-Object System.Collections.ArrayList
foreach ($n in $numeros) {
  $titulo = @($crudo[$n][0] | ForEach-Object { $_.t }) -join ' '
  $dudas = New-Object 'System.Collections.Generic.HashSet[string]' $ord
  $k = 0
  foreach ($d in $himnos[$n].d) {
    $malasAqui = 0; $palabras = 0
    foreach ($t in $d.l) {
      foreach ($m in $rePalabra.Matches($t)) {
        $w = $m.Value
        $palabras++
        if ($w.Length -ge 2 -and (FrecH $w) -le 1 -and $titulo.IndexOf($w, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
          $malasAqui++
          if ($w.Length -ge 3 -and (Parece-Error $w)) { [void]$dudas.Add($w) }
        }
      }
      if ($t -match '\d') { [void]$dudas.Add("«$t»"); $malasAqui += 2 }
    }
    if ($k -gt 0 -and ($malasAqui -ge 2 -or ($palabras -lt 4 -and @($crudo[$n][$k]).Count -gt 0))) { [void]$listaMalas.Add("${n}:$k") }
    $k++
  }
  $total += $dudas.Count
  if ($dudas.Count) { $conDudas++; [void]$informe.Add(('{0,3}: {1}' -f $n, (@($dudas) -join ', '))) }
}
if ($Revisar) {
  $cab = @(
    "Palabras que probablemente el OCR leyó mal (rara + parecida a una palabra común, o pegadas).",
    "Corríjalas en la app: elija el himno, active «Letra generada» en Ajustes y pulse «✎ Letra».",
    "Himnos para revisar: $conDudas de $($numeros.Count). Palabras: $total.", '')
  [IO.File]::WriteAllLines($Revisar, [string[]]($cab + $informe), (New-Object Text.UTF8Encoding $true))
}
if ($Malas) { [IO.File]::WriteAllLines($Malas, [string[]]$listaMalas) }
Write-Host ("Listo: {0} himnos, {1} renglones unidos, {2} himnos con palabras para revisar ({3} palabras), {4} diapositivas dudosas." -f $numeros.Count, $unidos, $conDudas, $total, $listaMalas.Count)
