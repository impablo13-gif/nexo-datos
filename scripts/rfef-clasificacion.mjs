// Descarga la clasificación pública de la RFEF y la guarda como JSON (texto en el mismo formato que "pegar tabla" de Nexo).
// Uso: node scripts/rfef-clasificacion.mjs <salida.json>   (variables opcionales: RFEF_COMP, RFEF_GRUPO, RFEF_JORNADA)
// La web exige una cookie de sesión: se pide primero la página, se guarda la cookie y se reenvía.
import { writeFileSync } from 'node:fs'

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

export async function descargar() {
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
  await pedir(`${BASE}NFG_CmpJornada?cod_primaria=${q.prim}&CodCompeticion=${q.comp}&CodGrupo=${q.grupo}&CodTemporada=22${q.jor ? `&CodJornada=${q.jor}` : ''}`)
  const jornada = q.jor
  const html = await pedir(`${BASE}NFG_VisClasificacion?cod_primaria=${q.prim}${jornada ? `&codjornada=${jornada}` : ''}&codcompeticion=${q.comp}&codgrupo=${q.grupo}`)
  const filas = tablaDesdeHtml(html)
  if (filas.length < 8) throw new Error(`La RFEF devolvió ${filas.length} filas: la web ha cambiado o pide otra sesión. Respuesta (${html.length} bytes): ${html.replace(/\s+/g, ' ').slice(0, 300)}`)
  return { actualizado: new Date().toISOString(), jornada: Math.max(...filas.map((l) => { const n = l.split('	').map(Number); return n[3] + n[7] })), texto: filas.join('\n') }
}

if (process.argv[1] && process.argv[1].endsWith('rfef-clasificacion.mjs')) {
  const salida = process.argv[2] || 'clasificacion.json'
  let datos
  for (let n = 1; ; n++) { // la web de la RFEF falla de vez en cuando: 3 intentos
    try { datos = await descargar(); break } catch (e) { if (n === 3) throw e; await new Promise((r) => setTimeout(r, 5000)) }
  }
  writeFileSync(salida, JSON.stringify(datos, null, 1) + '\n')
  console.log(`${datos.texto.split('\n').length} equipos, jornada ${datos.jornada} → ${salida}`)
}
