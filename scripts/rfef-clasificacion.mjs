// Descarga la clasificación pública de la RFEF y la guarda como JSON (texto en el mismo formato que "pegar tabla" de Nexo).
// Uso: node scripts/rfef-clasificacion.mjs <salida.json>   (variables opcionales: RFEF_COMP, RFEF_GRUPO, RFEF_JORNADA)
// La web exige una cookie de sesión: se pide primero la página, se guarda la cookie y se reenvía.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const q = { prim: '1000120', comp: process.env.RFEF_COMP || '33836170', grupo: process.env.RFEF_GRUPO || '33836171', jor: process.env.RFEF_JORNADA || '' }
const BASE = 'https://resultados.rfef.es/pnfg/NPcd/'
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; nexo-clasificacion)' }

const decodificar = async (r) => {
  const b = new Uint8Array(await r.arrayBuffer())
  const u = new TextDecoder('utf-8').decode(b)
  return u.includes('�') ? new TextDecoder('windows-1252').decode(b) : u
}
const ACENTOS = { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú' }
const entidades = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&([aeiouAEIOU])acute;/g, (_, v) => ACENTOS[v]).replace(/&ntilde;/g, 'ñ').replace(/&Ntilde;/g, 'Ñ')

export function tablaDesdeHtml(html) {
  const filas = []
  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const c = [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((x) => entidades(x[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim())
    const i = c.findIndex((x) => /^\d{1,2}$/.test(x))
    const r = c.slice(i + 1)
    // pos, equipo, Pts, 4 de casa, 4 de fuera, F, C: solo la tabla con casa/fuera (11 números tras el nombre).
    if (i >= 0 && i <= 1 && r.length >= 12 && r.slice(1, 12).every((x) => /^\d+$/.test(x))) filas.push([c[i], r[0], ...r.slice(1, 12)].join('\t'))
  }
  const vistos = new Set()
  return filas.filter((l) => { const e = l.split('\t')[1]; return vistos.has(e) ? false : vistos.add(e) })
}

// tablas: líneas de la clasificación tras cada jornada (acumuladas). Devuelve { equipo: ['3-1', '2-2', …] } con
// los marcadores (a favor-en contra) de cada partido jugado, en orden. Una jornada de descanso no añade nada.
export function formaDeTablas(tablas = []) {
  const leer = (l) => { const c = l.split('	'); const n = c.slice(2).map(Number); return [c[1], { pj: n[1] + n[5], gf: n[9], gc: n[10] }] }
  const out = {}
  let previa = new Map()
  for (const t of tablas) {
    const actual = new Map(t.map(leer))
    for (const [eq, v] of actual) {
      const p = previa.get(eq) || { pj: 0, gf: 0, gc: 0 }
      if (v.pj === p.pj + 1) (out[eq] ||= []).push(`${v.gf - p.gf}-${v.gc - p.gc}`)
    }
    previa = actual
  }
  return out
}

// Escudos { equipo: url } de la página de jornadas de la RFEF (cada equipo lleva su imagen junto al nombre).
export function escudosDesdeHtml(html) {
  const out = {}
  const poner = (nombre, url) => { const n = entidades(nombre.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim(); if (n && url.startsWith('https://') && !out[n]) out[n] = url }
  // Local: imagen y luego nombre. Visitante: nombre y luego imagen.
  for (const m of html.matchAll(/<img[^>]*src="?([^"\s>]+)"?[^>]*escudo_widget2[^>]*>[\s\S]{0,200}?<h4>([\s\S]*?)<\/h4>/gi)) poner(m[2], m[1])
  for (const m of html.matchAll(/<h4>([^<]*)<\/h4>(?:(?!<h4)[\s\S]){0,300}?escudo_widgetV>\s*<img[^>]*src="?([^"\s>]+)/gi)) poner(m[1], m[2])
  return out
}

// Partidos de una página de jornada: [{ l, v, f: '2026-12-05', h: '16:00' }].
export function partidosDesdeHtml(html) {
  const texto = (s) => entidades(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
  return html.split(/class="?escudo_widgetL\b/).slice(1).flatMap((b) => {
    const [l, v] = ['font_widgetL', 'font_widgetV'].map((c) => b.match(new RegExp(`class="?${c}"?[^>]*>\\s*<h4>([\\s\\S]*?)</h4>`))?.[1])
    if (!l || !v) return []
    const f = b.match(/(\d{2})-(\d{2})-(\d{4})/)
    return [{ l: texto(l), v: texto(v), f: f ? `${f[3]}-${f[2]}-${f[1]}` : '', h: b.match(/class="?horario[^>]*>\s*(\d{1,2}:\d{2})/)?.[1] || '' }]
  })
}

// La web oculta los marcadores: salen de restar la clasificación de la jornada anterior a la de esta.
export function conResultados(partidos, tablas) {
  const leer = (t = []) => new Map(t.map((l) => { const c = l.split('\t'); const n = c.slice(2).map(Number); return [c[1], { pj: n[1] + n[5], gf: n[9], gc: n[10] }] }))
  return Object.fromEntries(Object.entries(partidos).map(([j, lista]) => {
    const antes = leer(tablas[j - 1])
    const despues = leer(tablas[j])
    const marcador = (eq) => { const d = despues.get(eq); const a = antes.get(eq) || { pj: 0, gf: 0, gc: 0 }; return d && (Number(j) === 1 || antes.size) && d.pj === a.pj + 1 ? [d.gf - a.gf, d.gc - a.gc] : null }
    return [j, lista.map((p) => { const x = marcador(p.l); const y = marcador(p.v); return x && y && x[0] === y[1] && x[1] === y[0] ? { ...p, r: `${x[0]}-${x[1]}` } : p })]
  }))
}

// cache: tablas de jornadas ya bajadas { n: filas }. La RFEF corta tras unas 10 peticiones, así que cada ejecución pide solo lo que falta.
export async function descargar(cache = {}, cachePartidos = {}) {
  let cookie = ''
  // Las redirecciones se siguen a mano: la cookie de sesión llega en una redirección intermedia.
  const pedir = async (url) => {
    for (let n = 0; n < 6; n++) {
      const r = await fetch(url, { headers: { ...UA, cookie }, redirect: 'manual' })
      const sc = r.headers.getSetCookie?.() || []
      if (sc.length) cookie = [cookie, ...sc.map((x) => x.split(';')[0])].filter(Boolean).join('; ')
      const sig = r.headers.get('location')
      if (r.status >= 300 && r.status < 400 && sig) { url = new URL(sig, url).href; continue }
      return decodificar(r)
    }
    throw new Error('Demasiadas redirecciones en la web de la RFEF.')
  }
  const urlJornada = `${BASE}NFG_CmpJornada?cod_primaria=${q.prim}&CodCompeticion=${q.comp}&CodGrupo=${q.grupo}&CodTemporada=22${q.jor ? `&CodJornada=${q.jor}` : ''}`
  const paginaJornada = await pedir(urlJornada)
  const jornada = q.jor
  const html = await pedir(`${BASE}NFG_VisClasificacion?cod_primaria=${q.prim}${jornada ? `&codjornada=${jornada}` : ''}&codcompeticion=${q.comp}&codgrupo=${q.grupo}`)
  const filas = tablaDesdeHtml(html)
  if (filas.length < 8) throw new Error(`La RFEF devolvió ${filas.length} filas: la web ha cambiado o pide otra sesión. Respuesta (${html.length} bytes): ${html.replace(/\s+/g, ' ').slice(0, 300)}`)
  const jornadaMax = Math.max(...filas.map((l) => { const n = l.split('	').map(Number); return n[3] + n[7] }))
  // Forma de cada equipo: la tabla de cada jornada es acumulada; restando una de otra salen los marcadores exactos.
  let forma
  const guardadas = { ...cache }
  try {
    const tablas = []
    for (let j = 1; j < jornadaMax; j++) {
      // La última cerrada se vuelve a pedir siempre: pueden llegar resultados con retraso.
      if (guardadas[j] && j < jornadaMax - 1) { tablas.push(guardadas[j]); continue }
      // La RFEF devuelve páginas vacías si se le pide muy seguido: pausa, sesión nueva y otro intento.
      let t = []
      for (let n = 0; n < 4 && t.length < 8; n++) {
        await new Promise((r) => setTimeout(r, n ? 15000 : 1500))
        if (n) { cookie = ''; await pedir(urlJornada) }
        t = tablaDesdeHtml(await pedir(`${BASE}NFG_VisClasificacion?cod_primaria=${q.prim}&codjornada=${j}&codcompeticion=${q.comp}&codgrupo=${q.grupo}`))
      }
      // Con un hueco la forma saldría incompleta y con partidos viejos como «últimos»: mejor conservar la anterior.
      if (t.length < 8) throw new Error(`jornada ${j} vacía`)
      tablas.push(t)
      guardadas[j] = t
    }
    tablas.push(filas)
    forma = formaDeTablas(tablas)
  } catch (e) { console.error('Sin forma de los equipos:', e.message) } // se publica solo la tabla
  // Calendario: siempre la última jornada y la siguiente; del resto, unas pocas por ejecución hasta tenerlas todas.
  const partidos = { ...cachePartidos }
  const total = (filas.length - 1) * 2
  const faltan = Array.from({ length: total }, (_, i) => i + 1).filter((j) => !partidos[j]).sort((a, b) => Math.abs(a - jornadaMax) - Math.abs(b - jornadaMax))
  for (const j of [...new Set([jornadaMax + 1, jornadaMax, ...faltan])].filter((j) => j <= total).slice(0, 6)) {
    await new Promise((r) => setTimeout(r, 1500))
    const lista = partidosDesdeHtml(await pedir(`${urlJornada}&CodJornada=${j}`).catch(() => ''))
    if (!lista.length) break // la RFEF ha cortado: el resto, en la siguiente ejecución
    partidos[j] = lista
  }
  return { partidos: conResultados(partidos, { ...guardadas, [jornadaMax]: filas }), actualizado: new Date().toISOString(), jornada: Math.max(...filas.map((l) => { const n = l.split('	').map(Number); return n[3] + n[7] })), texto: filas.join('\n'), ...(forma ? { forma } : {}), escudos: escudosDesdeHtml(paginaJornada), tablas: guardadas }
}

// La web de la RFEF no deja que Nexo descargue sus imágenes (sin CORS): se guarda una copia en escudos/ y se publica esa dirección.
const PUBLICADO = 'https://raw.githubusercontent.com/impablo13-gif/nexo-datos/main/escudos/'
export async function copiarEscudos(escudos, carpeta) {
  mkdirSync(carpeta, { recursive: true })
  const out = {}
  for (const [equipo, url] of Object.entries(escudos)) {
    out[equipo] = url
    if (url.startsWith(PUBLICADO)) continue
    const archivo = path.posix.basename(new URL(url).pathname).replace(/[^\w.-]/g, '_').toLowerCase()
    const destino = path.join(carpeta, archivo)
    try {
      if (!existsSync(destino)) {
        const r = await fetch(url, { headers: UA })
        if (!r.ok || !r.headers.get('content-type')?.startsWith('image/')) throw new Error(`HTTP ${r.status}`)
        writeFileSync(destino, new Uint8Array(await r.arrayBuffer()))
      }
      out[equipo] = PUBLICADO + archivo
    } catch (e) { console.error(`Sin copia del escudo de ${equipo}:`, e.message) } // queda la dirección original
  }
  return out
}

// Motivo para no publicar la tabla nueva, o '' si es creíble frente a la guardada.
export function noCreible(datos, previo) {
  if (!previo?.texto) return ''
  const n = (d) => d.texto.split('\n').length
  if (n(datos) < n(previo)) return `trae ${n(datos)} equipos y había ${n(previo)}`
  if (datos.jornada < previo.jornada) return `es de la jornada ${datos.jornada} y ya teníamos la ${previo.jornada}`
  return ''
}

// La RFEF responde vacío a ratos: con una tabla guardada de hace menos de este margen basta un aviso; más vieja, falla y avisa por correo.
const HORAS_MARGEN = 24

if (process.argv[1] && process.argv[1].endsWith('rfef-clasificacion.mjs')) {
  const salida = process.argv[2] || 'clasificacion.json'
  let previo = {}
  try { previo = JSON.parse(readFileSync(salida, 'utf8')) } catch { /* primera vez */ }
  let datos
  try {
    for (let n = 1; ; n++) { // 4 intentos, cada vez más espaciados
      try { datos = await descargar(previo.tablas, previo.partidos); break } catch (e) { if (n === 4) throw e; await new Promise((r) => setTimeout(r, n * 20000)) }
    }
    const motivo = noCreible(datos, previo)
    if (motivo) throw new Error(`Tabla descartada: ${motivo}.`)
  } catch (e) {
    const horas = (Date.now() - Date.parse(previo.actualizado)) / 3600000
    if (!(horas < HORAS_MARGEN)) throw e
    console.log(`::warning::${e.message} Se conserva la clasificación de hace ${horas.toFixed(1)} h.`)
    process.exit(0)
  }
  if (!datos.forma && previo.forma) datos.forma = previo.forma
  if (!Object.keys(datos.escudos).length && previo.escudos) datos.escudos = previo.escudos
  datos.escudos = await copiarEscudos(datos.escudos, path.join(path.dirname(salida), 'escudos'))
  writeFileSync(salida, JSON.stringify(datos, null, 1) + '\n')
  console.log(`${datos.texto.split('\n').length} equipos, jornada ${datos.jornada} → ${salida}`)
}
