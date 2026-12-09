/* App de viaje en moto · estática. Cada viaje vive en viajes/<id>/ (viaje.json es la fuente de
   verdad, mas tracks/, gpx/, radares.json y gasolineras.json); viajes/index.json dice cual es el
   activo y ?viaje=<id> abre otro. Lo que el usuario apunta se guarda en localStorage. Sin build. */
'use strict';

const APP_VERSION = 'v4.8.0';   // debe coincidir con VERSION en sw.js: si no, el movil tiene codigo viejo
/* Del dispositivo, comunes a todos los viajes */
const CONTACTOS_KEY = 'viaje-nx500-contactos'; // telefonos personales y poliza: solo en este dispositivo
const TEMA_KEY = 'viaje-nx500-tema';           // auto | light | dark
const IOS_HINT_KEY = 'viaje-nx500-ios-hint';
/* De cada viaje: claves() les pone el sufijo @<id>. El primer viaje las conserva sin sufijo,
   que es como estan guardadas en el movil desde antes de que hubiera varios viajes. */
const LEGADO = '2026-09-cazorla';
const CLAVES_BASE = { STORAGE_KEY: 'viaje-nx500-v3-checks', DIARIO_KEY: 'viaje-nx500-diario', GASTOS_KEY: 'viaje-nx500-gastos',
  REPOSTAJES_KEY: 'viaje-nx500-repostajes', PUEBLOS_KEY: 'viaje-nx500-pueblos', METEO_KEY: 'viaje-nx500-meteo',
  METEO_H_KEY: 'viaje-nx500-meteo-horas', GASOLINA_KEY: 'viaje-nx500-gasolina' };
let STORAGE_KEY, DIARIO_KEY, GASTOS_KEY, REPOSTAJES_KEY, PUEBLOS_KEY, METEO_KEY, METEO_H_KEY, GASOLINA_KEY;
function claves() {
  const suf = V.id && V.id !== LEGADO ? `@${V.id}` : '';
  ({ STORAGE_KEY, DIARIO_KEY, GASTOS_KEY, REPOSTAJES_KEY, PUEBLOS_KEY, METEO_KEY, METEO_H_KEY, GASOLINA_KEY } =
    Object.fromEntries(Object.entries(CLAVES_BASE).map(([k, v]) => [k, v + suf])));
}
const V = { id: null, base: '', indice: null };   // viaje abierto: id, carpeta ('viajes/<id>/') e indice
/* Ruta de un fichero del viaje (track, gpx, radares...) a partir de lo que pone el JSON. */
function rutaViaje(p) { return !p || /^(https?:)?\/\//.test(p) ? p : V.base + p; }
function nombreCorto() { return (D.data && D.data.proyecto && (D.data.proyecto.nombre_corto || D.data.proyecto.nombre)) || 'Viaje en moto'; }
claves();
const D = { data: null, checks: {}, pos: null };
function lsGet(k, def) { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch (e) { return def; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } }
function norm(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }

/* ---------- utilidades ---------- */
function loadChecks() { try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch (e) { return {}; } }
function saveChecks() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(D.checks)); } catch (e) { /* sin almacenamiento */ } }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function todayISO() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function daysBetween(a, b) { return Math.round((Date.UTC(...b.split('-').map((n, i) => i === 1 ? n - 1 : +n)) - Date.UTC(...a.split('-').map((n, i) => i === 1 ? n - 1 : +n))) / 86400000); }
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function fmtFecha(iso) { const [, m, d] = iso.split('-'); return `${+d} ${MESES[+m - 1]}`; }
function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
function human(key) { return cap(String(key).replace(/_/g, ' ')); }
function telLink(tel) { return tel ? `<a class="tel" href="tel:${esc(String(tel).replace(/\s+/g, ''))}">${esc(tel)}</a>` : '<span class="muted">sin teléfono</span>'; }
function mapsSearch(q) { return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`; }
function mapsDir(q) { return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q)}&travelmode=driving`; }
/* Horas "HH:MM" o "HH:MM-HH:MM" (se usa el inicio) -> minutos desde medianoche. */
function horaMin(s) { const m = /(\d{1,2}):(\d{2})/.exec(String(s || '')); return m ? (+m[1]) * 60 + (+m[2]) : null; }
function ahoraMin() { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); }
function fmtHM(min) { return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`; }
/* Orto y ocaso (algoritmo NOAA simplificado, precision de ~2 min). Devuelve horas locales "HH:MM". */
/* Orto y ocaso en hora local de tz (por defecto la del viaje). */
function solDia(lat, lon, iso, tz) {
  const [y, m, d] = iso.split('-').map(Number);
  const n = Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 0)) / 86400000);
  const rad = Math.PI / 180;
  const calc = (rise) => {
    const lngH = lon / 15, t = n + ((rise ? 6 : 18) - lngH) / 24;
    const M = (0.9856 * t) - 3.289;
    let L = M + (1.916 * Math.sin(M * rad)) + (0.020 * Math.sin(2 * M * rad)) + 282.634; L = (L + 360) % 360;
    let RA = Math.atan(0.91764 * Math.tan(L * rad)) / rad; RA = (RA + 360) % 360;
    RA += (Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90); RA /= 15;
    const sinDec = 0.39782 * Math.sin(L * rad), cosDec = Math.cos(Math.asin(sinDec));
    const cosH = (Math.cos(90.833 * rad) - (sinDec * Math.sin(lat * rad))) / (cosDec * Math.cos(lat * rad));
    if (cosH > 1 || cosH < -1) return null;
    let H = rise ? 360 - Math.acos(cosH) / rad : Math.acos(cosH) / rad; H /= 15;
    const T = H + RA - (0.06571 * t) - 6.622;
    const UT = (((T - lngH) % 24) + 24) % 24;
    const date = new Date(Date.UTC(y, m - 1, d, 0, 0, 0) + UT * 3600000);
    return date.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: tz || (D.data && D.data.meteo && D.data.meteo.zona_horaria) || 'Europe/Madrid' });
  };
  return { orto: calc(true), ocaso: calc(false) };
}
function dots(n, max = 5) { return `<span class="dots d${n}" title="${n}/${max}">${'●'.repeat(n)}${'○'.repeat(max - n)}</span>`; }
function tipoInfo(t) { const m = t.startsWith('montaña'); return { icon: m ? '⛰️' : '☀️', cls: m ? 'mount' : 'hot', label: human(t) }; }
function list(items) { return `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`; }
const EUR = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
function fmtEur(v, aprox) { return (aprox ? '≈ ' : '') + EUR.format(v); }
function fmtVal(k, v) {
  if (Array.isArray(v)) return esc(v.join(', '));
  if (typeof v === 'number') {
    if (/precio.*eur|_eur_/.test(k) || /_eur$/.test(k)) return fmtEur(v);
    if (k === 'altitud_m') return `${v} m`;
  }
  return esc(v);
}

/* ---------- checklists persistentes ---------- */
function checkItem(key, label, sub) {
  const on = !!D.checks[key];
  return `<label class="check${on ? ' done' : ''}"><input type="checkbox" data-key="${esc(key)}"${on ? ' checked' : ''}><span class="check-text">${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</span></label>`;
}
function progress(keys) {
  const done = keys.filter((k) => D.checks[k]).length;
  const full = keys.length > 0 && done === keys.length;
  return `<span class="progress${full ? ' full' : ''}">${done}/${keys.length}</span>`;
}
function bar(keys) {
  const done = keys.filter((k) => D.checks[k]).length;
  const pct = keys.length ? Math.round((done / keys.length) * 100) : 0;
  return `<div class="bar"><i style="width:${pct}%"></i></div>`;
}
function confirmarKeys(dia) { const a = dia.alojamiento; return (a && a.pendiente_confirmar || []).map((t) => `confirmar|${dia.dia}|${t}`); }
/* Un elemento de lista puede ser un texto o { que, hecho }; los hechos cuentan como marcados. */
function itemObj(x) { return typeof x === 'string' ? { que: x } : x; }
function previaItems(g) { return D.data.checklist_previa[g].map(itemObj); }
function previaKeys() { const c = D.data.checklist_previa; return Object.keys(c).flatMap((g) => previaItems(g).map((t) => `previa|${g}|${t.que}`)); }
function marcarHechos() {
  const c = D.data.checklist_previa; let n = 0;
  Object.keys(c).forEach((g) => previaItems(g).forEach((t) => { if (t.hecho && !D.checks[`previa|${g}|${t.que}`]) { D.checks[`previa|${g}|${t.que}`] = true; n++; } }));
  (D.data.compras_pendientes || []).forEach((x) => { if (x.hecho && !D.checks[`compra|${x.que}`]) { D.checks[`compra|${x.que}`] = true; n++; } });
  if (n) saveChecks();
}

/* Telefonos personales guardados solo en el navegador, nunca en el repositorio. */
function contactosLocales() { try { return JSON.parse(localStorage.getItem(CONTACTOS_KEY)) || {}; } catch (e) { return {}; } }
function setContactoLocal(k, tel) {
  const c = contactosLocales();
  if (tel) c[k] = tel; else delete c[k];
  try { localStorage.setItem(CONTACTOS_KEY, JSON.stringify(c)); } catch (e) { /* sin almacenamiento */ }
}
/* Devuelve el contacto con el telefono local incorporado si lo hay. */
function contacto(k) {
  const c = D.data.contactos[k];
  if (c && typeof c === 'object' && c.local) { const tel = contactosLocales()[k]; return tel ? { ...c, telefono: tel } : c; }
  return c;
}

/* Un contacto puede ser un texto (telefono o "PENDIENTE: ...") o un objeto
   { nombre|compania, telefono, nota }. Sin telefono se muestra como pendiente. */
function contactoPendiente(c) { return typeof c === 'string' ? /^PENDIENTE/i.test(c) : !c.telefono; }
function contactoHTML(c) {
  if (typeof c === 'string') return contactoPendiente(c) ? `<span class="badge warn">Pendiente</span> <small>${esc(c.replace(/^PENDIENTE:\s*/i, ''))}</small>` : telLink(c);
  const quien = c.nombre || c.compania;
  const alt = c.telefonos_alternativos && c.telefonos_alternativos.length ? `<br><small>También: ${c.telefonos_alternativos.map(telLink).join(' · ')}</small>` : '';
  const pol = c.poliza_local ? contactosLocales()[`${c._k || 'seguro_asistencia'}:poliza`] : '';
  const nota = alt + (pol ? `<br><small>Póliza nº <b>${esc(pol)}</b> (guardada en este móvil)</small>` : '') + (c.nota ? `<br><small>${esc(c.nota.replace(/^PENDIENTE:\s*/i, ''))}</small>` : '');
  if (!c.telefono) return `${quien ? `<b>${esc(quien)}</b> ` : ''}<span class="badge warn">${c.local ? 'Sin guardar en este móvil' : 'Pendiente'}</span>${nota}`;
  return `${quien ? `${esc(quien)}: ` : ''}${telLink(c.telefono)}${nota}`;
}

/* Botones grandes de llamada: 112, casa, seguro y alojamiento de hoy o el proximo. */
function quickCalls() {
  const c = D.data.contactos, it = D.data.itinerario, today = todayISO();
  const btn = (icon, label, tel, sub, cls = '') => tel
    ? `<a class="call ${cls}" href="tel:${esc(String(tel).replace(/\s+/g, ''))}"><span class="call-icon">${icon}</span><b>${esc(label)}</b><small>${esc(sub || tel)}</small></a>`
    : `<span class="call pend"><span class="call-icon">${icon}</span><b>${esc(label)}</b><small>${esc(sub || 'Sin teléfono')}</small></span>`;
  const casa = contacto('en_casa'), seg = contacto('seguro_asistencia');
  const casaTel = typeof casa === 'string' ? (contactoPendiente(casa) ? null : casa) : casa.telefono;
  const segTel = typeof seg === 'string' ? (contactoPendiente(seg) ? null : seg) : seg.telefono;
  const hoy = it.find((d) => d.fecha === today && d.alojamiento);
  const prox = hoy || it.find((d) => d.fecha >= today && d.alojamiento) || null;
  const a = prox && prox.alojamiento;
  return `<div class="calls">
    <a class="call sos" href="#/sos"><span class="call-icon">🆘</span><b>Emergencia</b><small>${esc(c.emergencias)} · posición GPS · seguro</small></a>
    ${btn('🏠', typeof casa === 'string' ? 'En casa' : (casa.nombre || 'En casa'), casaTel, casaTel || (casa.local ? 'Añádelo en Contactos' : 'Pendiente'))}
    ${btn('🛡️', typeof seg === 'string' ? 'Seguro' : (seg.compania || 'Seguro'), segTel, segTel ? segTel : 'Teléfono pendiente')}
    ${a ? btn('🛏️', hoy ? 'Alojamiento de hoy' : `Noche ${prox.dia} · ${fmtFecha(prox.fecha)}`, a.telefono, a.nombre) : ''}
  </div>`;
}

/* ---------- meteo (Open-Meteo, sin clave) ---------- */
const METEO_TTL_MS = 3 * 60 * 60 * 1000; // refresco automatico cada 3 h
const METEO_API = 'https://api.open-meteo.com/v1/forecast';
const METEO_DAILY = ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_probability_max', 'precipitation_sum', 'wind_gusts_10m_max'];
D.meteo = { status: 'idle', fetched: null, byPoint: {}, error: null, lastTry: 0 };
const METEO_RETRY_MS = 60 * 1000; // no reintentar solo antes de 1 min tras un fallo

function meteoPoints() {
  const seen = {}; const out = [];
  D.data.itinerario.forEach((e) => (e.meteo_puntos || []).forEach((pt) => { const k = meteoKey(pt); if (!seen[k]) { seen[k] = true; out.push(pt); } }));
  return out;
}
function meteoKey(pt) { return `${pt.lat},${pt.lon}`; }
function meteoLoadCache() {
  try {
    const c = JSON.parse(localStorage.getItem(METEO_KEY));
    if (c && c.byPoint) { D.meteo.byPoint = c.byPoint; D.meteo.fetched = c.fetched; D.meteo.status = 'ok'; }
  } catch (e) { /* sin cache */ }
}
function meteoStale() { return !D.meteo.fetched || (Date.now() - new Date(D.meteo.fetched).getTime()) > METEO_TTL_MS; }
async function meteoFetch(force) {
  if (D.meteo.status === 'loading') return;
  if (!force && (!meteoStale() || Date.now() - D.meteo.lastTry < METEO_RETRY_MS)) return;
  D.meteo.lastTry = Date.now();
  if (!navigator.onLine) { D.meteo.error = 'Sin conexión'; return; }
  const pts = meteoPoints(); if (!pts.length) return;
  D.meteo.status = 'loading'; D.meteo.error = null;
  const q = `latitude=${pts.map((p) => p.lat).join(',')}&longitude=${pts.map((p) => p.lon).join(',')}&daily=${METEO_DAILY.join(',')}&timezone=${encodeURIComponent(D.data.meteo.zona_horaria || 'Europe/Madrid')}&forecast_days=16`;
  try {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 12000);
    const res = await fetch(`${METEO_API}?${q}`, { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(t);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const arr = Array.isArray(json) ? json : [json];
    const byPoint = {};
    arr.forEach((loc, i) => {
      const pt = pts[i]; if (!pt || !loc.daily) return;
      const days = {};
      loc.daily.time.forEach((date, j) => {
        days[date] = { code: loc.daily.weather_code[j], tmax: loc.daily.temperature_2m_max[j], tmin: loc.daily.temperature_2m_min[j], pprob: loc.daily.precipitation_probability_max[j], psum: loc.daily.precipitation_sum[j], gust: loc.daily.wind_gusts_10m_max[j] };
      });
      byPoint[meteoKey(pt)] = { nombre: pt.nombre, elev: loc.elevation, days };
    });
    D.meteo.byPoint = byPoint; D.meteo.fetched = new Date().toISOString(); D.meteo.status = 'ok';
    try { localStorage.setItem(METEO_KEY, JSON.stringify({ fetched: D.meteo.fetched, byPoint })); } catch (e) { /* sin almacenamiento */ }
  } catch (err) {
    D.meteo.status = Object.keys(D.meteo.byPoint).length ? 'ok' : 'error';
    D.meteo.error = err.name === 'AbortError' ? 'Tiempo de espera agotado' : (err instanceof TypeError ? 'Sin acceso a la red' : (err.message || 'Error de red'));
  }
  rerender('tiempo'); rerender('etapas'); rerender('resumen');
}
/* Re-pinta la vista actual conservando el scroll, solo si coincide con la vista (y dia) indicados.
   Las llamadas seguidas se agrupan en un unico repintado. */
let RERENDER_T = 0;
function rerender(view, dia) {
  const r = route();
  if (view && r.view !== view) return;
  if (dia != null && r.view === 'etapas' && String(r.arg) !== String(dia)) return;
  if (RERENDER_T) return;
  RERENDER_T = setTimeout(() => { RERENDER_T = 0; const y = window.scrollY; render(); window.scrollTo(0, y); }, 30);
}
/* Codigos WMO de Open-Meteo */
function wmo(code) {
  if (code === 0) return { icon: '☀️', label: 'Despejado' };
  if (code === 1) return { icon: '🌤️', label: 'Casi despejado' };
  if (code === 2) return { icon: '⛅', label: 'Nubes y claros' };
  if (code === 3) return { icon: '☁️', label: 'Cubierto' };
  if (code === 45 || code === 48) return { icon: '🌫️', label: 'Niebla' };
  if (code >= 51 && code <= 57) return { icon: '🌦️', label: 'Llovizna' };
  if (code >= 61 && code <= 67) return { icon: '🌧️', label: 'Lluvia' };
  if (code >= 71 && code <= 77) return { icon: '🌨️', label: 'Nieve' };
  if (code >= 80 && code <= 82) return { icon: '🌦️', label: 'Chubascos' };
  if (code >= 85 && code <= 86) return { icon: '🌨️', label: 'Chubascos de nieve' };
  if (code >= 95) return { icon: '⛈️', label: 'Tormenta' };
  return { icon: '❔', label: 'Sin dato' };
}
function meteoVerdictOne(w) {
  if (!w) return null;
  if (w.code >= 95 || w.pprob >= 70 || w.psum >= 8 || w.gust >= 70) return 'malo';
  if (w.pprob >= 40 || w.psum >= 2 || (w.code >= 51 && w.code <= 82) || w.gust >= 50) return 'regular';
  return 'bueno';
}
const VERDICT = { bueno: { cls: 'ok', txt: 'Buen tiempo', icon: '🟢' }, regular: { cls: 'warn', txt: 'Regular', icon: '🟠' }, malo: { cls: 'hot', txt: 'Mal tiempo', icon: '🔴' } };
function meteoDia(e) {
  const pts = (e.meteo_puntos || []).map((pt) => { const bp = D.meteo.byPoint[meteoKey(pt)]; return { pt, w: bp && bp.days[e.fecha] }; });
  const rank = { bueno: 0, regular: 1, malo: 2 };
  let worst = null;
  pts.forEach(({ w }) => { const v = meteoVerdictOne(w); if (v && (!worst || rank[v] > rank[worst])) worst = v; });
  const tmin = Math.min(...pts.filter((x) => x.w).map((x) => x.w.tmin));
  const tmax = Math.max(...pts.filter((x) => x.w).map((x) => x.w.tmax));
  return { pts, verdict: worst, tmin: isFinite(tmin) ? tmin : null, tmax: isFinite(tmax) ? tmax : null };
}
function fmtHace(iso) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'ahora mismo'; if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60); if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}
function meteoLinks(pt) {
  return `<a href="https://www.google.com/search?q=${encodeURIComponent('el tiempo en ' + pt.nombre)}" target="_blank" rel="noopener">Google</a> · <a href="https://www.windy.com/?${pt.lat},${pt.lon},9" target="_blank" rel="noopener">Windy</a>`;
}
function meteoPointRow(pt, w) {
  if (!w) return `<div class="wx-row"><span class="wx-icon">❔</span><div class="wx-main"><b>${esc(pt.nombre)}</b><small>Sin previsión todavía</small></div><small class="wx-links">${meteoLinks(pt)}</small></div>`;
  const k = wmo(w.code), v = meteoVerdictOne(w);
  return `<div class="wx-row wx-${v}">
    <span class="wx-icon" title="${k.label}">${k.icon}</span>
    <div class="wx-main"><b>${esc(pt.nombre)}</b><small>${k.label} · ${Math.round(w.tmin)}° / <b>${Math.round(w.tmax)}°</b></small></div>
    <div class="wx-nums"><span title="Probabilidad de lluvia">💧 ${w.pprob == null ? '–' : w.pprob + '%'}</span><span title="Lluvia acumulada">${w.psum == null ? '' : w.psum.toFixed(1) + ' mm'}</span><span title="Rachas máximas">💨 ${w.gust == null ? '–' : Math.round(w.gust) + ' km/h'}</span></div>
    <small class="wx-links">${meteoLinks(pt)}</small>
  </div>`;
}
function meteoStrip(e) {
  const m = meteoDia(e);
  if (!m.verdict) return '';
  const v = VERDICT[m.verdict];
  const avisos = [];
  if (m.tmin != null && m.tmin <= 8) avisos.push('Frío al salir: forro térmico');
  if (m.tmax != null && m.tmax >= 32) avisos.push('Calor: beber en cada parada');
  return `<div class="card wx-strip"><div class="card-title"><h3>Previsión</h3><span class="badge ${v.cls}">${v.icon} ${v.txt}</span></div>
    ${m.pts.map(({ pt, w }) => meteoPointRow(pt, w)).join('')}
    ${avisos.length ? `<div class="note">${avisos.map(esc).join(' · ')}</div>` : ''}
    ${meteoHorasHTML(e)}
    <p><small>${D.meteo.fetched ? `Actualizado ${fmtHace(D.meteo.fetched)}` : ''} · <a href="#/tiempo">Ver todos los días</a></small></p></div>`;
}

/* Prevision por horas de una etapa (solo cuando la fecha esta a menos de 16 dias). */
const METEO_HOURLY = ['precipitation_probability', 'temperature_2m', 'weather_code', 'wind_gusts_10m'];
const HORA_INI = 7, HORA_FIN = 20; // franja que se pinta
D.meteoH = { byDay: {}, loading: {} };
function meteoHLoadCache() { try { const c = JSON.parse(localStorage.getItem(METEO_H_KEY)); if (c && typeof c === 'object') D.meteoH.byDay = c; } catch (e) { /* sin cache */ } }
function meteoHDisponible(e) { const n = daysBetween(todayISO(), e.fecha); return n >= 0 && n <= 15; }
async function meteoHorasFetch(e, force) {
  if (!meteoHDisponible(e) || !(e.meteo_puntos || []).length || D.meteoH.loading[e.dia]) return;
  const c = D.meteoH.byDay[e.dia];
  if (!force && c && c.fecha === e.fecha && (Date.now() - new Date(c.fetched).getTime()) < METEO_TTL_MS) return;
  if (!navigator.onLine) return;
  if (!force && c && c.lastTry && Date.now() - c.lastTry < METEO_RETRY_MS) return;
  D.meteoH.loading[e.dia] = true;
  const pts = e.meteo_puntos;
  const q = `latitude=${pts.map((p) => p.lat).join(',')}&longitude=${pts.map((p) => p.lon).join(',')}&hourly=${METEO_HOURLY.join(',')}&timezone=${encodeURIComponent(D.data.meteo.zona_horaria || 'Europe/Madrid')}&start_date=${e.fecha}&end_date=${e.fecha}`;
  try {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 12000);
    const res = await fetch(`${METEO_API}?${q}`, { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(t);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json(); const arr = Array.isArray(json) ? json : [json];
    const out = { fecha: e.fecha, fetched: new Date().toISOString(), pts: [] };
    arr.forEach((loc, i) => {
      const pt = pts[i]; const h = loc.hourly; if (!pt || !h) return;
      const horas = h.time.map((tm, j) => ({ h: +tm.slice(11, 13), pp: h.precipitation_probability[j], t: h.temperature_2m[j], code: h.weather_code[j], gust: h.wind_gusts_10m[j] })).filter((x) => x.h >= HORA_INI && x.h <= HORA_FIN);
      out.pts.push({ nombre: pt.nombre, horas });
    });
    D.meteoH.byDay[e.dia] = out;
    try { localStorage.setItem(METEO_H_KEY, JSON.stringify(D.meteoH.byDay)); } catch (err) { /* sin almacenamiento */ }
  } catch (err) {
    D.meteoH.byDay[e.dia] = { ...(c || { fecha: e.fecha, pts: [] }), lastTry: Date.now(), error: err.message };
  }
  delete D.meteoH.loading[e.dia];
  rerender('etapas', e.dia);
}
/* Aviso de tormenta de tarde: probabilidad >= 40 % o tormenta entre las 13 y las 19 h en algun punto. */
function tormentaTarde(hd) {
  let peor = null;
  (hd.pts || []).forEach((p) => p.horas.forEach((x) => {
    if (x.h < 13 || x.h > 19) return;
    if (x.pp >= 40 || x.code >= 95) { if (!peor || x.h < peor.h) peor = { h: x.h, pp: x.pp, code: x.code, punto: p.nombre }; }
  }));
  return peor;
}
function meteoHorasHTML(e) {
  if (!meteoHDisponible(e)) return '';
  const hd = D.meteoH.byDay[e.dia];
  if (!hd || hd.fecha !== e.fecha || !hd.pts.length) { meteoHorasFetch(e, false); return hd && hd.error ? '' : `<p class="muted"><small>Cargando la previsión por horas…</small></p>`; }
  meteoHorasFetch(e, false); // refresca si esta caducada
  const filas = hd.pts.map((p) => `<div class="hrs-row"><b>${esc(p.nombre)}</b><div class="hrs">${p.horas.map((x) => {
    const v = x.pp >= 70 || x.code >= 95 ? 'malo' : x.pp >= 40 || (x.code >= 51 && x.code <= 82) ? 'regular' : 'bueno';
    return `<div class="hr hr-${v}" title="${x.h}:00 · ${wmo(x.code).label} · ${x.pp}% lluvia · ${Math.round(x.t)}° · rachas ${Math.round(x.gust)} km/h"><span class="hr-ico">${wmo(x.code).icon}</span><span class="hr-t">${Math.round(x.t)}°</span><span class="hr-bar"><i style="height:${Math.max(4, x.pp)}%"></i></span><span class="hr-pp">${x.pp}</span><span class="hr-h">${x.h}</span></div>`;
  }).join('')}</div></div>`).join('');
  const tt = tormentaTarde(hd);
  const llegada = horaMin(e.llegada_prevista);
  const aviso = tt ? `<div class="note"><b>⛈️ Lluvia o tormenta de tarde</b> desde las ${tt.h}:00 en ${esc(tt.punto)} (${tt.pp}%).${llegada != null && llegada >= tt.h * 60 ? ` La llegada prevista (${esc(e.llegada_prevista.split(' ')[0])}) cae dentro: salir antes o acortar.` : ' Llegas antes, según el plan.'}</div>` : '';
  return `<h4>Por horas · ${fmtFecha(e.fecha)}</h4>${filas}<p><small>Barra: probabilidad de lluvia (%). Temperatura en °C.</small></p>${aviso}`;
}

function viewTiempo() {
  const it = D.data.itinerario, mt = D.data.meteo, today = todayISO();
  if (D.meteo.status === 'idle' || (D.meteo.status === 'ok' && meteoStale())) meteoFetch(false);
  const hasData = Object.keys(D.meteo.byPoint).length > 0;
  let estado;
  if (D.meteo.status === 'loading' && !hasData) estado = '<span class="badge">Consultando…</span>';
  else if (hasData) estado = `<span class="badge ok">Actualizado ${fmtHace(D.meteo.fetched)}</span>${D.meteo.error ? ` <span class="badge warn">Sin refrescar: ${esc(D.meteo.error)}</span>` : ''}`;
  else estado = `<span class="badge warn">No disponible${D.meteo.error ? `: ${esc(D.meteo.error)}` : ''}</span>`;
  const dias = it.map((e) => {
    const m = meteoDia(e); const t = tipoInfo(e.tipo);
    const lejos = daysBetween(today, e.fecha) > 15;
    const v = m.verdict ? VERDICT[m.verdict] : null;
    return `<div class="card wx-day">
      <div class="card-title"><h3><a href="#/etapas/${e.dia}">Día ${e.dia} · ${cap(e.dia_semana)} ${fmtFecha(e.fecha)}</a></h3>${v ? `<span class="badge ${v.cls}">${v.icon} ${v.txt}</span>` : `<span class="badge">${lejos ? 'A más de 16 días' : 'Sin previsión'}</span>`}</div>
      <p class="muted">${t.icon} ${esc(e.origen)} → ${esc(e.destino)}</p>
      ${m.pts.map(({ pt, w }) => meteoPointRow(pt, w)).join('')}
    </div>`;
  }).join('');
  return `<div class="card accent"><div class="card-title"><h1>Tiempo en ruta</h1>${estado}</div>
      <p class="muted">Previsión diaria de ${esc(mt.proveedor.split(' (')[0])} para dos puntos de cada etapa. Se guarda en el móvil y se refresca sola cada 3 horas.</p>
      <p><button class="btn small" type="button" id="meteo-refresh"${D.meteo.status === 'loading' ? ' disabled' : ''}>Actualizar ahora</button> <a class="btn small" href="${esc(mt.enlaces.aemet)}" target="_blank" rel="noopener">AEMET</a> <a class="btn small" href="${esc(mt.enlaces.windy)}" target="_blank" rel="noopener">Windy</a></p>
      ${!hasData && D.meteo.status === 'error' ? `<div class="note">No se ha podido consultar la previsión desde aquí. Usa los enlaces de cada punto o abre la app publicada en GitHub Pages.</div>` : ''}
    </div>
    <div class="note info"><b>Regla:</b> ${esc(mt.regla)}</div>
    ${dias}
    <details class="card"><summary>Cómo se califica cada día</summary><dl><dt>🔴 Mal tiempo</dt><dd>${esc(mt.criterio.malo)}</dd><dt>🟠 Regular</dt><dd>${esc(mt.criterio.regular)}</dd><dt>🟢 Buen tiempo</dt><dd>${esc(mt.criterio.bueno)}</dd></dl>${mt.nota_coordenadas ? `<p><small>${esc(mt.nota_coordenadas)}</small></p>` : ''}</details>`;
}

/* Pago de un alojamiento: { total_eur, pagado_eur, pendiente_eur, donde } */
function pagoInfo(a) {
  const pg = a && a.pago; if (!pg) return null;
  return { ...pg, pendiente: (pg.pendiente_eur || 0) > 0 };
}
function estadoBadge(a) {
  const pg = pagoInfo(a);
  if (pg && pg.pendiente) return `<span class="badge warn">Pendiente ${fmtEur(pg.pendiente_eur, pg.aproximado)}</span>`;
  return `<span class="badge ${!pg && /sin reservar|por elegir|por reservar/i.test(a.estado || '') ? 'warn' : 'ok'}">${pg ? 'Pagado' : esc(a.estado)}</span>`;
}
function pagoHTML(a) {
  const pg = pagoInfo(a); if (!pg) return '';
  return `<dt>Pago</dt><dd>${pg.pendiente ? `<b>${fmtEur(pg.pendiente_eur, pg.aproximado)} pendientes</b> · ${esc(pg.donde)}${pg.pagado_eur ? `<br><small>Pagados ${fmtEur(pg.pagado_eur, pg.aproximado)} de ${fmtEur(pg.total_eur, pg.aproximado)}</small>` : ''}${pg.nota ? `<br><small>${esc(pg.nota)}</small>` : ''}` : `Pagado por completo (${fmtEur(pg.total_eur)})`}</dd>`;
}
function pagoKey(dia) { return `pago|${dia.dia}|${dia.alojamiento.nombre}`; }
function nochesPendientes() { return D.data.itinerario.filter((e) => { const pg = pagoInfo(e.alojamiento); return pg && pg.pendiente; }); }

/* ---------- gasolineras sobre la ruta (viajes/<id>/gasolineras.json, tools/gasolineras.py) + precios en vivo ---------- */
/* El fichero lleva las gasolineras a menos de 400 m de cada track, sin precio. El precio del dia se
   pide al Ministerio (datos abiertos, CORS abierto) por provincia y producto (95 E5), unos 50 KB por
   provincia, y se guarda en localStorage hasta que cambia el dia. Sin red, salen sin precio. */
D.gasolineras = null;
D.precios = { fecha: null, provincias: {}, precios: {} };   // se lee de localStorage en init(), ya con el viaje elegido
function gasolinerasLoad() {
  if (D.gasolineras || D.gasolinerasCargando) return;
  if (window.VIAJE_GASOLINERAS) { D.gasolineras = window.VIAJE_GASOLINERAS; return; }
  D.gasolinerasCargando = true;
  fetch(rutaViaje('gasolineras.json')).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then((d) => { D.gasolineras = d; rerender('etapas'); rerender('ahora'); rerender('gasolina'); })
    .catch(() => { D.gasolineras = { por_dia: {}, provincias_por_dia: {} }; })
    .then(() => { D.gasolinerasCargando = false; });
}
/* Precios de hoy de las provincias de una etapa. Una peticion por provincia y dia natural. */
function preciosFetch(dia, force) {
  gasolinerasLoad();
  const g = D.gasolineras; if (!g || !g.api || !navigator.onLine) return Promise.resolve(false);
  const hoy = todayISO();
  if (D.precios.fecha !== hoy) D.precios = { fecha: hoy, provincias: {}, precios: {} };
  /* Una provincia fallida no se vuelve a pedir sola hasta pasados 10 min: si no, cada repintado lanzaria otra peticion. */
  D.preciosIntento = D.preciosIntento || {};
  const provs = (g.provincias_por_dia[String(dia)] || []).filter((p) => force || (!D.precios.provincias[p] && !(D.preciosIntento[p] && Date.now() - D.preciosIntento[p] < 600000)));
  if (!provs.length) return Promise.resolve(false);
  provs.forEach((p) => { D.preciosIntento[p] = Date.now(); });
  D.preciosCargando = (D.preciosCargando || 0) + 1;
  return Promise.all(provs.map((p) => fetch(`${g.api}FiltroProvinciaProducto/${p}/${g.producto.id}`, { cache: 'no-store' })
    .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then((d) => {
      (d.ListaEESSPrecio || []).forEach((e) => { const v = parseFloat(String(e.PrecioProducto || '').replace(',', '.')); if (v) D.precios.precios[e.IDEESS] = v; });
      D.precios.provincias[p] = (d.Fecha || hoy);
    }).catch(() => null)))
    .then(() => { lsSet(GASOLINA_KEY, D.precios); D.preciosCargando--; rerender('etapas', dia); rerender('ahora'); rerender('gasolina'); return true; });
}
/* Gasolineras de una etapa por km, con el precio de hoy si lo hay. */
function gasolinerasDia(dia) {
  gasolinerasLoad();
  const g = D.gasolineras; if (!g) return [];
  const hoy = todayISO(), conPrecio = D.precios.fecha === hoy;
  return (g.por_dia[String(dia)] || []).map((s) => Object.assign({}, s, { precio: conPrecio ? (D.precios.precios[s.id] || null) : null }));
}
function gasMasBarata(lista) { return lista.filter((s) => s.precio).sort((a, b) => a.precio - b.precio)[0] || null; }
function fmtPrecio(p) { return p == null ? '–' : `${p.toLocaleString('es-ES', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} €`; }
function gasHorario(h) { return (h || '').replace(/^L-D: /, '').replace(/24H/i, '24 h'); }
function gasEstadoPrecios(dia) {
  const g = D.gasolineras; if (!g || !g.api) return '';
  const provs = g.provincias_por_dia[String(dia)] || [];
  const hoy = todayISO();
  const tengo = D.precios.fecha === hoy && provs.every((p) => D.precios.provincias[p]);
  if (D.preciosCargando) return '<span class="muted"><small>Pidiendo los precios de hoy…</small></span>';
  return `<button class="btn small" type="button" data-precios="${dia}">${tengo ? '🔄 Precios de hoy (actualizar)' : '⛽ Pedir los precios de hoy'}</button>${tengo ? '' : '<small class="muted"> · sin precio hasta que haya red</small>'}`;
}
function gasolinerasTabla(lista, kmActual) {
  const barata = gasMasBarata(lista);
  const conPrecio = !!(D.gasolineras && D.gasolineras.api);
  return `<div class="tbl-wrap"><table class="vias gas"><thead><tr><th>km</th><th>Gasolinera</th><th>Horario</th>${conPrecio ? '<th>95</th>' : ''}<th></th></tr></thead><tbody>${lista.map((s) => `<tr class="${barata && s.id === barata.id ? 'barata' : ''}${kmActual != null && s.km < kmActual - 0.5 ? ' past' : ''}">
    <td>${s.km.toLocaleString('es-ES', { minimumFractionDigits: 1 })}</td>
    <td><b>${esc(s.rotulo)}</b><br><small>${esc(s.municipio)}</small></td>
    <td><small>${esc(gasHorario(s.horario))}</small></td>
    ${conPrecio ? `<td class="num">${s.precio ? `<b>${fmtPrecio(s.precio)}</b>` : '<span class="muted">–</span>'}</td>` : ''}
    <td><a href="${mapsSearch(`${s.lat},${s.lon}`)}" target="_blank" rel="noopener">mapa ↗</a></td></tr>`).join('')}</tbody></table></div>`;
}
/* Bloque de la ficha de etapa. */
function gasolinerasHTML(e) {
  const lista = gasolinerasDia(e.dia);
  if (!lista.length) return D.gasolineras ? '' : '';
  const barata = gasMasBarata(lista);
  if (!D.preciosCargando && navigator.onLine) preciosFetch(e.dia, false);
  return `<h2>Gasolineras en la ruta (${lista.length})</h2>
    <div class="card">
      ${barata ? `<div class="note info"><b>⛽ La más barata hoy:</b> ${esc(barata.rotulo)} en ${esc(barata.municipio)}, km ${barata.km.toLocaleString('es-ES', { minimumFractionDigits: 1 })}, <b>${fmtPrecio(barata.precio)}</b> · ${esc(gasHorario(barata.horario))}</div>` : ''}
      ${gasHuecoHTML(e.dia)}
      ${gasolinerasTabla(lista, null)}
      <p class="row">${gasEstadoPrecios(e.dia)}</p>
      <p><small>${esc((D.gasolineras && D.gasolineras.aviso) || '')} Fuente: ${esc((D.gasolineras && D.gasolineras.fuente) || 'Ministerio')}.</small></p>
    </div>`;
}
/* Tramo mas largo del dia sin gasolinera en la ruta (campo huecos del fichero, solo en los viajes con datos de OSM). */
function gasHuecoHTML(dia) {
  const h = D.gasolineras && D.gasolineras.huecos && D.gasolineras.huecos[String(dia)]; if (!h) return '';
  const aut = D.data.proyecto.moto.autonomia_orientativa_km;
  return `<p class="${aut && h.max_km > aut * 0.5 ? 'note' : ''}"><b>Tramo más largo sin gasolinera:</b> ${h.max_km} km (del km ${h.desde_km.toLocaleString('es-ES')} al ${h.hasta_km.toLocaleString('es-ES')})${aut ? ` con ${aut} km de autonomía orientativa` : ''}.</p>`;
}
/* En Ahora: la mas barata que queda por delante en la etapa, y la siguiente si es distinta. */
function gasPorDelanteHTML(e, r, llegado) {
  if (llegado) return '';
  const delante = gasolinerasDia(e.dia).filter((s) => s.km > r.km - 0.3);
  if (!delante.length) return '';
  if (navigator.onLine && !D.preciosCargando) preciosFetch(e.dia, false);
  const barata = gasMasBarata(delante), sig = delante[0];
  const linea = (s, t) => `<b>${t}:</b> ${esc(s.rotulo)} (${esc(s.municipio)}) en ${fmtKm(Math.round((s.km - r.km) * 10) / 10)}${s.precio ? ` · <b>${fmtPrecio(s.precio)}</b>` : ''} · ${esc(gasHorario(s.horario))} <a href="${mapsSearch(`${s.lat},${s.lon}`)}" target="_blank" rel="noopener">mapa ↗</a>`;
  return `<p>${barata ? linea(barata, 'Más barata por delante') : linea(sig, 'Siguiente')}${barata && sig.id !== barata.id ? `<br><small>${linea(sig, 'Siguiente')}</small>` : ''}${!barata ? '<br><small class="muted">Sin precios de hoy todavía.</small>' : ''}</p>`;
}
/* #/gasolina: la mas barata de cada etapa. */
function viewGasolina() {
  gasolinerasLoad();
  const g = D.gasolineras;
  if (!g) return '<div class="card"><p class="muted">Cargando las gasolineras…</p></div>';
  const it = D.data.itinerario, today = todayISO();
  const hoy = it.find((d) => d.fecha === today);
  const pendientes = it.filter((d) => d.fecha >= today);
  if (navigator.onLine && !D.preciosCargando) pendientes.slice(0, 2).forEach((d) => preciosFetch(d.dia, false));
  const filas = it.map((e) => {
    const lista = gasolinerasDia(e.dia); if (!lista.length) return '';
    const barata = gasMasBarata(lista);
    const pasado = e.fecha < today;
    return `<div class="card${e.fecha === today ? ' accent' : ''}${pasado ? ' pasado' : ''}">
      <div class="card-title"><h3><a href="#/etapas/${e.dia}">Día ${e.dia} · ${esc(e.origen)} → ${esc(e.destino)}</a></h3><span class="badge">${lista.length} en ruta</span></div>
      ${barata ? `<p><b>⛽ Más barata:</b> ${esc(barata.rotulo)} (${esc(barata.municipio)}), km ${barata.km.toLocaleString('es-ES', { minimumFractionDigits: 1 })} · <b>${fmtPrecio(barata.precio)}</b> · ${esc(gasHorario(barata.horario))}</p>` : (g.api ? `<p class="muted">Sin precios de hoy${pasado ? '' : ': ' + (navigator.onLine ? 'pídelos abajo' : 'sin red')}.</p>` : gasHuecoHTML(e.dia))}
      <details><summary>Las ${lista.length} de la etapa</summary>${gasolinerasTabla(lista, null)}</details>
      ${pasado ? '' : `<p class="row">${gasEstadoPrecios(e.dia)}</p>`}
    </div>`;
  }).join('');
  return `<div class="card accent"><div class="card-title"><h1>Gasolina</h1>${g.api ? '<span class="badge">95 E5</span>' : ''}</div>
      <p>${esc(g.descripcion || 'Gasolineras a menos de 400 m de cada track con el precio que declaran hoy al Ministerio. La app pide los precios de las provincias de la etapa (unos 50 KB por provincia) y los guarda hasta mañana.')}</p>
      ${hoy ? `<p><a class="btn" href="#/etapas/${hoy.dia}">Ir a la etapa de hoy</a></p>` : ''}
      <p><small>${esc(g.aviso || '')}</small></p></div>
    ${filas}`;
}

/* ---------- radares de la DGT (viajes/<id>/radares.json, generado con tools/radares.py) ---------- */
/* El fichero lleva los 769 puntos de radar de toda Espana en formato columnar (campos +
   filas) y, por dia, los que estan sobre la ruta y los que quedan a menos de 5 km. */
D.radares = null;   // null = sin pedir todavia; objeto vacio = intentado y sin datos
function radaresLoad() {
  if (D.radares || D.radaresCargando) return;
  if (window.VIAJE_RADARES) { D.radares = window.VIAJE_RADARES; return; }
  D.radaresCargando = true;
  fetch(rutaViaje('radares.json')).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then((d) => { D.radares = d; rerender('etapas'); rerender('ahora'); rerender('radares'); })
    .catch(() => { D.radares = { campos: [], radares: [], por_dia: {} }; })   // sin radares la app sigue igual
    .then(() => { D.radaresCargando = false; });
}
/* Fila columnar -> objeto { lat, lon, tipo, via, pk, sentido, municipio, provincia, punto } */
function radarFila(i) {
  const d = D.radares; if (!d || !d.radares || !d.radares[i]) return null;
  const f = d.radares[i], o = {};
  d.campos.forEach((k, n) => { o[k] = f[n]; });
  return o;
}
/* Radares de una etapa: los que pisan el track y los que quedan cerca, con el km de la ruta. */
function radaresDia(dia) {
  radaresLoad();
  const p = (D.radares && D.radares.por_dia && D.radares.por_dia[String(dia)]) || {};
  const hidrata = (xs) => (xs || []).map((x) => Object.assign(radarFila(x.i) || {}, { km: x.km, dist_m: x.dist_m })).filter((x) => x.lat != null);
  return { en_ruta: hidrata(p.en_ruta), cerca: hidrata(p.cerca) };
}
/* Radares mas cercanos a una posicion, mire donde mire: vale fuera de la ruta y en los desvios. */
function radaresCerca(pos, radioKm, max) {
  radaresLoad();
  const filas = (D.radares && D.radares.radares) || [], out = [];
  for (let i = 0; i < filas.length; i++) {
    const d = havKm([pos.lat, pos.lon], [filas[i][0], filas[i][1]]);
    if (d <= radioKm) out.push(Object.assign(radarFila(i), { dist_km: d, rumbo: rumbo(pos, { lat: filas[i][0], lon: filas[i][1] }) }));
  }
  return out.sort((a, b) => a.dist_km - b.dist_km).slice(0, max || 6);
}
const ROSA = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
function rumbo(a, b) {
  const rd = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * rd) * Math.cos(b.lat * rd);
  const x = Math.cos(a.lat * rd) * Math.sin(b.lat * rd) - Math.sin(a.lat * rd) * Math.cos(b.lat * rd) * Math.cos((b.lon - a.lon) * rd);
  return ROSA[Math.round((Math.atan2(y, x) / rd + 360) % 360 / 45) % 8];
}
/* Quien da los datos: la DGT en Espana, OpenStreetMap fuera (campo organismo de radares.json). */
function radarOrg() { return (D.radares && D.radares.organismo) || 'de la DGT'; }
function radarIcono(r) { return r.tipo === 'tramo' ? '📏' : '📷'; }
function radarTipo(r) { return r.tipo === 'tramo' ? `Tramo${r.punto ? ` (${r.punto})` : ''}` : 'Fijo'; }
function radarSitio(r) {
  const donde = r.municipio && r.provincia && r.municipio !== r.provincia ? `${r.municipio} (${r.provincia})` : (r.municipio || r.provincia);
  const via = `${r.via || ''}${r.pk != null ? ` pk ${r.pk.toLocaleString('es-ES', { minimumFractionDigits: 1 })}` : ''}`;
  return [via, donde].filter(Boolean).join(' · ');
}
/* Los 47 radares de tramo, con inicio y fin ya hidratados, del mas cercano al viaje al mas lejano. */
function radaresTramos() {
  radaresLoad();
  const d = D.radares; if (!d || !d.tramos) return [];
  return d.tramos.map((t) => Object.assign({}, t, { ini: radarFila(t.inicio), fin: radarFila(t.fin) })).filter((t) => t.ini && t.fin);
}
/* Pinta en el mapa abierto todos los radares que caen dentro de unos limites (ampliados un poco):
   los de tramo como linea entre sus dos cabinas, los fijos como punto pequeño. Los que ya estan
   marcados de otra forma (en ruta, cerca) se saltan por coordenada. */
function mapaRadares(bounds, saltar) {
  if (!LMAP || !D.radares || !D.radares.radares) return { fijos: 0, tramos: 0 };
  const b = bounds.pad(0.35);
  const vistos = new Set((saltar || []).map((r) => `${r.lat},${r.lon}`));
  let fijos = 0, tramos = 0;
  radaresTramos().forEach((t) => {
    const a = L.latLng(t.ini.lat, t.ini.lon), z = L.latLng(t.fin.lat, t.fin.lon);
    if (!b.contains(a) && !b.contains(z)) return;
    tramos++;
    const txt = `Radar de tramo · ${radarSitio(t.ini)} · ${t.largo_km} km · a ${t.dist_km} km de la ruta (día ${t.dia})`;
    /* linea: trazado por carretera [lat, lon, lat, lon, ...]; sin ella, recta entre las dos cabinas */
    const tz = [];
    if (t.linea) for (let k = 0; k + 1 < t.linea.length; k += 2) tz.push([t.linea[k], t.linea[k + 1]]);
    L.polyline(tz.length > 1 ? tz : [a, z], { color: '#b91c1c', weight: 6, opacity: .8, dashArray: '10 8' }).addTo(LMAP).bindTooltip(txt, { sticky: true });
    [a, z].forEach((p) => L.circleMarker(p, { radius: 5, color: '#fff', weight: 2, fillColor: '#b91c1c', fillOpacity: 1 }).addTo(LMAP).bindTooltip(txt));
    vistos.add(`${t.ini.lat},${t.ini.lon}`); vistos.add(`${t.fin.lat},${t.fin.lon}`);
  });
  D.radares.radares.forEach((f, i) => {
    if (f[2] === 'tramo' || vistos.has(`${f[0]},${f[1]}`)) return;
    const p = L.latLng(f[0], f[1]); if (!b.contains(p)) return;
    fijos++;
    const r = radarFila(i);
    L.circleMarker(p, { radius: 5, color: '#fff', weight: 1.5, fillColor: '#6b7280', fillOpacity: .95 }).addTo(LMAP).bindTooltip(`Radar fijo · ${radarSitio(r)} (fuera de la ruta)`);
  });
  const ley = document.getElementById('mapa-leyenda');
  if (ley) ley.textContent = `📷 rojo = en la ruta · gris = fijo fuera · ━ ━ = tramo${fijos + tramos ? '' : ' (ninguno en esta zona)'}`;
  return { fijos, tramos };
}
function radarFuente() {
  const m = D.radares || {};
  return `${m.aviso ? `<p><small>${esc(m.aviso)}</small></p>` : ''}${m.publicado ? `<p><small>Fuente: ${esc(m.fuente || 'DGT')}, datos de ${fmtFecha(m.publicado)} de ${m.publicado.slice(0, 4)}${m.totales ? ` · ${m.totales.fijos} fijos${m.totales.tramo ? ` y ${m.totales.tramo} de tramo` : ''} ${esc((m.ambito || 'de toda España').replace(/^de /, 'en '))}` : ''}.</small></p>` : ''}`;
}
function radaresTabla(rs, conDist) {
  return `<div class="tbl-wrap"><table class="vias"><thead><tr><th>km</th><th>Radar</th><th>Sentido</th>${conDist ? '<th>De la ruta</th>' : ''}<th></th></tr></thead><tbody>${rs.map((r) => `<tr>
    <td>${r.km.toLocaleString('es-ES', { minimumFractionDigits: 1 })}</td>
    <td>${radarIcono(r)} ${esc(radarTipo(r))} · ${esc(radarSitio(r))}</td>
    <td><small>${r.pk != null ? `pk ${esc(r.sentido || '?')}` : esc(r.sentido ? `mira a ${r.sentido}` : '—')}</small></td>
    ${conDist ? `<td><small>${fmtKm(Math.round(r.dist_m / 100) / 10)}</small></td>` : ''}
    <td><a href="${mapsSearch(`${r.lat},${r.lon}`)}" target="_blank" rel="noopener">mapa ↗</a></td></tr>`).join('')}</tbody></table></div>`;
}
/* Bloque de la ficha de etapa: los de la ruta y, plegados, los que quedan cerca. */
function radaresHTML(e) {
  const rs = radaresDia(e.dia);
  if (!rs.en_ruta.length && !rs.cerca.length) return '';
  const cercaM = (D.radares && D.radares.cerca_m) || 5000;
  return `<h2>Radares (${rs.en_ruta.length})</h2>
    <div class="card">
      ${rs.en_ruta.length ? radaresTabla(rs.en_ruta, false)
        : `<p class="muted">Ningún radar ${esc(radarOrg())} sobre la ruta de este día.</p>`}
      ${rs.cerca.length ? `<details><summary>Cerca de la ruta, sin pisarla (${rs.cerca.length})</summary>${radaresTabla(rs.cerca, true)}<p><small>Salen por si te desvías: no están sobre el track.</small></p></details>` : ''}
      ${radarFuente()}
      <p class="row"><a class="btn small" href="#/radares">Todos los radares del viaje</a></p>
    </div>`;
}

/* ---------- rutas GPX (track ligero generado con tools/gpx2json.py) ---------- */
D.tracks = {};  // dia -> { status, data }
function trackLoad(e) {
  if (!e.gpx || !e.gpx.track) return;
  const t = D.tracks[e.dia];
  if (t && (t.status === 'ok' || t.status === 'loading')) return;
  if (window.VIAJE_TRACKS && window.VIAJE_TRACKS[e.dia]) { D.tracks[e.dia] = { status: 'ok', data: window.VIAJE_TRACKS[e.dia] }; return; }
  D.tracks[e.dia] = { status: 'loading' };
  fetch(rutaViaje(e.gpx.track)).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then((data) => { D.tracks[e.dia] = { status: 'ok', data }; })
    .catch((err) => { D.tracks[e.dia] = { status: 'error', error: err.message }; })
    .then(() => { rerender('etapas', e.dia); rerender('guia'); rerender('hoja'); });
}
function trackLoadP(e) {
  if (!e.gpx || !e.gpx.track) return Promise.resolve(null);
  const t = D.tracks[e.dia];
  if (t && t.status === 'ok') return Promise.resolve(t.data);
  if (window.VIAJE_TRACKS && window.VIAJE_TRACKS[e.dia]) { D.tracks[e.dia] = { status: 'ok', data: window.VIAJE_TRACKS[e.dia] }; return Promise.resolve(D.tracks[e.dia].data); }
  if (!t || t.status !== 'loading') D.tracks[e.dia] = { status: 'loading' };
  return new Promise((resolve) => {
    const wait = () => { const s = D.tracks[e.dia]; if (s && s.status !== 'loading') resolve(s.status === 'ok' ? s.data : null); else setTimeout(wait, 80); };
    if (!t || t.status !== 'loading') {
      fetch(rutaViaje(e.gpx.track)).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
        .then((data) => { D.tracks[e.dia] = { status: 'ok', data }; })
        .catch((err) => { D.tracks[e.dia] = { status: 'error', error: err.message }; })
        .then(wait);
    } else wait();
  });
}
function tracksLoadAll() { return Promise.all(D.data.itinerario.map(trackLoadP)); }
/* Un color por día, todos distintos entre sí (hasta 15) y ordenados para que dos días seguidos no se parezcan. */
const DIA_COLORS = ['#e6194b', '#4363d8', '#3cb44b', '#f58231', '#911eb4', '#469990', '#f032e6', '#9a6324', '#000075', '#808000', '#800000', '#0aa5c9', '#111111', '#d4a000', '#6b6b6b'];
function fmtMin(min) { if (min == null) return '–'; const h = Math.floor(min / 60), m = min % 60; return `${h}h${String(m).padStart(2, '0')}`; }
function fmtKm(km) { return `${km.toLocaleString('es-ES', { maximumFractionDigits: 1 })} km`; }
function fmtM(m) { return m == null ? '–' : `${Math.round(m).toLocaleString('es-ES')} m`; }

/* Croquis del recorrido: proyeccion equirectangular sobre el bbox. */
function trackSketch(t) {
  const [la0, lo0, la1, lo1] = t.bbox;
  const kx = Math.cos(((la0 + la1) / 2) * Math.PI / 180);
  const w = (lo1 - lo0) * kx, h = (la1 - la0);
  const W = 600, H = Math.max(160, Math.min(320, Math.round(W * h / (w || 1))));
  const pad = 18;
  const sx = (W - 2 * pad) / (w || 1), sy = (H - 2 * pad) / (h || 1), sc = Math.min(sx, sy);
  const ox = pad + ((W - 2 * pad) - w * sc) / 2, oy = pad + ((H - 2 * pad) - h * sc) / 2;
  const X = (lon) => (ox + (lon - lo0) * kx * sc).toFixed(1), Y = (lat) => (oy + (la1 - lat) * sc).toFixed(1);
  const pts = t.track.map(([la, lo]) => `${X(lo)},${Y(la)}`).join(' ');
  t._proj = { ox, oy, sc, kx, lo0, la1 }; // para situar el punto del perfil sobre el croquis
  const vias = t.vias.filter((v) => v.tipo !== 'shaping');
  const marks = vias.map((v, i) => {
    const cls = v.tipo === 'start' ? 'ini' : v.tipo === 'destination' ? 'fin' : 'via';
    const label = v.tipo === 'start' ? 'S' : v.tipo === 'destination' ? 'F' : String(i);
    return `<g class="sk-${cls}"><circle cx="${X(v.lon)}" cy="${Y(v.lat)}" r="${cls === 'via' ? 7 : 8}"></circle><text x="${X(v.lon)}" y="${(+Y(v.lat) + 3.2).toFixed(1)}" text-anchor="middle">${label}</text></g>`;
  }).join('');
  return `<svg class="sketch" viewBox="0 0 ${W} ${H}" role="img" aria-label="Croquis del recorrido"><polyline points="${pts}"></polyline>${marks}<g class="sk-hover" hidden><circle r="9"></circle><circle r="4"></circle></g></svg>`;
}

/* Perfil de altitud: una serie, area + linea, rejilla ligera, etiqueta del maximo y tooltip. */
function trackProfile(t) {
  if (!t.perfil || !t.perfil.length) return '';
  const W = 600, H = 190, L = 44, R = 10, T = 18, B = 26;
  const kmMax = t.perfil[t.perfil.length - 1][0];
  const eMin = Math.floor((t.alt_min_m || 0) / 100) * 100, eMax = Math.ceil((t.alt_max_m || 100) / 100) * 100;
  const X = (km) => L + (km / kmMax) * (W - L - R), Y = (m) => T + (1 - (m - eMin) / (eMax - eMin || 1)) * (H - T - B);
  const line = t.perfil.map(([k, m]) => `${X(k).toFixed(1)},${Y(m).toFixed(1)}`).join(' ');
  const area = `M${X(0).toFixed(1)},${Y(eMin).toFixed(1)} L${line.replace(/ /g, ' L')} L${X(kmMax).toFixed(1)},${Y(eMin).toFixed(1)} Z`;
  const yStep = (eMax - eMin) > 1500 ? 500 : (eMax - eMin) > 600 ? 250 : 100;
  let ys = ''; for (let m = eMin; m <= eMax; m += yStep) ys += `<line x1="${L}" x2="${W - R}" y1="${Y(m).toFixed(1)}" y2="${Y(m).toFixed(1)}"></line><text x="${L - 6}" y="${(Y(m) + 3.5).toFixed(1)}" text-anchor="end">${m.toLocaleString('es-ES')}</text>`;
  const xStep = kmMax > 200 ? 50 : kmMax > 80 ? 25 : 10;
  let xs = ''; for (let k = 0; k <= kmMax; k += xStep) xs += `<text x="${X(k).toFixed(1)}" y="${H - 8}" text-anchor="middle">${k}</text>`;
  let iMax = 0; t.perfil.forEach((p, i) => { if (p[1] > t.perfil[iMax][1]) iMax = i; });
  const pm = t.perfil[iMax];
  const lx = X(pm[0]), anchor = lx > W - 90 ? 'end' : lx < L + 60 ? 'start' : 'middle';
  return `<svg class="perfil" viewBox="0 0 ${W} ${H}" role="img" aria-label="Perfil de altitud" data-kmmax="${kmMax}" data-l="${L}" data-r="${R}">
    <g class="grid">${ys}</g><g class="axis">${xs}<text x="${W - R}" y="${H - 8}" text-anchor="end" class="unit">km</text><text x="${L - 6}" y="${T - 6}" text-anchor="end" class="unit">m</text></g>
    <path class="area" d="${area}"></path><polyline class="line" points="${line}"></polyline>
    <g class="max"><circle cx="${lx.toFixed(1)}" cy="${Y(pm[1]).toFixed(1)}" r="4"></circle><text x="${lx.toFixed(1)}" y="${(Y(pm[1]) - 9).toFixed(1)}" text-anchor="${anchor}">${pm[1].toLocaleString('es-ES')} m · km ${pm[0].toLocaleString('es-ES', { maximumFractionDigits: 1 })}</text></g>
    <g class="hover" hidden><line y1="${T}" y2="${H - B}"></line><circle r="4.5"></circle><text></text></g>
    <rect class="hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent"></rect>
  </svg>`;
}
function trackCum(t) {
  if (t._cum) return t._cum;
  const R = 6371, rad = Math.PI / 180; const cum = [0];
  for (let i = 1; i < t.track.length; i++) {
    const [a1, o1] = t.track[i - 1], [a2, o2] = t.track[i];
    const x = Math.sin((a2 - a1) * rad / 2) ** 2 + Math.cos(a1 * rad) * Math.cos(a2 * rad) * Math.sin((o2 - o1) * rad / 2) ** 2;
    cum.push(cum[i - 1] + 2 * R * Math.asin(Math.sqrt(x)));
  }
  t._cum = cum; return cum;
}
/* Situa sobre el croquis el punto del track que esta a la fraccion f (0-1) del recorrido. */
function sketchMark(t, f) {
  const svg = document.querySelector('svg.sketch'); const g = svg && svg.querySelector('.sk-hover'); if (!g || !t._proj) return;
  if (f == null) { g.hidden = true; return; }
  const cum = trackCum(t); const target = f * cum[cum.length - 1];
  let lo = 0, hi = cum.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < target) lo = m + 1; else hi = m; }
  const [la, ln] = t.track[lo]; const P = t._proj;
  const x = (P.ox + (ln - P.lo0) * P.kx * P.sc).toFixed(1), y = (P.oy + (P.la1 - la) * P.sc).toFixed(1);
  g.hidden = false; g.querySelectorAll('circle').forEach((c) => { c.setAttribute('cx', x); c.setAttribute('cy', y); });
}
/* Pinta en el perfil el punto a km dados (y lo refleja en el croquis). */
function profileShowKm(t, km) {
  const svg = document.querySelector('svg.perfil'); if (!svg) return;
  const g = svg.querySelector('.hover');
  if (km == null) { g.hidden = true; sketchMark(t, null); return; }
  const W = 600, L = +svg.dataset.l, R = +svg.dataset.r, kmMax = +svg.dataset.kmmax;
  let best = 0; t.perfil.forEach((p, i) => { if (Math.abs(p[0] - km) < Math.abs(t.perfil[best][0] - km)) best = i; });
  const p = t.perfil[best]; const H = 190, T = 18, B = 26;
  const eMin = Math.floor((t.alt_min_m || 0) / 100) * 100, eMax = Math.ceil((t.alt_max_m || 100) / 100) * 100;
  const x = L + (p[0] / kmMax) * (W - L - R), y = T + (1 - (p[1] - eMin) / (eMax - eMin || 1)) * (H - T - B);
  g.hidden = false; g.querySelector('line').setAttribute('x1', x); g.querySelector('line').setAttribute('x2', x);
  const c = g.querySelector('circle'); c.setAttribute('cx', x); c.setAttribute('cy', y);
  sketchMark(t, kmMax ? p[0] / kmMax : 0);
  const tx = g.querySelector('text'); tx.textContent = `km ${p[0].toLocaleString('es-ES', { maximumFractionDigits: 1 })} · ${p[1].toLocaleString('es-ES')} m`; tx.setAttribute('x', x > W - 110 ? x - 8 : x + 8); tx.setAttribute('y', T + 12); tx.setAttribute('text-anchor', x > W - 110 ? 'end' : 'start');
}
function trackActual() {
  const e = D.data && D.data.itinerario.find((d) => String(d.dia) === String(route().arg)); const st = e && D.tracks[e.dia];
  return st && st.status === 'ok' ? st.data : null;
}
/* Raton o dedo sobre el perfil: punto en el perfil y en el croquis. */
function profileHover(ev) {
  const svg = ev.target.closest('svg.perfil'); if (!svg) return;
  const t = trackActual(); if (!t) return;
  if (ev.type === 'pointerleave') { profileShowKm(t, null); return; }
  const rect = svg.getBoundingClientRect(); const W = 600, L = +svg.dataset.l, R = +svg.dataset.r, kmMax = +svg.dataset.kmmax;
  const xv = (ev.clientX - rect.left) / rect.width * W;
  profileShowKm(t, Math.max(0, Math.min(kmMax, (xv - L) / (W - L - R) * kmMax)));
}
/* Raton o dedo sobre el croquis: busca el punto del track mas cercano y lo lleva al perfil. */
function sketchHover(ev) {
  const svg = ev.target.closest('svg.sketch'); if (!svg) return;
  const t = trackActual(); if (!t || !t._proj) return;
  if (ev.type === 'pointerleave') { profileShowKm(t, null); return; }
  const rect = svg.getBoundingClientRect(); const vb = svg.viewBox.baseVal;
  const x = (ev.clientX - rect.left) / rect.width * vb.width, y = (ev.clientY - rect.top) / rect.height * vb.height;
  const P = t._proj; let best = -1, bd = Infinity;
  t.track.forEach(([la, ln], i) => { const px = P.ox + (ln - P.lo0) * P.kx * P.sc, py = P.oy + (P.la1 - la) * P.sc; const d = (px - x) ** 2 + (py - y) ** 2; if (d < bd) { bd = d; best = i; } });
  if (best < 0 || bd > 30 * 30) { profileShowKm(t, null); return; }
  const cum = trackCum(t); const kmMax = t.perfil[t.perfil.length - 1][0];
  profileShowKm(t, cum[best] / cum[cum.length - 1] * kmMax);
}
function hover(ev) { if (!ev.target || typeof ev.target.closest !== 'function') return; profileHover(ev); sketchHover(ev); }
document.addEventListener('pointermove', hover);
document.addEventListener('pointerleave', hover, true);

/* Nombre de un punto de ruta: salida, destino, o el nombre de e.gpx.vias por orden de via. */
function viaNombre(e, v, idxVia) {
  if (v.tipo === 'start') return 'Salida';
  if (v.tipo === 'destination') return 'Destino';
  const nombres = (e.gpx && e.gpx.vias) || [];
  return nombres[idxVia - 1] || v.nombre.replace('Via Point', 'Vía');
}
function rutaHTML(e) {
  if (!e.gpx) return '';
  const st = D.tracks[e.dia];
  if (!st || st.status === 'loading') { trackLoad(e); return `<h2>Ruta GPX</h2><div class="card"><p class="muted">Cargando la ruta…</p></div>`; }
  if (st.status === 'error') return `<h2>Ruta GPX</h2><div class="card warn"><p>No se pudo cargar el track (${esc(st.error)}).</p><p class="row">${kurvigerBtns(e)} <a class="btn small" href="${esc(rutaViaje(e.gpx.archivo))}" download>Descargar GPX</a></p></div>`;
  const t = st.data;
  const vias = t.vias.filter((v) => v.tipo !== 'shaping');
  const diffKm = t.km - e.km_aprox;
  return `<h2>Ruta GPX</h2>
    <div class="card ruta">
      <div class="card-title"><h3>${esc((e.gpx.kurviger && e.gpx.kurviger.nombre) || t.nombre)}</h3><span class="badge">${esc(t.fuente)}</span></div>
      ${e.gpx.kurviger ? `<p class="row">${kurvigerBtns(e)}</p>` : ''}
      ${trackSketch(t)}
      <h4>Perfil de altitud</h4>
      ${trackProfile(t)}
      <div class="statgrid">
        <div class="stat"><small>Distancia (GPX)</small><b>${fmtKm(t.km)}</b><small>Plan: ${e.km_aprox} km${Math.abs(diffKm) >= 5 ? ` (${diffKm > 0 ? '+' : ''}${Math.round(diffKm)})` : ''}</small></div>
        <div class="stat"><small>Tiempo Kurviger</small><b>${fmtMin(t.duracion_min)}</b><small>Plan: ${esc(e.tiempo_real_aprox)} reales</small></div>
        ${e.gpx.kurviger ? `<div class="stat"><small>Kurviger Cloud ${fmtFecha(e.gpx.kurviger.exportado)}</small><b>${fmtKm(e.gpx.kurviger.km)} · ${fmtMin(e.gpx.kurviger.duracion_min)}</b><small>${e.gpx.kurviger.waypoints} puntos · perfil ${esc(e.gpx.kurviger.perfil)}${Math.abs(e.gpx.kurviger.duracion_min - (t.duracion_min || 0)) >= 15 ? ` · ${e.gpx.kurviger.duracion_min > t.duracion_min ? '+' : '−'}${fmtMin(Math.abs(e.gpx.kurviger.duracion_min - t.duracion_min))} respecto al GPX` : ''}</small></div>` : ''}
        <div class="stat"><small>Desnivel</small><b>+${fmtM(t.subida_m)}</b><small>−${fmtM(t.bajada_m)}</small></div>
        <div class="stat"><small>Altitud</small><b>${fmtM(t.alt_max_m)}</b><small>mín. ${fmtM(t.alt_min_m)}</small></div>
      </div>
      <h4>Puntos de la ruta (${vias.length})</h4>
      <div class="tbl-wrap"><table class="vias"><thead><tr><th>#</th><th>Punto</th><th>km</th><th></th></tr></thead><tbody>${vias.map((v, i) => `<tr><td>${v.tipo === 'start' ? 'S' : v.tipo === 'destination' ? 'F' : i}</td><td>${esc(viaNombre(e, v, i))}</td><td>${v.km.toLocaleString('es-ES', { minimumFractionDigits: 1 })}</td><td><a href="${mapsSearch(`${v.lat},${v.lon}`)}" target="_blank" rel="noopener">mapa ↗</a></td></tr>`).join('')}</tbody></table></div>
      <p class="row">
        ${window.VIAJE_DATA ? '' : `<button class="btn${e.gpx.kurviger ? '' : ' primary'}" type="button" data-mapa="${e.dia}">🗺️ Mapa interactivo</button>`}
        <a class="btn" href="${esc(rutaViaje(e.gpx.archivo))}" download>⬇️ Descargar GPX</a>
        <a class="btn" href="${mapsSearch(`${t.track[0][0]},${t.track[0][1]}`)}" target="_blank" rel="noopener">Inicio en Maps ↗</a>
      </p>
      ${e.gpx.nota ? `<p><small>${esc(e.gpx.nota)}</small></p>` : ''}
      <p><small>Los ${t.puntos_track_original.toLocaleString('es-ES')} puntos del GPX se muestran simplificados a ${t.track.length}. Para navegar, importa el GPX original en Kurviger.</small></p>
    </div>`;
}

/* Mapa interactivo (Leaflet + OpenStreetMap, se carga solo al abrirlo). */
let LMAP = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'vendor/leaflet/leaflet.css'; document.head.appendChild(css);
    const js = document.createElement('script'); js.src = 'vendor/leaflet/leaflet.js'; js.onload = resolve; js.onerror = () => reject(new Error('No se pudo cargar el mapa')); document.head.appendChild(js);
  });
}
function mapaBase() {
  if (LMAP) { LMAP.remove(); LMAP = null; }
  LMAP = L.map('mapa-lienzo', { zoomControl: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(LMAP);
  return LMAP;
}
function mapaAbrirCaja(titulo) {
  const box = document.getElementById('mapa'); box.hidden = false; document.body.classList.add('mapa-abierto');
  const dias = document.getElementById('mapa-dias'); if (dias) { dias.hidden = true; dias.innerHTML = ''; }
  document.getElementById('mapa-titulo').textContent = titulo;
  const ley = document.getElementById('mapa-leyenda'); if (ley) ley.textContent = '';
}
/* Mapa del viaje completo: cada etapa de un color, con su número en mitad del recorrido y una cama en
   cada noche. Abajo, la lista de días: tocar uno lo resalta (y apaga los demás); los días sin moto salen
   con su número en el sitio donde se duerme. */
async function openMapTodos() {
  mapaAbrirCaja('Viaje completo · cargando…');
  try { await loadLeaflet(); } catch (err) { closeMap(); alert(err.message); return; }
  const tracks = await tracksLoadAll();
  if (document.getElementById('mapa').hidden) return;
  mapaBase();
  const it = D.data.itinerario; const bounds = []; const capas = {};
  let ultimoFin = null;
  it.forEach((e, i) => {
    const color = DIA_COLORS[i % DIA_COLORS.length];
    const t = tracks[i];
    if (!t) {
      // Día sin ruta (descanso): su número donde se duerme
      if (!ultimoFin) return;
      const m = L.marker(ultimoFin, { zIndexOffset: 1100, icon: L.divIcon({ className: 'via-icon via-dia via-libre', html: `<span style="border-color:${color};color:${color}">${e.dia}</span>`, iconSize: [26, 26], iconAnchor: [-6, -6] }) }).addTo(LMAP).bindTooltip(`Día ${e.dia} · ${fmtFecha(e.fecha)} · sin moto en ${esc(e.destino)}`);
      capas[e.dia] = { color, marcas: [m], libre: true, centro: ultimoFin };
      return;
    }
    const line = L.polyline(t.track, { color, weight: 5, opacity: .9 }).addTo(LMAP).bindTooltip(`Día ${e.dia} · ${fmtFecha(e.fecha)} · ${esc(e.origen)} → ${esc(e.destino)} · ${fmtKm(t.km)}`, { sticky: true });
    line.on('click', () => { closeMap(); location.hash = `#/etapas/${e.dia}`; });
    bounds.push(line.getBounds());
    const mid = t.track[Math.floor(t.track.length / 2)];
    const num = L.marker(mid, { zIndexOffset: 1000, icon: L.divIcon({ className: 'via-icon via-dia', html: `<span style="background:${color}">${e.dia}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(LMAP).bindTooltip(`Día ${e.dia}: ${esc(e.origen)} → ${esc(e.destino)}`);
    num.on('click', () => mapaResaltar(e.dia));
    const marcas = [num];
    const fin = t.track[t.track.length - 1]; ultimoFin = fin;
    const noche = D.data.alojamientos_resumen.find((n) => n.fecha === e.fecha);
    if (noche) marcas.push(L.marker(fin, { zIndexOffset: 500, icon: L.divIcon({ className: 'via-icon via-noche', html: '<span>🛏️</span>', iconSize: [24, 24], iconAnchor: [-4, 28] }) }).addTo(LMAP).bindTooltip(`Noche ${noche.noche} · ${esc(noche.lugar)}: ${esc(noche.alojamiento)}`));
    capas[e.dia] = { color, line, marcas, bounds: line.getBounds() };
  });
  it.forEach((e) => { const rd = radaresDia(e.dia); rd.en_ruta.forEach((r) => L.marker([r.lat, r.lon], { zIndexOffset: 300, icon: L.divIcon({ className: 'via-icon via-radar', html: `<span>${radarIcono(r)}</span>`, iconSize: [24, 24], iconAnchor: [12, 12] }) }).addTo(LMAP).bindTooltip(`Día ${e.dia} km ${r.km} · ${radarTipo(r)} · ${radarSitio(r)}`)); });
  if (bounds.length) mapaRadares(bounds.reduce((a, b) => a.extend(b)), it.flatMap((e) => radaresDia(e.dia).en_ruta));
  posMarker();
  D.mapaCapas = capas; D.mapaBounds = bounds.length ? bounds.reduce((a, b) => L.latLngBounds(a.getSouthWest(), a.getNorthEast()).extend(b)) : null; D.mapaSel = null;
  document.getElementById('mapa-titulo').textContent = `Viaje completo · ${it.length} días · ${D.data.proyecto.distancia_total_aprox_km} km`;
  const ley = document.getElementById('mapa-leyenda'); if (ley) ley.textContent = ley.textContent ? `${ley.textContent} · toca un día abajo para verlo solo` : 'Toca un día abajo para verlo solo';
  const dias = document.getElementById('mapa-dias');
  if (dias) {
    dias.hidden = false;
    dias.innerHTML = `<button type="button" class="mapa-dia todos activo" data-mapa-dia="">Todos</button>` + it.map((e) => {
      const c = capas[e.dia]; if (!c) return '';
      const txt = c.libre ? `Libre · ${esc(e.destino)}` : `${esc(String(e.origen).replace(/\s*\(.*\)\s*$/, ''))} → ${esc(String(e.destino).replace(/\s*\(.*\)\s*$/, ''))}`;
      return `<button type="button" class="mapa-dia${c.libre ? ' libre' : ''}" data-mapa-dia="${e.dia}" style="--c:${c.color}"><b>${e.dia}</b>${txt}</button>`;
    }).join('');
  }
  if (D.mapaBounds) LMAP.fitBounds(D.mapaBounds, { padding: [24, 24] });
  setTimeout(() => LMAP && LMAP.invalidateSize(), 50);
}
/* Resalta un día en el mapa del viaje completo (o todos con dia vacío). */
function mapaResaltar(dia) {
  const capas = D.mapaCapas; if (!LMAP || !capas) return;
  const sel = dia && String(D.mapaSel) !== String(dia) ? String(dia) : null;
  D.mapaSel = sel;
  Object.keys(capas).forEach((k) => {
    const c = capas[k], on = !sel || k === sel;
    if (c.line) { c.line.setStyle({ weight: sel && on ? 8 : 5, opacity: on ? .95 : .15 }); if (sel && on) c.line.bringToFront(); }
    c.marcas.forEach((m) => m.setOpacity(on ? 1 : .2));
  });
  document.querySelectorAll('#mapa-dias .mapa-dia').forEach((b) => b.classList.toggle('activo', (b.dataset.mapaDia || null) === sel));
  const c = sel && capas[sel];
  if (c && c.bounds) LMAP.fitBounds(c.bounds, { padding: [40, 40] });
  else if (c && c.centro) LMAP.setView(c.centro, 11);
  else if (D.mapaBounds) LMAP.fitBounds(D.mapaBounds, { padding: [24, 24] });
  const chip = sel && document.querySelector(`#mapa-dias [data-mapa-dia="${sel}"]`); if (chip) chip.scrollIntoView({ inline: 'center', block: 'nearest' });
}
async function openMap(dia) {
  if (dia === 'todos') return openMapTodos();
  const e = D.data.itinerario.find((d) => String(d.dia) === String(dia)); const st = e && D.tracks[e.dia]; if (!st || st.status !== 'ok') return;
  const t = st.data;
  mapaAbrirCaja(/^d[ií]a\s*\d/i.test(t.nombre) ? t.nombre : `Día ${e.dia} · ${t.nombre}`);
  try { await loadLeaflet(); } catch (err) { closeMap(); alert(err.message); return; }
  mapaBase();
  const line = L.polyline(t.track, { color: '#1d5fa5', weight: 4, opacity: .9 }).addTo(LMAP);
  t.vias.filter((v) => v.tipo !== 'shaping').forEach((v, i) => {
    const label = v.tipo === 'start' ? 'S' : v.tipo === 'destination' ? 'F' : String(i);
    const icon = L.divIcon({ className: `via-icon via-${v.tipo}`, html: `<span>${label}</span>`, iconSize: [24, 24], iconAnchor: [12, 12] });
    L.marker([v.lat, v.lon], { icon }).addTo(LMAP).bindTooltip(`${viaNombre(e, v, i)} · km ${v.km}`);
  });
  (e.meteo_puntos || []).forEach((p) => L.circleMarker([p.lat, p.lon], { radius: 6, color: '#b2600a', fillColor: '#f0a94a', fillOpacity: .9, weight: 2 }).addTo(LMAP).bindTooltip(`Previsión: ${p.nombre}`));
  (e.gpx.avisos || []).filter((a) => a.lat != null).forEach((a) => L.marker([a.lat, a.lon], { icon: L.divIcon({ className: 'via-icon via-aviso', html: '<span>🔁</span>', iconSize: [24, 24], iconAnchor: [12, 12] }) }).addTo(LMAP).bindTooltip(`${a.lugar} (km ${a.km}): ${a.que}`));
  const radDia = radaresDia(e.dia);
  const radMarca = (r, clase) => L.marker([r.lat, r.lon], { icon: L.divIcon({ className: `via-icon ${clase}`, html: `<span>${radarIcono(r)}</span>`, iconSize: [24, 24], iconAnchor: [12, 12] }) }).addTo(LMAP).bindTooltip(`${radarTipo(r)} · ${radarSitio(r)} (km ${r.km})`);
  radDia.en_ruta.forEach((r) => radMarca(r, 'via-radar'));
  radDia.cerca.forEach((r) => radMarca(r, 'via-radar via-radar-cerca'));
  mapaRadares(line.getBounds(), radDia.en_ruta.concat(radDia.cerca));
  posMarker();
  LMAP.fitBounds(line.getBounds(), { padding: [24, 24] });
  setTimeout(() => LMAP && LMAP.invalidateSize(), 50);
}
function posMarker() {
  if (!LMAP || !D.pos) return;
  L.circle([D.pos.lat, D.pos.lon], { radius: D.pos.acc, color: '#1d5fa5', weight: 1, fillOpacity: .1 }).addTo(LMAP);
  L.marker([D.pos.lat, D.pos.lon], { zIndexOffset: 2000, icon: L.divIcon({ className: 'via-icon via-yo', html: '<span>📍</span>', iconSize: [28, 28], iconAnchor: [14, 14] }) }).addTo(LMAP).bindTooltip('Estoy aquí');
}
function closeMap() { document.getElementById('mapa').hidden = true; document.body.classList.remove('mapa-abierto'); if (LMAP) { LMAP.remove(); LMAP = null; } }

/* Decisiones abiertas de una etapa: cada opcion con sus alternativas. */
function opcionesHTML(e) {
  const ops = (e.opciones || []).filter((o) => /pendiente|decidir/i.test(o.estado));
  if (!ops.length) return '';
  return `<h2>Decisiones del día</h2>
    ${ops.map((o) => `<div class="card opcion">
      <div class="card-title"><h3>${esc(o.titulo)}</h3><span class="badge warn">${esc(o.estado)}</span></div>
      ${o.cuando ? `<p class="muted"><small>${esc(o.cuando)}</small></p>` : ''}
      <div class="alts">${(o.alternativas || []).map((a) => `<div class="alt">
          <b>${esc(a.nombre)}</b>
          <span class="alt-coste">${esc(a.coste)}</span>
          <p>${esc(a.por_que)}</p>
          ${a.como ? `<small><b>En Kurviger:</b> ${esc(a.como)}</small>` : ''}
        </div>`).join('')}</div>
    </div>`).join('')}`;
}

/* ---------- guia turistica por etapa ---------- */
const POI_ICON = { mirador: '🔭', monumento: '🏰', naturaleza: '🌲', pueblo: '🏘️', cafe: '☕', comida: '🍽️', paseo: '🚶' };
function guiaHTML(e) {
  const g = e.guia; if (!g) return '';
  const ver = (g.ver || []).map((v) => `<div class="poi${v.opcional ? ' opcional' : ''}">
      <span class="poi-icon" aria-hidden="true">${POI_ICON[v.tipo] || '📍'}</span>
      <div class="poi-body">
        <div class="poi-head"><b>${esc(v.lugar)}</b>${v.opcional ? '<span class="badge">Opcional</span>' : ''}${v.tiempo ? `<span class="poi-time">⏱ ${esc(v.tiempo)}</span>` : ''}</div>
        <p>${esc(v.que)}</p>
        <small><a href="${v.lat != null ? mapsSearch(`${v.lat},${v.lon}`) : mapsSearch(v.lugar)}" target="_blank" rel="noopener">Ver en el mapa ↗</a></small>
      </div></div>`).join('');
  const c = g.comer;
  return `<h2 id="guia">Guía del día</h2>
    <div class="card guia">
      <p class="lead">${esc(g.resumen)}</p>
      <h4>Qué ver y dónde parar</h4>
      <div class="poi-list">${ver}</div>
      ${c ? `<h4>Dónde comer</h4>
        ${c.desayuno ? `<p><b>☕ Desayuno:</b> ${esc(c.desayuno)}</p>` : ''}
        ${c.cafe_en_ruta ? `<p><b>🥐 Café en ruta:</b> ${esc(c.cafe_en_ruta)}</p>` : ''}
        ${(c.sitios || []).length ? `<div class="sitios">${c.sitios.map((s) => `<div class="sitio"><div class="sitio-head"><b>${esc(s.nombre)}</b><a href="${mapsSearch(`${s.nombre} ${s.donde}`)}" target="_blank" rel="noopener">mapa ↗</a></div><small>${esc(s.donde)}</small><p>${esc(s.que)}</p></div>`).join('')}</div>` : ''}
        ${c.cena ? `<p><b>🌙 Cena:</b> ${esc(c.cena)}</p>` : ''}
        ${c.aviso_horarios ? `<div class="note"><b>Horarios:</b> ${esc(c.aviso_horarios)}</div>` : ''}
        <p>${esc(c.donde)}</p><ul class="platos">${(c.platos || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>${c.nota ? `<p><small>${esc(c.nota)}</small></p>` : ''}` : ''}
      ${g.tarde ? `<h4>La tarde</h4><p>${esc(g.tarde)}</p>` : ''}
      ${g.consejo ? `<div class="note info"><b>Consejo:</b> ${esc(g.consejo)}</div>` : ''}
    </div>`;
}

/* ---------- posicion GPS: donde estoy respecto a la etapa ---------- */
function geoGet() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('Este navegador no tiene GPS')); return; }
    navigator.geolocation.getCurrentPosition((p) => {
      D.pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() }; resolve(D.pos);
    }, (err) => reject(new Error(err.code === 1 ? 'Permiso de ubicación denegado' : err.code === 2 ? 'Sin señal GPS' : 'Tiempo de espera del GPS agotado')), { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
  });
}
function havKm(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const x = Math.sin((b[0] - a[0]) * rad / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin((b[1] - a[1]) * rad / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
/* Situa una posicion sobre el track de una etapa: km recorrido, distancia a la ruta, siguiente via y km restantes. */
function posEnEtapa(t, pos) {
  let best = 0, bd = Infinity;
  t.track.forEach((p, i) => { const d = havKm([pos.lat, pos.lon], p); if (d < bd) { bd = d; best = i; } });
  const cum = trackCum(t); const total = cum[cum.length - 1];
  const km = cum[best] / total * t.km;
  const vias = t.vias.filter((v) => v.tipo !== 'shaping');
  const next = vias.find((v) => v.km > km + 0.3);
  return { km, dist: bd, restante: Math.max(0, t.km - km), next, idxNext: next ? vias.indexOf(next) : -1, pct: Math.round(km / t.km * 100) };
}
function cercaLinks(pos) {
  const q = (what) => `https://www.google.com/maps/search/${encodeURIComponent(what)}/@${pos.lat},${pos.lon},13z`;
  return `<a class="btn small" href="${q('gasolinera')}" target="_blank" rel="noopener">⛽ Gasolinera</a> <a class="btn small" href="${q('taller motos')}" target="_blank" rel="noopener">🔧 Taller de motos</a> <a class="btn small" href="${q('centro de salud')}" target="_blank" rel="noopener">🏥 Centro de salud</a> <a class="btn small" href="${q('farmacia')}" target="_blank" rel="noopener">💊 Farmacia</a>`;
}
function posHTML(e) {
  const pos = D.pos; const t = e && D.tracks[e.dia] && D.tracks[e.dia].data;
  if (D.posError) return `<div class="note"><b>Sin posición:</b> ${esc(D.posError)}</div>`;
  if (!pos) return '';
  const hace = fmtHace(new Date(pos.t).toISOString());
  const link = `https://www.google.com/maps/search/?api=1&query=${pos.lat.toFixed(5)},${pos.lon.toFixed(5)}`;
  let sobre = '';
  if (t) {
    const r = posEnEtapa(t, pos);
    const lejos = r.dist > 1;
    sobre = `<div class="statgrid">
      <div class="stat"><small>Km de la etapa</small><b>${r.km.toLocaleString('es-ES', { maximumFractionDigits: 1 })}</b><small>de ${fmtKm(t.km)} · ${r.pct} %</small></div>
      <div class="stat"><small>Distancia a la ruta</small><b class="${lejos ? 'txt-hot' : 'txt-ok'}">${r.dist < 1 ? `${Math.round(r.dist * 1000)} m` : `${r.dist.toFixed(1)} km`}</b><small>${lejos ? 'Fuera de la ruta' : 'Sobre la ruta'}</small></div>
      <div class="stat"><small>Quedan</small><b>${fmtKm(Math.round(r.restante))}</b><small>${t.duracion_min ? `≈ ${fmtMin(Math.round(r.restante / t.km * t.duracion_min))} de moto` : ''}</small></div>
      <div class="stat"><small>Siguiente punto</small><b>${r.next ? esc(viaNombre(e, r.next, r.idxNext)) : 'Destino'}</b><small>${r.next ? `en ${fmtKm(Math.round((r.next.km - r.km) * 10) / 10)}` : ''}</small></div>
    </div>${lejos ? `<div class="note"><b>Estás a ${r.dist.toFixed(1)} km de la ruta.</b> Si no es a propósito, deja que Kurviger recalcule hacia la ruta o vuelve al último punto: ${r.next ? esc(viaNombre(e, r.next, r.idxNext)) : 'destino'}.</div>` : ''}`;
  }
  return `<div class="card pos"><div class="card-title"><h3>📍 Dónde estoy</h3><span class="muted"><small>${hace} · ±${Math.round(pos.acc)} m</small></span></div>
    ${sobre}
    <p class="row"><a class="btn small" href="${link}" target="_blank" rel="noopener">Ver en Google Maps ↗</a><button class="btn small" type="button" data-compartir-pos>📤 Enviar mi posición</button>${e && !window.VIAJE_DATA && t ? `<button class="btn small" type="button" data-mapa="${e.dia}">🗺️ En el mapa</button>` : ''}</p>
    <p class="row">${cercaLinks(pos)}</p></div>`;
}
/* En la vista Ahora, la posicion se actualiza sola mientras este abierta. */
let POS_WATCH = null;
function seguirPos(on) {
  if (on) {
    if (!D.pos && !D.posLoading && !D.posError) localizar();
    if (POS_WATCH != null || !navigator.geolocation) return;
    POS_WATCH = navigator.geolocation.watchPosition((p) => {
      const antes = D.pos;
      D.pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() };
      if (!antes || havKm([antes.lat, antes.lon], [D.pos.lat, D.pos.lon]) > 0.3) rerender('ahora');
    }, () => { /* se mantiene la ultima posicion */ }, { enableHighAccuracy: true, maximumAge: 20000, timeout: 20000 });
  } else if (POS_WATCH != null) { navigator.geolocation.clearWatch(POS_WATCH); POS_WATCH = null; }
}
async function localizar(dia) {
  D.posError = null; D.posLoading = true; rerender();
  try { await geoGet(); } catch (err) { D.posError = err.message; }
  D.posLoading = false; rerender();
}
async function compartirPos() {
  const pos = D.pos; if (!pos) return;
  const link = `https://www.google.com/maps/search/?api=1&query=${pos.lat.toFixed(5)},${pos.lon.toFixed(5)}`;
  const text = `Estoy aquí: ${link}`;
  if (navigator.share) { try { await navigator.share({ text }); return; } catch (err) { if (err && err.name === 'AbortError') return; } }
  const casa = contacto('en_casa'); const tel = casa && typeof casa === 'object' && casa.telefono ? String(casa.telefono).replace(/\D/g, '') : '';
  window.open(`https://wa.me/${tel ? (tel.length === 9 ? '34' + tel : tel) : ''}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}
function localizarBtn(e) { return `<button class="btn" type="button" data-localizar="${e ? e.dia : ''}"${D.posLoading ? ' disabled' : ''}>📍 ${D.posLoading ? 'Buscando GPS…' : 'Dónde estoy'}</button>`; }

/* ---------- "Ahora": cruza posicion + hora + plan y dice que toca ---------- */
/* Km del track donde cae un punto, y a que distancia esta de la ruta. */
function kmDe(t, lat, lon) {
  const cum = trackCum(t); let best = 0, bd = Infinity;
  t.track.forEach((p, i) => { const d = havKm([lat, lon], p); if (d < bd) { bd = d; best = i; } });
  return { km: cum[best] / cum[cum.length - 1] * t.km, dist: bd };
}
/* Puntos de la guia con su km estimado: por coordenadas, o por el nombre de la via. */
function poisConKm(e, t) {
  const vias = t.vias.filter((v) => v.tipo !== 'shaping');
  const nombreKm = {};
  vias.forEach((v, i) => { nombreKm[norm(viaNombre(e, v, i))] = v.km; });
  return ((e.guia && e.guia.ver) || []).map((p) => {
    if (p.lat != null) { const r = kmDe(t, p.lat, p.lon); return { ...p, km: r.km, lejos: r.dist }; }
    const n = norm(p.lugar);
    const hit = Object.keys(nombreKm).find((k) => k.includes(n) || n.includes(k));
    return hit ? { ...p, km: nombreKm[hit] } : { ...p, km: null };
  }).filter((p) => p.km != null).sort((a, b) => a.km - b.km);
}
function repostajes() { return lsGet(REPOSTAJES_KEY, []); }
function marcarRepostaje(dia, km) {
  const r = repostajes(); r.push({ t: Date.now(), dia: +dia || null, km: km == null ? null : Math.round(km * 10) / 10, lat: D.pos && +D.pos.lat.toFixed(4), lon: D.pos && +D.pos.lon.toFixed(4) });
  lsSet(REPOSTAJES_KEY, r); toast('Repostaje anotado');
}
/* Km recorridos del viaje hasta el punto actual. */
function kmViaje(dia, kmEtapa) {
  let acc = 0;
  D.data.itinerario.forEach((e) => { if (e.dia < dia) acc += e.km_aprox; });
  return acc + (kmEtapa || 0);
}
function kmDesdeRepostaje(dia, kmEtapa) {
  const r = repostajes(); if (!r.length) return null;
  const u = r[r.length - 1]; if (u.dia == null || u.km == null) return null;
  const actual = kmViaje(dia, kmEtapa), antes = kmViaje(u.dia, u.km);
  return actual >= antes - 1 ? Math.max(0, actual - antes) : null;
}
/* Elige la etapa en la que estas: la de hoy si estas cerca, si no la mas cercana de las cargadas. */
function etapaActual(pos) {
  const it = D.data.itinerario, today = todayISO();
  const hoy = it.find((d) => d.fecha === today);
  const con = (e) => { const st = D.tracks[e.dia]; return st && st.status === 'ok' ? st.data : null; };
  if (hoy) { const t = con(hoy); if (t) { const r = posEnEtapa(t, pos); if (r.dist < 3) return { e: hoy, t, r, esHoy: true }; } }
  let best = null;
  it.forEach((e) => { const t = con(e); if (!t) return; const r = posEnEtapa(t, pos); if (!best || r.dist < best.r.dist) best = { e, t, r, esHoy: hoy && e.dia === hoy.dia }; });
  return best;
}
/* Que se puede recortar HOY sin tocar el alojamiento: lo de la lista global que lleve
   "(dia N)" de este dia, mas los puntos que la guia del dia marca como opcionales. */
function recortablesDia(e) {
  const glob = (D.data.proyecto.reglas_globales.recortables_sin_cambiar_alojamiento || [])
    .filter((x) => new RegExp('\\(d[ií]a ' + e.dia + '\\)', 'i').test(x))
    .map((x) => x.replace(/\s*\(d[ií]a \d+\)\s*/i, '').trim());
  const opc = ((e.guia && e.guia.ver) || []).filter((p) => p.opcional)
    .map((p) => p.lugar + (p.tiempo ? ` (${p.tiempo})` : ''));
  return [...new Set([...glob, ...opc])];
}
function fmtRel(min) { return min < 60 ? `${Math.round(min)} min` : `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, '0')} min`; }

function viewAhora() {
  const it = D.data.itinerario, today = todayISO(), now = ahoraMin();
  const hoy = it.find((d) => d.fecha === today);
  it.forEach((e) => { if (!hoy || e.dia === hoy.dia) trackLoad(e); });
  if (hoy) meteoHorasFetch(hoy, false);
  const cabecera = `<div class="card accent"><div class="card-title"><h1>Ahora</h1><span class="muted"><small>${fmtHM(now)}${hoy ? ` · día ${hoy.dia} de ${it.length}` : ''}</small></span></div>
    <p class="row">${localizarBtn(hoy)}${D.pos ? '<button class="btn small" type="button" data-compartir-pos>📤 Enviar posición</button>' : ''}</p>
    ${D.posError ? `<div class="note"><b>Sin posición:</b> ${esc(D.posError)}. Los consejos de abajo van solo por la hora.</div>` : ''}</div>`;
  if (!hoy) {
    const n = daysBetween(today, D.data.proyecto.fechas.inicio);
    return cabecera + (n > 0
      ? `<div class="card warn"><h3>Faltan ${n} día${n === 1 ? '' : 's'}</h3><p>Aún no ha empezado el viaje. <a href="#/listas">Checklist previa</a> · <a href="#/etapas/1">Día 1</a></p></div>`
      : `<div class="card ok"><h3>Viaje terminado</h3><p><a href="#/resumen">Resumen</a></p></div>`);
  }
  const ctx = D.pos ? etapaActual(D.pos) : null;
  const e = (ctx && ctx.e) || hoy, t = ctx && ctx.t, r = ctx && ctx.r;
  /* A menos de 1,5 km del final, la etapa esta hecha: ni progreso, ni retraso, ni puntos por delante. */
  const llegado = !!(r && r.restante < 1.5);
  const cards = [];
  /* 1. Fuera de ruta */
  if (r && r.dist > 1 && !llegado) cards.push({ p: 0, html: `<div class="card warn"><div class="card-title"><h3>⚠️ Fuera de la ruta</h3><span class="badge warn">${r.dist.toFixed(1)} km</span></div>
    <p>Estás a ${r.dist.toFixed(1)} km del track del día ${e.dia}. Si no es a propósito, deja que Kurviger recalcule <b>hacia la ruta</b>, o vuelve al último punto: ${r.next ? esc(viaNombre(e, r.next, r.idxNext)) : 'el destino'}.</p>
    <p class="row">${kurvigerBtns(e)}</p></div>` });
  /* 2. Progreso y llegada estimada */
  if (r && !llegado) {
    const ritmo = t.duracion_min ? t.duracion_min / t.km : 1.1;
    const min = r.restante * ritmo;
    const llega = now + min;
    const tarde = e.llegada_prevista && horaMin(e.llegada_prevista) != null && llega > horaMin(e.llegada_prevista) + 45;
    const rec = tarde ? recortablesDia(e) : [];
    cards.push({ p: 1, html: `<div class="card"><div class="card-title"><h3>Día ${e.dia} · ${esc(e.origen)} → ${esc(e.destino)}</h3><span class="badge">${r.pct} %</span></div>
      <div class="bar"><i style="width:${r.pct}%"></i></div>
      <div class="statgrid">
        <div class="stat"><small>Llevas</small><b>${fmtKm(Math.round(r.km))}</b><small>de ${fmtKm(t.km)}</small></div>
        <div class="stat"><small>Quedan</small><b>${fmtKm(Math.round(r.restante))}</b><small>≈ ${fmtRel(min)} de moto</small></div>
        <div class="stat"><small>Llegada estimada</small><b class="${tarde ? 'txt-hot' : ''}">${fmtHM(Math.min(24 * 60 - 1, Math.round(llega)))}</b><small>plan: ${esc(e.llegada_prevista.split(' ')[0])}</small></div>
        <div class="stat"><small>Siguiente punto</small><b>${r.next ? esc(viaNombre(e, r.next, r.idxNext)) : 'Destino'}</b><small>${r.next ? `en ${fmtKm(Math.round((r.next.km - r.km) * 10) / 10)}` : ''}</small></div>
      </div>
      ${tarde ? `<div class="note">Vas con retraso sobre el plan. ${rec.length ? `Hoy puedes saltarte, sin tocar el alojamiento: ${esc(rec.join(' · '))}.` : 'Hoy no hay paradas opcionales que saltar: acorta las paradas, no alargues la comida y avisa al alojamiento si se hace de noche.'}</div>` : ''}</div>` });
  }
  /* 2b. Sin GPS o ya en destino: el plan del dia, sin cuenta atras */
  if (!r || llegado) {
    const m = meteoDia(e), v = m.verdict ? VERDICT[m.verdict] : null;
    cards.push({ p: 1, html: `<div class="card"><div class="card-title"><h3>Día ${e.dia} · ${esc(e.origen)} → ${esc(e.destino)}</h3><span class="badge">${fmtKm(e.km_aprox)}</span></div>
      <div class="statgrid">
        <div class="stat"><small>Salida</small><b>${esc(e.salida.split(' ')[0])}</b><small>${esc(e.tiempo_real_aprox)} de moto</small></div>
        <div class="stat"><small>Llegada prevista</small><b>${esc(e.llegada_prevista.split(' ')[0])}</b><small>${esc(e.destino)}</small></div>
        ${v ? `<div class="stat"><small>Previsión</small><b>${esc(v.txt)}</b><small>${m.tmin != null ? `${Math.round(m.tmin)}° / ${Math.round(m.tmax)}°` : ''}</small></div>` : ''}
        <div class="stat"><small>Puntos de despiste</small><b>${((e.gpx && e.gpx.avisos) || []).length}</b><small><a href="#/etapas/${e.dia}">ver la etapa</a></small></div>
      </div>
      ${D.pos ? '' : '<div class="note">Dale a <b>Dónde estoy</b> para que cuente kilómetros, gasolina, despistes y llegada estimada.</div>'}
      ${llegado ? '' : alojamientoMini(e)}</div>` });
  }
  /* 3. Despistes que vienen */
  if (r && !llegado) {
    const av = ((e.gpx && e.gpx.avisos) || []).filter((a) => a.km > r.km - 1 && a.km < r.km + 25).sort((a, b) => a.km - b.km)[0];
    if (av) cards.push({ p: 2, html: `<div class="card"><div class="card-title"><h3>🔁 ${esc(av.lugar)}</h3><span class="badge">${av.km <= r.km ? 'aquí' : `en ${fmtKm(Math.round((av.km - r.km) * 10) / 10)}`}</span></div><p>${esc(av.que)}</p></div>` });
  }
  /* 3b. Radares: primero el que viene por la ruta; si no hay, lo que tengas alrededor */
  {
    const rad = r && !llegado ? radaresDia(e.dia).en_ruta.filter((x) => x.km > r.km - 1 && x.km < r.km + 15).sort((x, y) => x.km - y.km)[0] : null;
    if (rad) {
      cards.push({ p: 1.5, html: `<div class="card"><div class="card-title"><h3>${radarIcono(rad)} Radar ${rad.tipo === 'tramo' ? 'de tramo' : 'fijo'}</h3><span class="badge${rad.km - r.km < 3 ? ' warn' : ''}">${rad.km <= r.km ? 'aquí' : `en ${fmtKm(Math.round((rad.km - r.km) * 10) / 10)}`}</span></div>
        <p>${esc(radarSitio(rad))} · sentido pk ${esc(rad.sentido || '?')} (puede estar en la calzada contraria).</p>
        <p><small><a href="#/radares">Todos los radares del viaje</a></small></p></div>` });
    } else if (D.pos) {
      const cerca = radaresCerca(D.pos, 20, 3);
      if (cerca.length) cards.push({ p: 3.5, html: `<div class="card"><div class="card-title"><h3>📷 Radares alrededor</h3><span class="badge">${fmtKm(Math.round(cerca[0].dist_km * 10) / 10)}</span></div>
        <p class="muted"><small>Ninguno sobre la ruta de hoy. Estos son los más cercanos a donde estás, en cualquier dirección.</small></p>
        <ul class="radar-cerca">${cerca.map((x) => `<li><b>${fmtKm(Math.round(x.dist_km * 10) / 10)} al ${esc(x.rumbo)}</b> · ${radarIcono(x)} ${esc(radarTipo(x))} · ${esc(radarSitio(x))} <a href="${mapsSearch(`${x.lat},${x.lon}`)}" target="_blank" rel="noopener">mapa ↗</a></li>`).join('')}</ul>
        <p><small><a href="#/radares">Todos los radares del viaje</a></small></p></div>` });
    }
  }
  /* 4. Comer, segun la hora */
  const c = e.guia && e.guia.comer;
  if (c) {
    let tipo = null;
    if (now < 10 * 60) tipo = { k: 'desayuno', t: '☕ Desayuno', v: c.desayuno };
    else if (now < 12 * 60) tipo = { k: 'cafe', t: '🥐 Café en ruta', v: c.cafe_en_ruta };
    else if (now < 16 * 60) tipo = { k: 'comida', t: '🍽️ Hora de comer', v: c.donde };
    else tipo = { k: 'cena', t: now < 19 * 60 ? '🌙 Esta noche, para cenar' : '🌙 Cena', v: c.cena };
    if (tipo && tipo.v) {
      const sitios = tipo.k === 'comida' ? (c.sitios || []) : [];
      cards.push({ p: tipo.k === 'comida' ? 2.5 : 4, html: `<div class="card"><h3>${tipo.t}</h3><p>${esc(tipo.v)}</p>
        ${sitios.length ? `<div class="sitios">${sitios.map((s) => `<div class="sitio"><div class="sitio-head"><b>${esc(s.nombre)}</b><a href="${mapsSearch(`${s.nombre} ${s.donde}`)}" target="_blank" rel="noopener">mapa ↗</a></div><small>${esc(s.donde)}</small><p>${esc(s.que)}</p></div>`).join('')}</div>` : ''}
        ${c.aviso_horarios && tipo.k === 'comida' ? `<div class="note">${esc(c.aviso_horarios)}</div>` : ''}</div>` });
    }
  }
  /* 5. Que ver, lo que viene por delante */
  if (r && t && !llegado) {
    const pois = poisConKm(e, t).filter((p) => p.km > r.km - 0.5 && p.km < r.km + 40).slice(0, 3);
    if (pois.length) cards.push({ p: 3, html: `<div class="card"><h3>Por delante</h3><div class="poi-list">${pois.map((v) => `<div class="poi${v.opcional ? ' opcional' : ''}">
        <span class="poi-icon" aria-hidden="true">${POI_ICON[v.tipo] || '📍'}</span>
        <div class="poi-body"><div class="poi-head"><b>${esc(v.lugar)}</b><span class="badge">${v.km <= r.km ? 'aquí' : `en ${fmtKm(Math.round((v.km - r.km) * 10) / 10)}`}</span>${v.tiempo ? `<span class="poi-time">⏱ ${esc(v.tiempo)}</span>` : ''}</div>
        <p>${esc(v.que)}</p><small><a href="${v.lat != null ? mapsSearch(`${v.lat},${v.lon}`) : mapsSearch(v.lugar)}" target="_blank" rel="noopener">Ver en el mapa ↗</a></small></div></div>`).join('')}</div></div>` });
  }
  /* 6. Horario del dia */
  if (e.horario_orientativo) {
    const idx = e.horario_orientativo.findIndex((h) => { const m = horaMin(h.hora); return m != null && m >= now; });
    const h = idx >= 0 ? e.horario_orientativo[idx] : null;
    if (h) { const m = horaMin(h.hora);
      cards.push({ p: 3.5, html: `<div class="note info"><b>Según el horario:</b> ${esc(h.lugar)} a las ${esc(h.hora)}${m > now ? ` (en ${fmtRel(m - now)})` : ''} · ${esc(h.que)}</div>` }); }
    else { const u = e.horario_orientativo[e.horario_orientativo.length - 1];
      cards.push({ p: 3.5, html: `<div class="note info"><b>Horario del día cumplido.</b> Última parada prevista: ${esc(u.lugar)} (${esc(u.hora)}).</div>` }); }
  }
  /* 7. Tiempo */
  const hd = D.meteoH.byDay[e.dia];
  if (hd && hd.fecha === e.fecha) { const tt = tormentaTarde(hd);
    if (tt && tt.h * 60 > now - 60) cards.push({ p: 1.5, html: `<div class="card warn"><h3>⛈️ Lluvia o tormenta</h3><p>Desde las ${tt.h}:00 en ${esc(tt.punto)}, ${tt.pp} % de probabilidad.${tt.h * 60 > now ? ` Faltan ${fmtRel(tt.h * 60 - now)}.` : ''} Forro impermeable puesto y guantes Sand 5 del baúl a mano.</p><p><a class="btn small" href="#/tiempo">Ver el tiempo</a></p></div>` }); }
  /* 8. Gasolina */
  const aut = D.data.proyecto.moto.autonomia_orientativa_km;
  if (r) {
    const desde = kmDesdeRepostaje(e.dia, r.km);
    const usado = desde == null ? kmViaje(e.dia, r.km) : desde;
    const pct = Math.min(100, Math.round(usado / aut * 100));
    const alerta = usado > aut * 0.5 && !llegado;
    cards.push({ p: alerta ? 2.2 : 6, html: `<div class="card${alerta ? ' warn' : ''}"><div class="card-title"><h3>⛽ Gasolina</h3><span class="badge${alerta ? ' warn' : ''}">${usado.toLocaleString('es-ES', { maximumFractionDigits: 0 })} km</span></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <p><small>${desde == null ? `Desde la salida de ${esc(D.data.itinerario[0].origen)} (marca un repostaje para que cuente bien)` : 'Desde el último repostaje'} · autonomía orientativa ${aut} km.</small></p>
      ${alerta ? `<div class="note">${esc(D.data.proyecto.moto.regla_gasolina)}</div>` : ''}
      ${gasPorDelanteHTML(e, r, llegado)}
      <p class="row"><button class="btn small" type="button" data-repostaje="${e.dia}|${r.km.toFixed(1)}">⛽ He repostado aquí</button>${D.pos ? `<a class="btn small" href="https://www.google.com/maps/search/gasolinera/@${D.pos.lat},${D.pos.lon},13z" target="_blank" rel="noopener">Gasolineras cerca ↗</a>` : ''}</p></div>` });
  }
  /* 9. Al llegar */
  const rut = D.data.rutina_diaria, llegada = rut.llegada || [];
  if (r && r.restante < 25) cards.push({ p: 2.8, html: `<div class="card ok"><h3>${llegado ? `Ya en ${esc(e.destino)}` : 'Llegando: al bajarte'}</h3>${list(llegada)}${e.mantenimiento ? `<div class="note mant"><b>🔧 Hoy toca:</b> ${esc(e.mantenimiento.que)}</div>` : ''}${alojamientoMini(e)}</div>` });
  else if (e.mantenimiento) cards.push({ p: 5, html: `<div class="note mant"><b>🔧 Al llegar hoy:</b> ${esc(e.mantenimiento.que)}</div>` });
  /* Ya en el hotel, o de noche: lo que importa es esta noche y mañana. */
  const manana = it.find((x) => x.dia === e.dia + 1);
  if (llegado || now >= 19 * 60) {
    cards.push({ p: 2.9, html: `<div class="card"><h3>🌙 Esta noche</h3>${list(rut.noche_anterior || [])}</div>` });
    if (manana) {
      const m = meteoDia(manana), v = m.verdict ? VERDICT[m.verdict] : null;
      cards.push({ p: 3.2, html: `<div class="card"><div class="card-title"><h3>Mañana · día ${manana.dia}</h3><span class="badge">${fmtKm(manana.km_aprox)}</span></div>
        <p><b>${esc(manana.origen)} → ${esc(manana.destino)}</b></p>
        <div class="statgrid">
          <div class="stat"><small>Salida</small><b>${esc(manana.salida.split(' ')[0])}</b><small>${esc(manana.tiempo_real_aprox)} de moto</small></div>
          <div class="stat"><small>Llegada prevista</small><b>${esc(manana.llegada_prevista.split(' ')[0])}</b><small>${esc(manana.destino)}</small></div>
          ${v ? `<div class="stat"><small>Previsión</small><b>${esc(v.txt)}</b><small>${m.tmin != null ? `${Math.round(m.tmin)}° / ${Math.round(m.tmax)}°` : ''}</small></div>` : ''}
          <div class="stat"><small>Puntos de despiste</small><b>${((manana.gpx && manana.gpx.avisos) || []).length}</b><small><a href="#/etapas/${manana.dia}">ver la etapa</a></small></div>
        </div>
        ${manana.mantenimiento ? `<div class="note mant"><b>🔧 Mañana al llegar:</b> ${esc(manana.mantenimiento.que)}</div>` : ''}
        <p class="row"><a class="btn" href="#/etapas/${manana.dia}">Ficha del día ${manana.dia}</a>${kurvigerBtns(manana)}</p></div>` });
    }
  }
  /* 10. Posicion y accesos rapidos */
  if (D.pos) cards.push({ p: 7, html: posHTML(e) });
  cards.push({ p: 8, html: `<div class="card"><h3>Accesos rápidos</h3><p class="row">${kurvigerBtns(e)}<a class="btn" href="#/etapas/${e.dia}">Ficha del día</a>${avisarBtn(e)}<a class="btn" href="#/sos">🆘 Emergencia</a></p></div>` });
  return cabecera + cards.sort((a, b) => a.p - b.p).map((x) => x.html).join('');
}
function alojamientoMini(e) {
  const a = e.alojamiento, n = D.data.alojamientos_resumen.find((x) => x.fecha === e.fecha);
  if (!a && !n) return '';
  const nombre = a ? a.nombre : n.alojamiento, tel = a ? a.telefono : n.telefono;
  return `<p><b>${esc(nombre)}</b>${a ? `<br><small>${esc(a.direccion)}</small>` : ''}<br>📞 ${telLink(tel)}${a ? ` · <a href="${mapsDir(a.direccion)}" target="_blank" rel="noopener">Cómo llegar ↗</a>` : ''}</p>`;
}

/* Panel de emergencia: llamadas grandes, posicion y datos del seguro. */
function viewSos() {
  const c = D.data.contactos, it = D.data.itinerario, today = todayISO(), s = D.data.seguro;
  const hoy = it.find((d) => d.fecha === today);
  const casa = contacto('en_casa'), seg = contacto('seguro_asistencia');
  const loc = contactosLocales();
  const big = (icon, label, tel, sub, cls = '') => tel ? `<a class="call ${cls}" href="tel:${esc(String(tel).replace(/\s+/g, ''))}"><span class="call-icon">${icon}</span><b>${esc(label)}</b><small>${esc(sub || tel)}</small></a>` : '';
  const n = hoy ? D.data.alojamientos_resumen.find((x) => x.fecha === today) : null;
  const localForm = (k, label, ph) => `<form class="tel-local" data-contacto="${k}" data-campo="texto"><label for="sos-${k}">${label} · en este móvil</label><div class="row"><input id="sos-${k}" type="text" placeholder="${ph}" value="${esc(loc[k + ':texto'] || '')}" autocomplete="off"><button class="btn small primary" type="submit">Guardar</button>${loc[k + ':texto'] ? '<button class="btn small danger" type="button" data-borrar>Borrar</button>' : ''}</div></form>`;
  return `<div class="card sos-head"><h1>🆘 Emergencia</h1><p>Primero a salvo, chaleco puesto, moto fuera de la calzada si se puede. Luego llama.</p></div>
    <div class="calls sos-calls">
      ${big('🚨', 'Emergencias', c.emergencias, c.emergencias_nota || c.emergencias, 'sos')}
      ${big('🛡️', typeof seg === 'object' ? seg.compania : 'Seguro', typeof seg === 'object' ? seg.telefono : seg, 'Asistencia 24 h')}
      ${typeof seg === 'object' && seg.telefonos_alternativos ? big('🛡️', 'Seguro (alternativo)', seg.telefonos_alternativos[0]) : ''}
      ${big('🏠', typeof casa === 'object' ? casa.nombre : 'En casa', typeof casa === 'object' ? casa.telefono : casa, typeof casa === 'object' && !casa.telefono ? '' : undefined) || `<span class="call pend"><span class="call-icon">🏠</span><b>En casa</b><small>Añade el número en Resumen</small></span>`}
      ${n ? big('🛏️', 'Alojamiento de hoy', n.telefono, n.alojamiento) : ''}
      ${(Array.isArray(c.otros) ? c.otros : []).filter((o) => o.sos && o.telefono).map((o) => big(o.icono || '📞', o.nombre, o.telefono, o.nota_corta || o.telefono)).join('')}
    </div>
    <h2>Mi posición</h2>
    <p class="row">${localizarBtn(hoy)}</p>
    ${posHTML(hoy)}
    ${!D.pos && !D.posError ? '<p class="muted"><small>Pulsa «Dónde estoy» para obtener las coordenadas por GPS (funciona sin cobertura) y enviarlas por WhatsApp o compartir.</small></p>' : ''}
    <h2>Qué decir al ${esc(c.emergencias)}</h2>${c.emergencias_nota ? `<p class="muted"><small>${esc(c.emergencias_nota)}</small></p>` : ''}
    <div class="card"><ol><li>Dónde estás: carretera, punto kilométrico o pueblo más cercano, o las coordenadas de arriba.</li><li>Qué ha pasado y cuántas personas hay heridas; si respiran y están conscientes.</li><li>Que vas en moto, solo, y el estado de la vía (curva, sin visibilidad).</li><li>No cuelgues hasta que te lo digan.</li></ol></div>
    <h2>Datos para el seguro</h2>
    <div class="card"><dl>${s ? `<dt>Póliza</dt><dd>${esc(s.compania)} · ${esc(s.producto.split(' (')[0])}${loc['seguro_asistencia:poliza'] ? `<br><b>Nº ${esc(loc['seguro_asistencia:poliza'])}</b>` : '<br><small>Nº de póliza: guárdalo en Resumen → Contactos</small>'}</dd>` : ''}<dt>Moto</dt><dd>${esc(D.data.proyecto.moto.modelo)}${loc['matricula:texto'] ? ` · matrícula <b>${esc(loc['matricula:texto'])}</b>` : ''}</dd></dl>
      ${localForm('matricula', 'Matrícula', '0000 XXX')}
      ${localForm('medico', 'Datos médicos', 'Alergias, medicación, grupo sanguíneo…')}
      ${loc['medico:texto'] ? `<div class="note info"><b>Médico:</b> ${esc(loc['medico:texto'])}</div>` : ''}
      <p><small>Estos datos se guardan solo en este dispositivo.</small></p></div>
    ${s ? `<h2>Pasos con el seguro</h2><div class="card"><ol>${s.en_caso_de.averia_o_accidente.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></div>` : ''}`;
}

/* ---------- avisar en casa: resumen del dia para compartir ---------- */
function resumenDiaTexto(e) {
  const a = e.alojamiento; const m = meteoDia(e); const v = m.verdict ? VERDICT[m.verdict] : null;
  const l = [`🏍️ Día ${e.dia} de ${D.data.itinerario.length} · ${cap(e.dia_semana)} ${fmtFecha(e.fecha)}`,
    `${e.origen} → ${e.destino}`,
    `Salida ${e.salida.split(' ')[0]} · llegada prevista ${e.llegada_prevista.split(' ')[0]} · ${e.km_aprox} km (${e.tiempo_real_aprox} de conducción)`];
  if (a) l.push(`Duermo en ${a.nombre}, ${a.direccion}. Tel. ${a.telefono}`);
  else { const n = D.data.alojamientos_resumen.find((x) => x.fecha === e.fecha); if (n) l.push(`Duermo en ${n.alojamiento} (${n.lugar}).${n.telefono ? ` Tel. ${n.telefono}` : ''}`); }
  if (v) l.push(`Previsión: ${v.txt}${m.tmin != null ? ` · ${Math.round(m.tmin)}°/${Math.round(m.tmax)}°` : ''}`);
  const nav = D.data.proyecto.navegacion; if (nav && nav.ubicacion_compartida) l.push(`Ubicación en tiempo real: ${nav.ubicacion_compartida}`);
  return l.join('\n');
}
function avisarBtn(e) {
  return `<button class="btn" type="button" data-avisar="${e.dia}" title="Enviar el resumen del día a casa">📤 Avisar en casa</button>`;
}
async function avisarCasa(dia) {
  const e = D.data.itinerario.find((d) => String(d.dia) === String(dia)); if (!e) return;
  const text = resumenDiaTexto(e);
  if (navigator.share) { try { await navigator.share({ title: `Día ${e.dia} · ${nombreCorto()}`, text }); return; } catch (err) { if (err && err.name === 'AbortError') return; } }
  const casa = contacto('en_casa'); const tel = casa && typeof casa === 'object' && casa.telefono ? String(casa.telefono).replace(/\D/g, '') : '';
  const num = tel ? (tel.length === 9 ? '34' + tel : tel) : '';
  window.open(`https://wa.me/${num}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}
function toast(msg, ms = 2500) {
  const t = document.getElementById('toast'); const b = document.getElementById('toast-btn');
  document.getElementById('toast-text').textContent = msg; b.hidden = true; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; b.hidden = false; }, ms);
}

/* Progreso del viaje y proxima parada del dia (segun el horario orientativo y la hora actual). */
function progresoViaje(hoy) {
  const it = D.data.itinerario;
  const hechos = it.filter((d) => d.dia < hoy.dia).reduce((s, d) => s + d.km_aprox, 0);
  const total = it.reduce((s, d) => s + d.km_aprox, 0);
  const pct = Math.round((hechos / total) * 100);
  return `<div class="card"><div class="card-title"><h3>Día ${hoy.dia} de ${it.length}</h3><span class="muted">${hechos} km hechos · ${total - hechos} km por delante</span></div><div class="bar"><i style="width:${pct}%"></i></div></div>`;
}
function proximaParada(e) {
  const h = e.horario_orientativo; if (!h || !h.length || e.fecha !== todayISO()) return '';
  const now = ahoraMin();
  const idx = h.findIndex((x) => { const m = horaMin(x.hora); return m != null && m >= now; });
  if (idx < 0) return `<div class="note info"><b>Horario del día cumplido.</b> Última parada prevista: ${esc(h[h.length - 1].lugar)} (${esc(h[h.length - 1].hora)}).</div>`;
  const p = h[idx], m = horaMin(p.hora), en = m - now;
  return `<div class="note info"><b>Próximo:</b> ${esc(p.lugar)} a las ${esc(p.hora)}${en > 0 ? ` (en ${en >= 60 ? `${Math.floor(en / 60)} h ${en % 60} min` : `${en} min`})` : ''} · ${esc(p.que)}${h[idx + 1] ? `<br><small>Después: ${esc(h[idx + 1].lugar)} (${esc(h[idx + 1].hora)})</small>` : ''}</div>`;
}
function presionesHTML(m, corto) {
  const p = m.presiones; if (!p) return '';
  const bar = (v) => v.toLocaleString('es-ES', { minimumFractionDigits: 1 });
  const head = `<b>${bar(p.delantera_bar)} bar</b> delante · <b>${bar(p.trasera_bar)} bar</b> detrás${p.en_frio ? ' (en frío)' : ''}`;
  if (corto) return head;
  return `${head}<br><small>${p.delantera_psi ? `${p.delantera_psi} / ${p.trasera_psi} psi. ` : ''}${esc(p.con_carga || '')} ${esc(p.comprobar || '')}${p.fuente ? `<br>${esc(p.fuente)}` : ''}</small>`;
}
/* Puntos de despiste de la etapa: idas y vueltas, bucles, vias dobles. */
function avisosNavHTML(e) {
  const av = e.gpx && e.gpx.avisos; if (!e.gpx || !av) return '';   // sin campo avisos: no se ha revisado el GPX
  if (!av.length) return `<h2>Puntos de despiste</h2><div class="card ok"><p>Ninguno: la ruta es lineal, sin idas y vueltas ni vías dobles. Seguir a Kurviger.</p></div>`;
  return `<h2>Puntos de despiste (${av.length})</h2>
    <div class="card"><ol class="despistes">${av.map((a) => `<li><div class="desp-head"><b>${esc(a.lugar)}</b><span class="badge">km ${a.km}</span>${a.lat != null ? `<a href="${mapsSearch(`${a.lat},${a.lon}`)}" target="_blank" rel="noopener">mapa ↗</a>` : ''}</div><p>${esc(a.que)}</p></li>`).join('')}</ol>
    <p><small>Sitios donde Kurviger te hará dar la vuelta o repetir carretera. Ninguno es un error: están comprobados sobre el GPX.</small></p></div>`;
}
function kurvigerBtns(e) {
  const k = e.gpx && e.gpx.kurviger; if (!k) return '';
  return `<a class="btn primary" href="${esc(k.cloud_url)}" target="_blank" rel="noopener">🧭 Abrir en Kurviger</a>${k.plan_url ? ` <a class="btn" href="${esc(k.plan_url)}" target="_blank" rel="noopener">Kurviger web ↗</a>` : ''}`;
}
function cortesAviso(e) {
  const k = e.gpx && e.gpx.kurviger; if (!k || !k.cortes_reportados) return '';
  return `<div class="note"><b>🚧 Kurviger informa de ${k.cortes_reportados} corte${k.cortes_reportados > 1 ? 's' : ''} de carretera en esta ruta</b> (datos del ${fmtFecha(k.exportado)}). Abrir la ruta en Kurviger antes de salir, ver el tramo afectado y decidir el desvío.</div>`;
}
/* Mantenimiento del dia (engrase de cadena y demas), destacado en la ficha. */
function mantenimientoAviso(e) {
  const m = e.mantenimiento; if (!m) return '';
  return `<div class="note mant"><b>🔧 Al llegar hoy:</b> ${esc(m.que)}
    ${m.km_acumulados ? `<br><small>${m.km_acumulados.toLocaleString('es-ES')} km acumulados del viaje${m.desde_la_ultima && m.desde_la_ultima !== m.km_acumulados ? ` · ${m.desde_la_ultima.toLocaleString('es-ES')} km desde la última vez` : ''}</small>` : ''}
    ${m.detalle ? `<details><summary>Cómo se hace</summary><p>${esc(m.detalle)}</p></details>` : ''}</div>`;
}
function gasolinaAviso(e) {
  const aut = D.data.proyecto.moto.autonomia_orientativa_km; if (!aut) return '';
  if (e.km_aprox >= aut * 0.6) return `<div class="note"><b>⛽ Repostar en ruta:</b> ${e.km_aprox} km con ${aut} km de autonomía orientativa. Llenar en el primer pueblo grande, no apurar.</div>`;
  return '';
}
function solHTML(e) {
  const pt = (e.meteo_puntos || [])[e.meteo_puntos.length - 1]; if (!pt) return '';
  const s = solDia(pt.lat, pt.lon, e.fecha, e.zona_horaria); if (!s || !s.ocaso) return '';
  return `<span title="Ocaso en ${esc(pt.nombre)}">🌇 Anochece a las ${s.ocaso}${e.zona_horaria && e.zona_horaria !== D.data.meteo.zona_horaria ? ' (hora local)' : ''}</span>`;
}

/* ---------- diario y gastos del dia (solo en este dispositivo) ---------- */
const GASTO_TIPOS = { gasolina: '⛽ Gasolina', comida: '🍽️ Comida', alojamiento: '🛏️ Alojamiento', otros: '🧾 Otros' };
function gastosDia(dia) { return (lsGet(GASTOS_KEY, {})[dia] || []); }
function gastosTotal(lista) { return lista.reduce((s, g) => s + (+g.importe || 0), 0); }
function diarioHTML(e) {
  const txt = lsGet(DIARIO_KEY, {})[e.dia] || '';
  const g = gastosDia(e.dia); const tot = gastosTotal(g);
  return `<h2>Diario y gastos del día</h2>
    <div class="card diario">
      <label for="diario-${e.dia}"><b>Diario</b> <small>· se guarda solo mientras escribes, en este móvil</small></label>
      <textarea id="diario-${e.dia}" data-diario="${e.dia}" rows="3" placeholder="Cómo ha ido, km reales, qué repetirías…">${esc(txt)}</textarea>
      <h4>Gastos ${g.length ? `<span class="badge">${fmtEur(tot)}</span>` : ''}</h4>
      ${g.length ? `<ul class="gastos">${g.map((x, i) => `<li><span>${GASTO_TIPOS[x.tipo] || x.tipo}${x.concepto ? ` · ${esc(x.concepto)}` : ''}</span><b>${fmtEur(+x.importe)}</b><button class="btn small danger" type="button" data-gasto-borrar="${e.dia}|${i}" title="Borrar">✕</button></li>`).join('')}</ul>` : ''}
      <form class="gasto-form row" data-gasto="${e.dia}">
        <select name="tipo">${Object.keys(GASTO_TIPOS).map((k) => `<option value="${k}">${GASTO_TIPOS[k]}</option>`).join('')}</select>
        <input name="importe" type="number" inputmode="decimal" step="0.01" min="0" placeholder="€" required>
        <input name="concepto" type="text" placeholder="Concepto (opcional)">
        <button class="btn small primary" type="submit">Añadir</button>
      </form>
    </div>`;
}
function gastosResumenHTML() {
  const all = lsGet(GASTOS_KEY, {}); const dias = Object.keys(all).filter((k) => all[k].length);
  if (!dias.length) return '';
  const porTipo = {}; let tot = 0;
  dias.forEach((k) => all[k].forEach((x) => { porTipo[x.tipo] = (porTipo[x.tipo] || 0) + (+x.importe || 0); tot += +x.importe || 0; }));
  return `<h2>Gastos del viaje</h2><div class="card"><div class="card-title"><h3>${fmtEur(tot)}</h3><span class="muted">${dias.length} día${dias.length === 1 ? '' : 's'} con gastos</span></div>
    <p>${Object.keys(porTipo).map((k) => `${GASTO_TIPOS[k] || k} <b>${fmtEur(porTipo[k])}</b>`).join(' · ')}</p>
    <p><small>${dias.sort((a, b) => a - b).map((k) => `<a href="#/etapas/${k}">Día ${k}: ${fmtEur(gastosTotal(all[k]))}</a>`).join(' · ')}</small></p></div>`;
}

/* ---------- buscador ---------- */
/* ---------- Pueblos: "tienes que visitar tal sitio". A que distancia queda de la ruta y que dia ---------- */
/* Geocodificador de Open-Meteo: gratuito, sin clave y del mismo proveedor que la meteo. */
D.pueblo = { q: '', status: 'idle', hits: [], sel: null, error: null };
async function puebloBuscar(q) {
  D.pueblo = { q, status: 'loading', hits: [], sel: null, error: null }; rerender('pueblos');
  try {
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=es&format=json`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const paises = D.data.proyecto.paises || ['ES'];
    const hits = (j.results || []).filter((x) => paises.includes(x.country_code)).map((x) => ({ nombre: x.name, prov: x.admin2 || x.admin1 || '', com: x.admin1 || '', lat: x.latitude, lon: x.longitude, pob: x.population }));
    await tracksLoadAll(); // para pintar el resultado de una vez, sin repintados que borren el cuadro
    D.pueblo = { q, status: 'ok', hits, sel: hits.length === 1 ? hits[0] : null, error: hits.length ? null : (paises.length === 1 && paises[0] === 'ES' ? 'No encuentro ningún sitio en España con ese nombre.' : 'No encuentro ningún sitio con ese nombre en los países del viaje.') + ' Prueba sin acentos o con el nombre completo.' };
    if (D.pueblo.sel) puebloGuardar(D.pueblo.sel);
  } catch (err) {
    D.pueblo = { q, status: 'error', hits: [], sel: null, error: navigator.onLine ? err.message : 'Sin conexión: el buscador de pueblos necesita red. Los ya consultados siguen abajo.' };
  }
  rerender('pueblos');
}
function puebloGuardar(p) {
  const l = lsGet(PUEBLOS_KEY, []).filter((x) => !(x.nombre === p.nombre && x.prov === p.prov));
  l.unshift({ nombre: p.nombre, prov: p.prov, lat: p.lat, lon: p.lon, t: Date.now() });
  lsSet(PUEBLOS_KEY, l.slice(0, 30));
}
/* Para cada etapa con track: distancia minima al recorrido y km del track donde cae. */
function puebloContraRuta(p) {
  const today = todayISO();
  return D.data.itinerario.map((e) => {
    const st = D.tracks[e.dia]; if (!st || st.status !== 'ok') return null;
    const t = st.data; let bi = 0, bd = Infinity;
    t.track.forEach((pt, i) => { const d = havKm([p.lat, p.lon], pt); if (d < bd) { bd = d; bi = i; } });
    const cum = trackCum(t); const km = cum[bi] / cum[cum.length - 1] * t.km;
    const vias = t.vias.filter((v) => v.tipo !== 'shaping');
    let iv = 0; vias.forEach((v, i) => { if (v.km <= km) iv = i; });
    const dCarr = bd * 1.4; // en linea recta a por carretera, aproximado
    return { e, t, dist: bd, km, cerca: viaNombre(e, vias[iv], iv), pasado: e.fecha < today, hoy: e.fecha === today, desvioKm: Math.round(dCarr * 2), desvioMin: Math.round(dCarr * 2 * 1.5) };
  }).filter(Boolean).sort((a, b) => a.dist - b.dist);
}
function puebloVeredicto(r) {
  if (r.dist < 2) return { cls: 'ok', txt: 'Está en la ruta' };
  if (r.dist < 12) return { cls: 'ok', txt: 'Desvío corto' };
  if (r.dist < 35) return { cls: 'warn', txt: 'Desvío largo' };
  return { cls: 'hot', txt: 'Fuera del viaje' };
}
function puebloResultadoHTML(p) {
  const rs = puebloContraRuta(p);
  if (!rs.length) return '<div class="card"><p class="muted">Cargando las rutas…</p></div>';
  const mejor = rs[0], v = puebloVeredicto(mejor);
  const futuro = rs.find((r) => !r.pasado);
  const link = `https://www.google.com/maps/search/?api=1&query=${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
  const fila = (r, i) => { const vv = puebloVeredicto(r); return `<tr class="${r.pasado ? 'past' : ''}${r.hoy ? ' now' : ''}"><td><a href="#/etapas/${r.e.dia}">Día ${r.e.dia}</a><br><small>${cap(r.e.dia_semana)} ${fmtFecha(r.e.fecha)}${r.pasado ? ' · pasado' : r.hoy ? ' · hoy' : ''}</small></td><td><b>${r.dist < 1 ? `${Math.round(r.dist * 1000)} m` : fmtKm(Math.round(r.dist * 10) / 10)}</b><br><small>${esc(r.e.origen)} → ${esc(r.e.destino)}</small></td><td>km ${Math.round(r.km)}<br><small>tras ${esc(r.cerca)}</small></td><td><span class="badge ${vv.cls}">${vv.txt}</span>${r.dist >= 2 ? `<br><small>≈ +${r.desvioKm} km · +${fmtRel(r.desvioMin)} i/v</small>` : ''}</td></tr>`; };
  let consejo;
  if (v.cls === 'hot') consejo = `<b>${esc(p.nombre)}</b> queda a ${Math.round(mejor.dist)} km de la ruta más cercana. No cabe en este viaje: apúntalo para otro.`;
  else if (mejor.pasado && futuro && puebloVeredicto(futuro).cls !== 'hot') consejo = `El día que más cerca pasaba ya ha pasado. Todavía cabe el <b>día ${futuro.e.dia}</b> (${cap(futuro.e.dia_semana)} ${fmtFecha(futuro.e.fecha)}): a ${Math.round(futuro.dist)} km de la ruta, unos +${futuro.desvioKm} km y +${fmtRel(futuro.desvioMin)} de ida y vuelta.`;
  else if (mejor.pasado) consejo = `Pasaste cerca el <b>día ${mejor.e.dia}</b> y ya no vuelve a caer a mano. Para otro viaje.`;
  else if (mejor.dist < 2) consejo = `<b>Ya pasas por ahí</b> el día ${mejor.e.dia}, en el km ${Math.round(mejor.km)} de la etapa. Solo es cuestión de parar.`;
  else consejo = `Encaja el <b>día ${mejor.e.dia}</b> (${cap(mejor.e.dia_semana)} ${fmtFecha(mejor.e.fecha)}): te sales de la ruta en el km ${Math.round(mejor.km)}, tras ${esc(mejor.cerca)}, y son unos <b>+${mejor.desvioKm} km y +${fmtRel(mejor.desvioMin)}</b> de ida y vuelta. Ese día llevas ${mejor.e.km_aprox} km y ${esc(mejor.e.tiempo_real_aprox)}: ${mejor.desvioMin + (horaMin(mejor.e.tiempo_real_aprox.replace('h', ':')) || 0) > 240 ? 'con el desvío pasas de las 4 h, tendrías que recortar otra cosa' : 'con el desvío sigues por debajo de las 4 h'}.`;
  return `<div class="card ${v.cls === 'hot' ? 'warn' : v.cls === 'warn' ? 'warn' : 'ok'}"><div class="card-title"><h3>${esc(p.nombre)}${p.prov ? ` <small class="muted">(${esc(p.prov)})</small>` : ''}</h3><span class="badge ${v.cls}">${v.txt}</span></div>
    <p>${consejo}</p>
    <p class="row"><a class="btn small" href="${link}" target="_blank" rel="noopener">Ver en Google Maps ↗</a>${!window.VIAJE_DATA ? `<button class="btn small" type="button" data-mapa="${mejor.e.dia}">🗺️ Ruta del día ${mejor.e.dia}</button>` : ''}</p></div>
    <div class="card"><h4>Por etapa, de más cerca a más lejos</h4><div class="tbl-wrap"><table class="horario"><thead><tr><th>Día</th><th>A la ruta</th><th>Dónde</th><th>Desvío</th></tr></thead><tbody>${rs.slice(0, 5).map(fila).join('')}</tbody></table></div>
    <p class="muted"><small>Distancia en línea recta al punto más cercano del track. El desvío por carretera es una estimación (×1,4, ida y vuelta, a ritmo de sierra): en montaña puede ser bastante más.</small></p></div>`;
}
function viewPueblos() {
  const st = D.pueblo; tracksLoadAll(); // precarga silenciosa: no repintar, que borraria lo escrito en el cuadro
  // Si la vista se repinta mientras escribes (meteo, tracks), que no se pierda lo tecleado.
  const escrito = document.getElementById('pueblo-q'); const q = escrito && document.activeElement === escrito ? escrito.value : st.q;
  const previos = lsGet(PUEBLOS_KEY, []);
  let cuerpo = '';
  if (st.status === 'loading') cuerpo = '<div class="card"><p class="muted">Buscando…</p></div>';
  else if (st.error) cuerpo = `<div class="card warn"><p>${esc(st.error)}</p></div>`;
  else if (st.sel) cuerpo = puebloResultadoHTML(st.sel);
  else if (st.hits.length > 1) cuerpo = `<div class="card"><h4>¿Cuál de estos?</h4><div class="guia-index">${st.hits.map((h, i) => `<a class="guia-link" href="#" data-pueblo-sel="${i}"><span class="badge">${esc(h.com.slice(0, 12))}</span><span>${esc(h.nombre)}</span><small>${esc(h.prov)}${h.pob ? ` · ${h.pob.toLocaleString('es-ES')} hab.` : ''}</small></a>`).join('')}</div></div>`;
  return `<div class="card accent"><h1>¿Me acerco a ese pueblo?</h1><p class="muted"><small>Para cuando te dicen «tienes que visitar tal sitio»: te dice a qué distancia queda de cada etapa y qué día podrías plantearte el desvío.</small></p>
    <form class="buscar row" id="pueblo-form"><input type="search" id="pueblo-q" placeholder="Nombre del pueblo" value="${esc(q)}" autocomplete="off"><button class="btn primary" type="submit">Mirar</button></form></div>
    ${cuerpo}
    ${previos.length ? `<h2>Consultados</h2><div class="card"><p class="row">${previos.map((p, i) => `<button class="btn small" type="button" data-pueblo-prev="${i}">${esc(p.nombre)}</button>`).join('')}<button class="btn small danger" type="button" data-pueblo-borrar>Borrar</button></p></div>` : ''}`;
}

function viewBuscar(arg) {
  const q = decodeURIComponent(arg || '').trim(); const nq = norm(q);
  let res = '';
  if (nq.length >= 2) {
    const hits = [];
    const add = (href, titulo, texto) => { if (norm(titulo + ' ' + texto).includes(nq)) hits.push({ href, titulo, texto }); };
    D.data.itinerario.forEach((e) => {
      const base = `#/etapas/${e.dia}`, pre = `Día ${e.dia} · `;
      add(base, pre + `${e.origen} → ${e.destino}`, [e.tipo, e.objetivo, e.equipaje, e.opcional].filter(Boolean).join(' '));
      (e.waypoints || []).forEach((w) => add(base, pre + w, 'waypoint'));
      (e.paradas || []).forEach((p) => add(base, pre + 'Parada', p));
      (e.notas || []).forEach((n) => add(base, pre + 'Nota', n));
      (e.horario_orientativo || []).forEach((h) => add(base, pre + `${h.hora} ${h.lugar}`, h.que));
      if (e.guia) { (e.guia.ver || []).forEach((v) => add(base + '#guia', pre + v.lugar, v.que)); if (e.guia.comer) add(base, pre + 'Comer', `${e.guia.comer.donde} ${(e.guia.comer.platos || []).join(' ')}`); if (e.guia.tarde) add(base, pre + 'La tarde', e.guia.tarde); if (e.guia.consejo) add(base, pre + 'Consejo', e.guia.consejo); }
      if (e.alojamiento) add(base, pre + e.alojamiento.nombre, `${e.alojamiento.direccion} ${e.alojamiento.telefono} ${e.alojamiento.estado || ''} ${e.alojamiento.plan_b_cena || ''}`);
      (e.opciones || []).forEach((o) => add(base, pre + o.titulo, (o.alternativas || []).map((a) => `${a.nombre} ${a.por_que}`).join(' ')));
      ((e.gpx && e.gpx.avisos) || []).forEach((a) => add(base, pre + `Despiste: ${a.lugar}`, a.que));
      if (e.lavanderia) add(base, pre + e.lavanderia.nombre, `lavandería ${e.lavanderia.direccion} ${e.lavanderia.plan}`);
    });
    const rep = D.data.reparto_equipaje || {}; Object.keys(rep).forEach((k) => { if (Array.isArray(rep[k])) rep[k].forEach((t) => add('#/equipaje', `Equipaje · ${human(k)}`, t)); });
    Object.keys(D.data.checklist_previa).forEach((k) => D.data.checklist_previa[k].forEach((t) => add('#/listas', `Checklist · ${human(k)}`, t)));
    D.data.compras_pendientes.forEach((c) => add('#/listas', 'Compra pendiente', `${c.que} ${c.donde}`));
    const mat = D.data.material_en_propiedad || {}; Object.keys(mat).filter((k) => mat[k] && mat[k].modelo).forEach((k) => add('#/equipaje', `Material · ${human(k)}`, `${mat[k].modelo} ${mat[k].nota || ''}`));
    if (D.data.seguro) { D.data.seguro.coberturas.forEach((c) => add('#/guia', `Seguro · ${c.nombre}`, c.limite)); D.data.seguro.exclusiones_relevantes.forEach((x) => add('#/guia', 'Seguro · no cubre', x)); }
    const mark = (s) => { const i = norm(s).indexOf(nq); if (i < 0) return esc(s); return `${esc(s.slice(0, i))}<mark>${esc(s.slice(i, i + q.length))}</mark>${esc(s.slice(i + q.length))}`; };
    res = hits.length ? `<p class="muted">${hits.length} resultado${hits.length === 1 ? '' : 's'}</p><div class="card"><div class="guia-index">${hits.slice(0, 80).map((h) => `<a class="guia-link" href="${h.href}"><span class="badge">→</span><span>${mark(h.titulo)}</span><small>${mark(h.texto.length > 160 ? h.texto.slice(0, 160) + '…' : h.texto)}</small></a>`).join('')}</div></div>` : '<div class="card"><p class="muted">Nada con ese texto.</p></div>';
  }
  return `<div class="card accent"><h1>Buscar en el plan</h1><form class="buscar row" id="buscar-form"><input type="search" id="buscar-q" placeholder="Pueblo, hotel, plato, cosa que llevar…" value="${esc(q)}" autofocus><button class="btn primary" type="submit">Buscar</button></form><p class="muted"><small>Busca en etapas, guía, horarios, alojamientos, listas y equipaje. Sin acentos también vale.</small></p><p class="row"><a class="btn small" href="#/pueblos">🏘️ ¿Un pueblo que no está en el plan? Mira si te pilla de camino</a></p></div>${res}`;
}

/* ---------- vistas ---------- */
function etapaCard(e, opts = {}) {
  const t = tipoInfo(e.tipo);
  return `<a class="card ${opts.hoy ? 'warn' : ''}" href="#/etapas/${e.dia}">
    <div class="etapa-head">
      ${opts.hoy ? '<span class="badge warn">HOY</span>' : ''}
      <span class="badge">Día ${e.dia}</span>
      <span class="muted">${cap(e.dia_semana)} ${fmtFecha(e.fecha)}</span>
      <span class="badge ${t.cls}">${t.icon} ${t.label}</span>
    </div>
    <div class="etapa-ruta">${esc(e.origen)} → ${esc(e.destino)}</div>
    <div class="stats"><b>${e.km_aprox} km</b><span><b>${esc(e.tiempo_real_aprox)}</b> reales</span><span>Dif. ${dots(e.dificultad)}</span><span>Fatiga ${dots(e.fatiga)}</span><span>${esc(e.perfil_kurviger)}</span>${e.gpx ? '<span title="Ruta GPX disponible">🗺️ GPX</span>' : ''}${e.gpx && e.gpx.avisos && e.gpx.avisos.length ? `<span title="Puntos de despiste">🔁 ${e.gpx.avisos.length}</span>` : ''}${e.mantenimiento ? '<span title="Mantenimiento al llegar">🔧 Cadena</span>' : ''}${(e.opciones || []).some((o) => /pendiente|decidir/i.test(o.estado)) ? '<span class="wx-inline" title="Hay una decisión pendiente">⚖️ Por decidir</span>' : ''}${etapaWx(e)}</div>
  </a>`;
}

function etapaWx(e) {
  const m = meteoDia(e); if (!m.verdict) return '';
  const v = VERDICT[m.verdict];
  return `<span class="wx-inline">${v.icon} ${v.txt}${m.tmin != null ? ` · ${Math.round(m.tmin)}°/${Math.round(m.tmax)}°` : ''}</span>`;
}

function viewResumen() {
  const p = D.data.proyecto, it = D.data.itinerario, today = todayISO();
  const hoy = it.find((d) => d.fecha === today);
  let estado;
  if (today < p.fechas.inicio) {
    const n = daysBetween(today, p.fechas.inicio);
    marcarHechos(); const keys = previaKeys();
    estado = `<div class="card warn"><div class="card-title"><h3>Faltan ${n} día${n === 1 ? '' : 's'} para la salida</h3>${progress(keys)}</div>
      <p>Salida el ${esc(it[0].dia_semana)} ${fmtFecha(p.fechas.inicio)}${it[0].salida ? ` a las ${esc(it[0].salida)}` : ''} hacia ${esc(it[0].destino)}.</p>${keys.length ? bar(keys) : ''}
      <p><a class="btn small" href="#/listas">Checklist previa</a> <a class="btn small" href="#/etapas/1">Ver día 1</a></p></div>`;
  } else if (hoy) {
    const manana = it.find((d) => d.dia === hoy.dia + 1);
    estado = `<p class="row"><a class="btn primary big" href="#/ahora">📍 Ahora: dónde estoy y qué toca</a></p><h2>Hoy</h2>${progresoViaje(hoy)}${etapaCard(hoy, { hoy: true })}${proximaParada(hoy)}<p class="row">${avisarBtn(hoy)}<a class="btn" href="#/etapas/${hoy.dia}">Ficha del día</a></p>${manana ? `<h4>Mañana</h4>${etapaCard(manana)}` : ''}`;
  } else if (today > p.fechas.fin) {
    estado = `<div class="card ok"><h3>Viaje terminado</h3>${p.vacaciones ? `<p>Hasta el ${fmtFecha(p.vacaciones.fin)} quedan ${p.vacaciones.margen_tras_el_viaje_dias} días de margen de vacaciones.</p>` : `<p>${it.length} etapas y ${p.distancia_total_aprox_km} km. <a href="#/etapas">Repasar las etapas</a></p>`}</div>`;
  }
  const r = p.reglas_globales, m = p.moto, c = D.data.contactos, rd = D.data.rutina_diaria;
  const contactoRow = (label, val) => `<dt>${label}</dt><dd>${contactoHTML(val)}</dd>`;
  const localForm = (k, label, campo = 'telefono') => {
    const c = D.data.contactos[k]; if (!c) return '';
    if (campo === 'telefono' && !c.local) return '';
    if (campo === 'poliza' && !c.poliza_local) return '';
    const sk = campo === 'poliza' ? `${k}:poliza` : k;
    const val = contactosLocales()[sk] || '';
    const id = `loc-${esc(k)}-${campo}`;
    return `<form class="tel-local" data-contacto="${esc(k)}" data-campo="${campo}">
      <label for="${id}">${esc(label)} · ${campo === 'poliza' ? 'nº de póliza' : 'teléfono'} en este móvil</label>
      <div class="row"><input id="${id}" type="${campo === 'poliza' ? 'text' : 'tel'}" inputmode="${campo === 'poliza' ? 'numeric' : 'tel'}" placeholder="${campo === 'poliza' ? 'Número de póliza' : '+34 600 00 00 00'}" value="${esc(val)}" autocomplete="off">
      <button class="btn small primary" type="submit">Guardar</button>${val ? '<button class="btn small danger" type="button" data-borrar>Borrar</button>' : ''}</div>
      <small>Se guarda solo en este dispositivo. No viaja al repositorio ni a ningún servidor.</small>
    </form>`;
  };
  return `${alternativasHTML()}${ferryHTML()}
    <div class="card accent">
      <h1>${esc(p.nombre)}</h1>
      ${p.objetivo ? `<p class="muted">${esc(p.objetivo)}</p>` : ''}
      <div class="statgrid">
        <div class="stat"><small>Fechas</small><b>${fmtFecha(p.fechas.inicio)} – ${fmtFecha(p.fechas.fin)}</b></div>
        <div class="stat"><small>Duración</small><b>${p.fechas.dias} días · ${p.fechas.noches} noches</b></div>
        <div class="stat"><small>Distancia aprox.</small><b>${p.distancia_total_aprox_km} km</b></div>
        ${m.modelo ? `<div class="stat"><small>Moto</small><b>${esc(m.modelo)}</b></div>` : ''}
      </div>
      <p class="row">${window.VIAJE_DATA ? '' : '<button class="btn primary" type="button" data-mapa="todos">🗺️ Mapa del viaje completo</button>'}<a class="btn" href="#/hoja">📄 Hoja de ruta</a><a class="btn" href="#/rutas">🏍️ Rutas recorridas</a></p>
    </div>
    ${instalarHTML()}
    ${estado || ''}
    <h2>Llamar</h2>
    ${quickCalls()}
    <h2>Contactos</h2>
    <div class="card"><dl>${contactoRow('Emergencias', c.emergencias)}${contactoRow('Seguro / asistencia', contacto('seguro_asistencia'))}${contactoRow('En casa', contacto('en_casa'))}${(Array.isArray(c.otros) ? c.otros : []).map((o) => contactoRow(esc(o.nombre || 'Contacto'), o)).join('')}</dl>
      ${localForm('en_casa', 'En casa')}
      ${localForm('seguro_asistencia', 'Seguro', 'poliza')}
      ${D.data.seguro ? `<details><summary>Qué cubre el seguro y qué hacer</summary>${seguroHTML(false)}</details>` : ''}
      <p><a class="btn small" href="#/noches">Teléfonos de alojamientos</a> <a class="btn small" href="#/guia">Seguro al detalle</a></p></div>
    <h2>Reglas del viaje</h2>
    <div class="card">
      <dl>
        ${r.conduccion_real_objetivo ? `<dt>Conducción real</dt><dd>Objetivo <b>${esc(r.conduccion_real_objetivo)}</b>, máximo <b>${esc(r.conduccion_real_maximo)}</b></dd>` : ''}
        ${r.superficie ? `<dt>Superficie</dt><dd>${esc(r.superficie)}</dd>` : ''}
        ${r.horario ? `<dt>Horario</dt><dd>${esc(r.horario)}</dd>` : ''}
        ${r.paradas ? `<dt>Paradas</dt><dd>${esc(r.paradas)}</dd>` : ''}
        <dt>Gasolina</dt><dd>${esc(m.regla_gasolina || '')}${m.autonomia_orientativa_km ? ` Autonomía orientativa: ${m.autonomia_orientativa_km} km.` : ''}</dd>
        ${m.presiones ? `<dt>Presiones</dt><dd>${presionesHTML(m, true)} · <a href="#/guia">detalle</a></dd>` : ''}
        ${m.precarga_trasera ? `<dt>Precarga</dt><dd>Trasera en posición <b>${esc(m.precarga_trasera.recomendada.split(' ')[0])}</b> de ${m.precarga_trasera.posiciones} con maletas</dd>` : ''}
        ${(r.recortables_sin_cambiar_alojamiento || []).length ? `<dt>Recortable</dt><dd>${esc(r.recortables_sin_cambiar_alojamiento.join(' · '))}</dd>` : ''}
      </dl>
    </div>
    ${Object.keys(rd).length ? `<h2>Rutina diaria</h2>
    <div class="card">
      ${Object.keys(rd).map((k) => `<details${k === 'mañana' || k === 'en_ruta' ? ' open' : ''}><summary>${human(k)}</summary>${list(rd[k])}</details>`).join('')}
    </div>` : ''}
    ${gastosResumenHTML()}
    ${p.piloto.nombre || p.piloto.filosofia.length ? `<h2>Filosofía</h2>
    <div class="card"><p class="muted">${esc(p.piloto.nombre)} · ${esc(p.piloto.nivel)}${p.piloto.peso_kg ? ` · ${p.piloto.edad} años, ${p.piloto.altura_m.toLocaleString('es-ES', { minimumFractionDigits: 2 })} m, ${p.piloto.peso_kg} kg` : ''}</p>${list(p.piloto.filosofia)}${p.piloto.nota_fisica ? `<div class="note info">${esc(p.piloto.nota_fisica)} <a href="#/guia">Ajustes de la moto</a></div>` : ''}</div>` : ''}
    ${viajesHTML()}
    <p class="version">${planVersion()} · <a href="#" id="reload-plan">Forzar actualización</a> · <a href="#" id="imprimir">Imprimir</a></p>`;
}
/* Descarta la copia guardada del codigo y lo vuelve a bajar todo. Las teselas del mapa se conservan.
   Es el martillo para cuando el movil se queda con una version vieja de la app. */
async function forzarActualizacion() {
  toast('Bajando la version nueva…', 8000);
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !/tiles/.test(k)).map((k) => caches.delete(k)));
    }
    if (navigator.serviceWorker) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch (err) { /* da igual: recargamos igualmente */ }
  location.reload();
}
/* Instalacion como app: Android/Chrome muestra el boton; iOS recibe la indicacion. */
function esStandalone() { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
function instalarHTML() {
  if (esStandalone() || window.VIAJE_DATA) return '';
  if (D.installEvt) return `<div class="card ok"><div class="card-title"><h3>📲 Instalar en el móvil</h3><button class="btn small primary" type="button" id="instalar">Instalar</button></div><p class="muted"><small>Se abre a pantalla completa y funciona sin cobertura.</small></p></div>`;
  if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !localStorage.getItem(IOS_HINT_KEY)) return `<div class="card"><div class="card-title"><h3>📲 Añadir a la pantalla de inicio</h3><button class="btn small" type="button" id="ios-hint-ok">Entendido</button></div><p class="muted"><small>En Safari: botón Compartir → «Añadir a pantalla de inicio». Así funciona sin cobertura.</small></p></div>`;
  return '';
}
function planVersion() { const m = D.data.meta; return `Plan v${m.version}${m.revision ? `.${m.revision}` : ''} · App ${APP_VERSION} · ${fmtFecha(m.actualizado)}${D.fromCache ? ' · copia sin conexión' : ''}`; }

/* Rutas del dia en Google Maps (campo google_maps: [{ tramo, url, opciones }]), para navegar con Google
   cuando no hay GPX de Kurviger. Las opciones de evitar no viajan en la URL: hay que marcarlas a mano. */
function googleMapsHTML(e) {
  const g = (e.google_maps || []).filter((x) => x && /^https:\/\/www\.google\.com\/maps\//.test(x.url));
  if (!g.length) return '';
  return `<h2>Rutas en Google Maps</h2><div class="card">${g.map((x) => `<p><a class="btn small${/plan b/i.test(x.tramo) ? '' : ' primary'}" href="${esc(x.url)}" target="_blank" rel="noopener">🧭 ${esc(x.tramo)}</a>${x.opciones ? `<br><small>${esc(x.opciones)}</small>` : ''}</p>`).join('')}
    <p><small>Google no guarda en el enlace las opciones de evitar autopistas o peajes: márcalas en Opciones de ruta al abrirlo.</small></p></div>`;
}
function alojamientoCard(dia) {
  const a = dia.alojamiento; if (!a) return '';
  const LABELS = { tipo: 'Tipo', precio_eur: 'Precio', precio_total_eur: 'Precio total', precio_referencia_eur_noche: 'Precio ref. / noche', moto_eur_dia: 'Moto / día', checkin: 'Check-in', recepcion: 'Recepción', servicios: 'Servicios', horario_google: 'Horario (Google)', parking: 'Parking', moto: 'Moto', desayuno: 'Desayuno', restaurante: 'Restaurante', noches: 'Noches', fechas: 'Fechas', altitud_m: 'Altitud', email: 'Email', reserva: 'Reserva' };
  const rows = Object.keys(LABELS).filter((k) => a[k] != null).map((k) => `<dt>${LABELS[k]}</dt><dd>${fmtVal(k, a[k])}</dd>`).join('') + pagoHTML(a);
  const keys = confirmarKeys(dia);
  const pend = a.pendiente_confirmar ? `<h4>Pendiente de confirmar ${progress(keys)}</h4>${a.pendiente_confirmar.map((t) => checkItem(`confirmar|${dia.dia}|${t}`, t)).join('')}` : '';
  const planB = a.plan_b_cena || a.plan_b;
  return `<h2>Alojamiento</h2>
    <div class="card ok">
      <div class="card-title"><h3>${esc(a.nombre)}</h3>${estadoBadge(a)}</div>
      <p class="muted"><small>${esc(a.estado)}</small></p>
      <p>${esc(a.direccion)}<br><a href="${mapsDir(a.direccion)}" target="_blank" rel="noopener">Cómo llegar</a> · <a href="${mapsSearch(a.nombre + ', ' + a.direccion)}" target="_blank" rel="noopener">Ver en el mapa</a></p>
      <p>📞 ${telLink(a.telefono)}${a.email ? ` · <a href="mailto:${esc(a.email)}">${esc(a.email)}</a>` : ''}</p>
      <dl>${rows}</dl>
      ${pend}
      ${planB ? `<div class="note">${a.plan_b_cena ? '<b>Plan B cena:</b> ' : '<b>Plan B:</b> '}${esc(planB)}</div>` : ''}
    </div>`;
}

function viewEtapas(arg) {
  const it = D.data.itinerario, today = todayISO();
  const hoy = it.find((d) => d.fecha === today);
  let n = parseInt(arg, 10);
  if (!it.some((d) => d.dia === n)) n = hoy ? hoy.dia : 0;
  const chips = `<div class="chips">
    <a class="chip${!n ? ' active' : ''}" href="#/etapas"><strong>Todas</strong><small>&nbsp;</small></a>
    ${it.map((d) => `<a class="chip${d.dia === n ? ' active' : ''}${d.fecha === today ? ' today' : ''}" href="#/etapas/${d.dia}"><strong>${d.dia}</strong><small>${fmtFecha(d.fecha)}</small></a>`).join('')}
  </div>`;
  if (!n) {
    const km = it.reduce((s, d) => s + d.km_aprox, 0);
    return `${chips}<h2>Las ${it.length} etapas</h2><p class="muted">${km} km sumando etapas · ${D.data.proyecto.distancia_total_aprox_km} km aprox. según plan</p>${it.map((d) => etapaCard(d, { hoy: d.fecha === today })).join('')}`;
  }
  const e = it.find((d) => d.dia === n), t = tipoInfo(e.tipo);
  const prev = it.find((d) => d.dia === n - 1), next = it.find((d) => d.dia === n + 1);
  const equipCfg = D.data.equipacion_moto.configuracion_por_tipo_de_dia;
  const cfgKey = Object.keys(equipCfg).find((k) => equipCfg[k].dias.includes(n));
  const cfg = cfgKey ? equipCfg[cfgKey] : null;
  const sinLat = D.data.reparto_equipaje.dias_sin_laterales;   // completar() garantiza { dias: [] }
  return `${chips}
    <div class="card accent">
      <div class="etapa-head">
        ${e.fecha === today ? '<span class="badge warn">HOY</span>' : ''}
        <span class="badge">Día ${e.dia} de ${it.length}</span>
        <span class="muted">${cap(e.dia_semana)} ${fmtFecha(e.fecha)}</span>
        <span class="badge ${t.cls}">${t.icon} ${t.label}</span>
      </div>
      <h1>${esc(e.origen)} → ${esc(e.destino)}</h1>
      <div class="statgrid">
        <div class="stat"><small>Distancia</small><b>${e.km_aprox} km</b></div>
        <div class="stat"><small>Conducción real</small><b>${esc(e.tiempo_real_aprox)}</b></div>
        <div class="stat"><small>Dificultad</small><b>${dots(e.dificultad)}</b></div>
        <div class="stat"><small>Fatiga</small><b>${dots(e.fatiga)}</b></div>
        <div class="stat"><small>Salida</small><b>${esc(e.salida)}</b></div>
        <div class="stat"><small>Llegada prevista</small><b>${esc(e.llegada_prevista)}</b></div>
        <div class="stat"><small>Perfil Kurviger</small><b>${esc(e.perfil_kurviger)}</b></div>
      </div>
      <p class="row muted"><small>${solHTML(e)}</small>${avisarBtn(e)}${e.gpx ? localizarBtn(e) : ''}</p>
      ${D.pos || D.posError ? posHTML(e) : ''}
      ${proximaParada(e)}
      ${e.objetivo ? `<div class="note info"><b>Objetivo:</b> ${esc(e.objetivo)}</div>` : ''}
      ${cortesAviso(e)}
      ${mantenimientoAviso(e)}
      ${gasolinaAviso(e)}
      ${e.equipaje ? `<div class="note"><b>Equipaje:</b> ${esc(e.equipaje)}</div>` : ''}
      ${e.opcional ? `<div class="note mount"><b>Opcional:</b> ${esc(e.opcional)}</div>` : ''}
    </div>

    ${meteoStrip(e)}
    ${avisosNavHTML(e)}
    ${rutaHTML(e)}
    ${googleMapsHTML(e)}
    ${radaresHTML(e)}
    ${gasolinerasHTML(e)}
    <h2>Waypoints (${e.waypoints.length})</h2>
    <div class="card"><ol class="wp">${e.waypoints.map((w) => `<li><a href="${mapsSearch(w)}" target="_blank" rel="noopener">${esc(w)}</a><span class="go">mapa ↗</span></li>`).join('')}</ol>
      <p><small>Enlaces de consulta en Google Maps. La ruta real se crea en Kurviger con estos puntos como shaping points sobre la carretera.</small></p></div>

    ${e.horario_orientativo ? (() => { const esHoy = e.fecha === today, now = ahoraMin(); let nextIdx = -1; if (esHoy) nextIdx = e.horario_orientativo.findIndex((h) => { const m = horaMin(h.hora); return m != null && m >= now; }); return `<h2>Horario orientativo</h2><div class="card"><div class="tbl-wrap"><table class="horario"><thead><tr><th>Hora</th><th>Lugar</th><th>Qué</th></tr></thead><tbody>${e.horario_orientativo.map((h, i) => `<tr class="${esHoy ? (i === nextIdx ? 'now' : (nextIdx < 0 || i < nextIdx) ? 'past' : '') : ''}"><td><b>${esc(h.hora)}</b></td><td>${esc(h.lugar)}</td><td>${esc(h.que)}</td></tr>`).join('')}</tbody></table></div>${esHoy ? '<p><small>Las filas en gris ya han pasado; la resaltada es la siguiente según la hora.</small></p>' : ''}</div>`; })() : ''}
    ${e.paradas ? `<h2>Paradas</h2><div class="card">${list(e.paradas)}</div>` : ''}
    ${guiaHTML(e)}
    ${opcionesHTML(e)}
    ${e.notas ? `<h2>Notas</h2><div class="card">${list(e.notas)}</div>` : ''}

    ${cfg ? `<h2>Equipación del día</h2><div class="card"><p class="muted">Configuración «${human(cfgKey)}»</p><dl><dt>Pantalón</dt><dd>${esc(cfg.pantalon)}</dd><dt>Chaqueta</dt><dd>${esc(cfg.chaqueta)}</dd>${cfg.nota ? `<dt>Nota</dt><dd>${esc(cfg.nota)}</dd>` : ''}</dl>
      ${sinLat.dias.includes(n) ? `<div class="note"><b>Sin maletas laterales.</b> Pasar al SH58X: ${esc((sinLat.pasar_al_sh58x || []).join(', '))}.</div>` : ''}</div>` : ''}

    ${alojamientoCard(e)}
    ${diarioHTML(e)}
    ${e.lavanderia ? `<h2>Lavandería</h2><div class="card"><div class="card-title"><h3>${esc(e.lavanderia.nombre)}</h3><span class="badge">${esc(e.lavanderia.horario)}</span></div>
      <p>${esc(e.lavanderia.direccion)} · <a href="${mapsSearch(e.lavanderia.nombre + ', ' + e.lavanderia.direccion)}" target="_blank" rel="noopener">mapa ↗</a></p><p>${esc(e.lavanderia.precio)}</p><div class="note info">${esc(e.lavanderia.plan)}</div></div>` : ''}

    <div class="nav-prev-next">
      ${prev ? `<a class="btn" href="#/etapas/${prev.dia}">← Día ${prev.dia}</a>` : '<span></span>'}
      ${next ? `<a class="btn" href="#/etapas/${next.dia}">Día ${next.dia} →</a>` : '<span></span>'}
    </div>`;
}

function viewNoches() {
  const it = D.data.itinerario, today = todayISO();
  const total = it.reduce((s, d) => { const a = d.alojamiento; if (!a) return s; const pg = pagoInfo(a); return s + (pg ? pg.total_eur : (a.precio_eur || a.precio_total_eur || (a.precio_referencia_eur_noche || 0) * (a.noches || 1))); }, 0);
  const pend = nochesPendientes();
  const pendTotal = pend.reduce((s, e) => s + e.alojamiento.pago.pendiente_eur, 0);
  const pendAprox = pend.some((e) => e.alojamiento.pago.aproximado);
  const pendKeys = pend.map(pagoKey);
  return `<h2>Las ${D.data.alojamientos_resumen.length} noches</h2>
    <p class="muted">${(() => { const ns = D.data.alojamientos_resumen, sin = ns.filter((n) => /sin reservar|por elegir|por reservar/i.test(n.estado || '')).length; return sin ? `${ns.length - sin} de ${ns.length} reservadas.` : 'Todas reservadas.'; })()}${total > 0 ? ` Total aprox. ${fmtEur(total)}.` : ''} Toca el teléfono para llamar.</p>
    ${pend.length ? `<div class="card warn"><div class="card-title"><h3>Por pagar en los alojamientos: ${fmtEur(pendTotal, pendAprox)}</h3>${progress(pendKeys)}</div>
      ${pend.map((e) => { const pg = e.alojamiento.pago; return checkItem(pagoKey(e), `${fmtEur(pg.pendiente_eur, pg.aproximado)} · ${e.alojamiento.nombre}`, `Día ${e.dia} · ${fmtFecha(e.fecha)}${pg.pagado_eur ? ` · ya pagados ${fmtEur(pg.pagado_eur, pg.aproximado)}` : ''}${pg.aproximado ? ' · importe por confirmar' : ''}`); }).join('')}
      <p><small>Marca cada uno al pagarlo. Las marcas se guardan en este dispositivo.</small></p></div>` : ''}
    ${D.data.alojamientos_resumen.map((n) => {
      const dia = it.find((d) => d.fecha === n.fecha);
      const a = dia && dia.alojamiento;
      return `<div class="card${n.fecha === today ? ' warn' : ''}">
        <div class="card-title"><h3>Noche ${n.noche} · ${esc(n.lugar)}</h3><span class="muted">${fmtFecha(n.fecha)}</span></div>
        <p><b>${esc(n.alojamiento)}</b></p>
        <div class="row spread"><span>📞 ${telLink(n.telefono)}</span>${a ? estadoBadge(a) : `<span class="badge ${/sin reservar|por elegir|por reservar/i.test(n.estado || '') ? 'warn' : 'ok'}">${esc(n.estado)}</span>`}</div>
        <p class="muted"><small>${esc(n.estado)}</small></p>
        ${dia ? `<p><a class="btn small" href="#/etapas/${dia.dia}">Día ${dia.dia}${a ? ' · ficha completa' : ''}</a>${a ? ` <a class="btn small" href="${mapsDir(a.direccion)}" target="_blank" rel="noopener">Cómo llegar</a>` : ''}</p>` : ''}
      </div>`;
    }).join('')}`;
}

function viewListas() {
  const d = D.data;
  const grupos = { jueves_10: 'Jueves 10', viernes_11: 'Viernes 11 (lo que quede, sábado)', sabado_12_o_domingo_13: 'Domingo 13 por la mañana · salida de prueba', domingo_13_tarde: 'Domingo 13 por la tarde' };
  marcarHechos();
  const previa = Object.keys(d.checklist_previa).filter((g) => (d.checklist_previa[g] || []).length).map((g) => {
    const items = previaItems(g); const keys = items.map((t) => `previa|${g}|${t.que}`);
    return `<div class="card"><div class="card-title"><h3>${grupos[g] || human(g)}</h3>${progress(keys)}</div>${items.map((t) => checkItem(`previa|${g}|${t.que}`, t.que, t.hecho ? 'Hecho' : '')).join('')}</div>`;
  }).join('');
  const compraKeys = d.compras_pendientes.map((c) => `compra|${c.que}`);
  // Pedido Amazon: cada articulo puede ser un texto o { que, recibido, fecha }. Los recibidos cuentan como hechos.
  const amazon = d.pedidos.map((x) => typeof x === 'string' ? { que: x } : x);
  const amazonKeys = amazon.map((x) => `amazon|${x.que}`);
  amazon.forEach((x) => { if (x.recibido) D.checks[`amazon|${x.que}`] = true; });
  const amazonRec = amazon.filter((x) => x.recibido).length;
  const falta = (d.ropa_comprada && d.ropa_comprada.falta) || [];
  const faltaKeys = falta.map((t) => `falta|${t}`);
  // Confirmar cosas de una noche que ya has pasado no sirve de nada: solo las de hoy en adelante.
  const hoyISO = todayISO();
  const confDias = d.itinerario.filter((e) => e.alojamiento && e.alojamiento.pendiente_confirmar && e.fecha >= hoyISO);
  const confKeys = confDias.flatMap(confirmarKeys);
  const contactosPend = ['seguro_asistencia', 'en_casa'].filter((k) => contactoPendiente(contacto(k)));
  const contactoKeys = contactosPend.map((k) => `contacto|${k}`);
  const pagoKeys = nochesPendientes().map(pagoKey);
  const rep = d.reparto_equipaje, mal = maletas();
  const cargaKeys = mal.flatMap(([k]) => rep[k].map((t) => `carga|${k}|${t}`));
  const carga = mal.map(([k, etiqueta]) => { const keys = rep[k].map((t) => `carga|${k}|${t}`); return `<details class="card"${keys.every((x) => D.checks[x]) ? '' : ' open'}><summary>${etiqueta.replace(' E09CL', '')} ${progress(keys)}</summary>${rep[k].map((t) => checkItem(`carga|${k}|${t}`, t)).join('')}</details>`; }).join('');
  /* Durante el viaje, lo de antes de salir estorba: se va al fondo y plegado. */
  const enViaje = daysBetween(todayISO(), d.proyecto.fechas.inicio) <= 0 && daysBetween(todayISO(), d.proyecto.fechas.fin) >= 0;
  const previoHTML = `${previa ? `<h2>Checklist previa</h2>${previa}` : ''}
${compraKeys.length ? `<h2>Compras pendientes ${progress(compraKeys)}</h2>
<div class="card">${d.compras_pendientes.map((c) => checkItem(`compra|${c.que}`, c.que, c.hecho ? 'Hecho' : [c.donde, c.cuando].filter((x) => x && x !== '-').join(' · '))).join('')}</div>` : ''}
${amazon.length ? `<h2>${d.pedido_amazon_llega_2026_09_10 ? 'Pedido Amazon' : 'Pedidos'} ${progress(amazonKeys)}</h2>
<div class="card">${amazonRec < amazon.length ? `<p class="muted"><small>Recibidos ${amazonRec} de ${amazon.length}. Faltan: ${esc(amazon.filter((x) => !x.recibido).map((x) => x.que).join(', '))}.</small></p>` : '<p class="muted"><small>Todo recibido.</small></p>'}${amazon.map((x) => checkItem(`amazon|${x.que}`, x.que, x.recibido ? `Recibido${x.fecha ? ` el ${fmtFecha(x.fecha)}` : ''}` : 'Pendiente de llegar')).join('')}</div>` : ''}
${falta.length ? `<h2>Ropa: falta ${progress(faltaKeys)}</h2>
<div class="card">${falta.map((t) => checkItem(`falta|${t}`, t)).join('')}</div>` : ''}`;
  const vivoHTML = `${pagoKeys.length ? `<h2>Pagos en los alojamientos ${progress(pagoKeys)}</h2>
<div class="card">${nochesPendientes().map((e) => { const pg = e.alojamiento.pago; return checkItem(pagoKey(e), `${fmtEur(pg.pendiente_eur, pg.aproximado)} · ${e.alojamiento.nombre}`, `Día ${e.dia} · ${fmtFecha(e.fecha)} · ${pg.donde}${pg.aproximado ? ' · importe por confirmar' : ''}`); }).join('')}</div>` : ''}
${confDias.length ? `<h2>Confirmar con alojamientos ${progress(confKeys)}</h2>` : ''}
${confDias.map((e) => `<div class="card"><div class="card-title"><h3><a href="#/etapas/${e.dia}">Día ${e.dia} · ${esc(e.alojamiento.nombre)}</a></h3>${progress(confirmarKeys(e))}</div><p>📞 ${telLink(e.alojamiento.telefono)}</p>${e.alojamiento.pendiente_confirmar.map((t) => checkItem(`confirmar|${e.dia}|${t}`, t)).join('')}</div>`).join('')}
${contactosPend.length ? `<h2>Contactos pendientes ${progress(contactoKeys)}</h2>
<div class="card">${contactosPend.map((k) => { const c = contacto(k); const txt = typeof c === 'string' ? c : (c.nota || ''); return checkItem(`contacto|${k}`, k === 'en_casa' ? 'Contacto en casa' : 'Seguro / asistencia', txt.replace(/^PENDIENTE:\s*/i, '')); }).join('')}</div>` : ''}
${cargaKeys.length ? `<h2>Carga de maletas ${progress(cargaKeys)}</h2>
<p class="muted"><small>${esc(rep.regla || '')} ${enViaje ? 'Repásala cada mañana antes de cerrar las maletas.' : 'Marca cada cosa al meterla la víspera.'}</small></p>
${carga}` : ''}`;
  const all = enViaje ? [...pagoKeys, ...confKeys, ...contactoKeys, ...cargaKeys]
    : [...previaKeys(), ...compraKeys, ...amazonKeys, ...faltaKeys, ...confKeys, ...contactoKeys, ...pagoKeys, ...cargaKeys];
  const vacias = !all.length && !previoHTML.trim() && !vivoHTML.trim();
  return `<div class="card accent"><div class="card-title"><h1>Listas</h1>${all.length ? progress(all) : ''}</div>${all.length ? bar(all) : ''}<p><small>Las marcas se guardan en este dispositivo.${enViaje ? ' Ya estás en ruta: arriba solo queda lo vivo.' : ''}</small></p></div>
    ${vacias ? `<div class="card"><p class="muted">Este viaje aún no tiene listas. Se crean en <code>viaje.json</code>: <code>checklist_previa</code> (grupos de tareas), <code>compras_pendientes</code>, <code>pedidos</code> y <code>reparto_equipaje</code> (una lista por maleta, que da la carga de maletas).</p></div>` : ''}
    ${enViaje ? vivoHTML : previoHTML}
    ${enViaje ? (previoHTML.trim() ? `<details class="card"><summary>Antes de salir · ya pasado</summary>${previoHTML}</details>` : '') : vivoHTML}
<h2>Copia de seguridad</h2>
<div class="card"><p class="muted"><small>Marcas, teléfono de casa, nº de póliza, matrícula, diario y gastos viven solo en este móvil. Cópialos al portapapeles para pegarlos en otro dispositivo o guardarlos en una nota.</small></p>
  <p class="row"><button class="btn small" type="button" id="backup-copiar">📋 Copiar copia de seguridad</button><button class="btn small" type="button" id="backup-restaurar">📥 Restaurar desde el portapapeles</button></p></div>
<p style="margin-top:20px"><button class="btn small danger" type="button" id="reset-checks">Borrar todas las marcas</button></p>`;
}

/* Maletas del reparto: las del primer viaje con su etiqueta, y cualquier otra lista de reparto_equipaje
   con su nombre. Devuelve [[clave, etiqueta], ...] solo de las que existen. */
const MALETAS_ETIQUETA = { bolsa_deposito_e09cl: '🧳 Bolsa de depósito E09CL', sh38x_izquierda_ropa: '⬅️ SH38X izquierda · ropa', sh38x_derecha_taller_y_aseo: '➡️ SH38X derecha · taller y aseo', sh58x_capas_y_lluvia: '⬆️ SH58X · capas y lluvia' };
function maletas() {
  const rep = D.data.reparto_equipaje || {};
  return Object.keys(rep).filter((k) => Array.isArray(rep[k]) && rep[k].length).map((k) => [k, MALETAS_ETIQUETA[k] || `🧳 ${human(k)}`]);
}

/* Inventario de equipo en propiedad. */
function inventarioHTML(inv) {
  if (!inv) return '';
  const item = (o, extra) => `<li><b>${esc(o.marca)} ${esc(o.modelo)}</b>${extra ? ` <small>${extra}</small>` : ''}</li>`;
  const flags = (o) => [
    o.uso, o.tipo, o.talla ? `talla ${o.talla}` : '', o.membrana,
    o.impermeable === true ? 'impermeable' : (o.impermeable === false ? 'no impermeable' : ''),
    o.forro_termico_desmontable ? 'forro térmico' : '', o.forro_impermeable_desmontable ? 'forro impermeable' : '',
    o.espaldera === true ? 'con espaldera' : (o.espaldera === false ? 'SIN espaldera' : '')
  ].filter(Boolean).join(' · ');
  const m = inv.moto, e = inv.equipaje, c = inv.casco;
  return `<h2>Equipo en propiedad</h2>
    <div class="card"><dl>
      <dt>Moto</dt><dd><b>${esc(m.marca)} ${esc(m.modelo)}</b> · carnet ${esc(m.carnet)}<br><small>${(m.accesorios || []).map((a) => `${esc(a.marca)} ${esc(a.modelo)} (${esc(a.tipo.toLowerCase())})`).join('<br>')}</small></dd>
      <dt>Maletas</dt><dd>${esc(e.marca)} ${esc(e.baul)} + 2× ${esc(e.maletas_laterales)}<br><small>Bolsa de depósito ${esc(e.bolsa_deposito.modelo)}, ${esc(e.bolsa_deposito.anclaje)}${e.bolsa_deposito.cierre_con_llave ? ', con cierre de llave' : ''}</small></dd>
      <dt>Casco</dt><dd><b>${esc(c.marca)} ${esc(c.modelo)}</b> · ${esc(c.tipo)} · talla ${esc(c.talla)}${c.intercomunicador ? `<br><small>Intercomunicador ${esc(c.intercomunicador.marca)} ${esc(c.intercomunicador.modelo)}${c.intercomunicador.integrado ? ' integrado' : ''}</small>` : ''}</dd>
      <dt>Botas</dt><dd><b>${esc(inv.botas.marca)} ${esc(inv.botas.modelo)}</b><br><small>${flags(inv.botas)}</small></dd>
      ${inv.ropa_tecnica ? `<dt>Primera capa</dt><dd><b>${esc(inv.ropa_tecnica.marca)} ${esc(inv.ropa_tecnica.modelo)}</b>: ${esc((inv.ropa_tecnica.piezas || []).join(', ').toLowerCase())}<br><small>${esc(inv.ropa_tecnica.uso)}</small></dd>` : ''}
      ${inv.camara ? `<dt>Cámara</dt><dd><b>${esc(inv.camara.marca)} ${esc(inv.camara.modelo)}</b> · ${esc(inv.camara.tipo)}${inv.camara.soporte ? `<br><small>Soporte ${esc(inv.camara.soporte.marca)}: ${esc(inv.camara.soporte.tipo.toLowerCase())}, ${esc(inv.camara.soporte.anclajes.toLowerCase())}</small>` : ''}</dd>` : ''}
    </dl>
    ${inv.camara && inv.camara.aviso ? `<div class="note"><b>Cámara:</b> ${esc(inv.camara.aviso)}</div>` : ''}
    <h4>Chaquetas</h4><ul>${inv.chaquetas.map((x) => item(x, flags(x))).join('')}</ul>
    <h4>Pantalones</h4><ul>${inv.pantalones.map((x) => item(x, flags(x))).join('')}</ul>
    <h4>Guantes</h4><ul>${inv.guantes.map((x) => item(x, flags(x))).join('')}</ul>
    ${inv.protecciones && inv.protecciones.espaldera ? `<h4>Espaldera</h4><p>${esc(inv.protecciones.espaldera.marca)} ${esc(inv.protecciones.espaldera.modelo)} · montada en ${esc(inv.protecciones.espaldera.montada_en)}</p>` : ''}
    <p><small>${esc(inv.nota)}</small></p></div>`;
}

function viewEquipaje() {
  const d = D.data, eq = d.equipacion_moto, rep = d.reparto_equipaje, ropa = d.ropa_comprada, lav = d.ropa_y_lavanderia, mat = d.material_en_propiedad;
  const avisoVivo = eq.aviso_espaldera && !/^resuelto/i.test(eq.aviso_espaldera) ? eq.aviso_espaldera : null;
  const cfg = eq.configuracion_por_tipo_de_dia, mal = maletas(), sinLat = rep.dias_sin_laterales;
  const bloques = [
    eq.decision || Object.keys(cfg).length ? `<h2>Equipación de moto</h2>
    ${avisoVivo ? `<div class="card warn"><div class="card-title"><h3>⚠️ Espaldera</h3><span class="badge warn">Antes de salir</span></div><p>${esc(avisoVivo)}</p></div>` : ''}
    ${eq.decision ? `<div class="card"><p><b>${esc(eq.decision)}</b></p>${eq.puesto_siempre ? `<h4>Puesto siempre</h4>${list(eq.puesto_siempre)}` : ''}${eq.lluvia ? `<h4>Si llueve</h4><p>${esc(eq.lluvia)}</p>` : ''}${eq.tapones ? `<h4>Tapones</h4><p>${esc(eq.tapones)}</p>` : ''}${eq.sixs ? `<h4>Primera capa SIXS</h4><p>${esc(eq.sixs)}</p>` : ''}</div>` : ''}
    <div class="grid">${Object.keys(cfg).map((k) => { const c = cfg[k]; const t = tipoInfo(k); return `<div class="card"><div class="card-title"><h3>${t.icon} ${human(k)}</h3><span class="badge ${t.cls}">Días ${(c.dias || []).join(', ')}</span></div><dl><dt>Pantalón</dt><dd>${esc(c.pantalon)}</dd><dt>Chaqueta</dt><dd>${esc(c.chaqueta)}</dd>${c.nota ? `<dt>Nota</dt><dd>${esc(c.nota)}</dd>` : ''}</dl></div>`; }).join('')}</div>` : '',
    mal.length ? `<h2>Reparto del equipaje</h2>
    ${rep.regla ? `<p class="muted">${esc(rep.regla)}</p>` : ''}
    ${mal.map(([k, etiqueta]) => `<div class="card"><h3>${etiqueta}</h3>${list(rep[k])}</div>`).join('')}
    ${sinLat.dias.length ? `<div class="card warn"><h3>Días sin maletas laterales: ${sinLat.dias.map((n) => `<a href="#/etapas/${n}">día ${n}</a>`).join(' y ')}</h3><p>Pasar al SH58X:</p>${list(sinLat.pasar_al_sh58x || [])}</div>` : ''}
    ${rep.llaves ? `<div class="card"><h3>🔑 Llaves</h3><p>${esc(rep.llaves)}</p></div>` : ''}` : '',
    mat ? `<h2>Material en propiedad</h2>
    <div class="card"><dl>${Object.keys(mat).filter((k) => mat[k] && mat[k].modelo).map((k) => `<dt>${human(k)}</dt><dd><b>${esc(mat[k].modelo)}</b><br><small>${esc(mat[k].nota || '')}</small>${k === 'compresor' && d.proyecto.moto.presiones ? `<br><small>Presiones ${esc(d.proyecto.moto.modelo || '')}: ${presionesHTML(d.proyecto.moto, true)}</small>` : ''}</dd>`).join('')}${(mat.otros || []).length ? `<dt>Otros</dt><dd>${esc(mat.otros.join(', '))}</dd>` : ''}</dl></div>` : '',
    lav ? `<h2>Ropa y lavandería</h2>
    <div class="card">${lav.filosofia ? `<p>${esc(lav.filosofia)}</p>` : ''}
      ${(lav.lavados || []).length ? `<div class="tbl-wrap"><table><thead><tr><th>Noche</th><th>Lugar</th><th>Cómo</th></tr></thead><tbody>${lav.lavados.map((l) => `<tr><td><b>${l.noche}</b></td><td>${esc(l.lugar)}</td><td>${esc(l.como)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${lav.cuidado_merino ? `<div class="note info"><b>Merino:</b> ${esc(lav.cuidado_merino)}</div>` : ''}</div>` : '',
    inventarioHTML(d.inventario),
    ropa && (ropa.articulos || []).length ? `<details class="card"><summary>Compra de ropa${ropa.total_eur ? ` (${ropa.total_eur.toFixed(2)} €)` : ''}</summary>
      <div class="tbl-wrap"><table><thead><tr><th>Artículo</th><th>Talla</th><th>Ud.</th></tr></thead><tbody>${ropa.articulos.map((a) => `<tr><td>${esc(a.articulo)}${a.nota ? `<br><small>${esc(a.nota)}</small>` : ''}</td><td>${esc(a.talla)}</td><td>${a.cantidad}${a.pares_total ? ` <small>(${a.pares_total} pares)</small>` : ''}</td></tr>`).join('')}</tbody></table></div>
      ${ropa.boxers ? `<h4>Boxers</h4><p>${esc(ropa.boxers)}</p>` : ''}${(ropa.falta || []).length ? `<h4>Falta</h4>${list(ropa.falta)}` : ''}</details>` : '',
  ].filter((x) => x && x.trim());
  if (!bloques.length) return `<h2>Equipaje</h2><div class="card"><p class="muted">Este viaje aún no tiene equipaje apuntado. Se añade en <code>viaje.json</code>: <code>equipacion_moto</code> (con <code>configuracion_por_tipo_de_dia</code>), <code>reparto_equipaje</code> (una lista por maleta), <code>material_en_propiedad</code>, <code>ropa_y_lavanderia</code> e <code>inventario</code>. Mira el viaje de 2026 como modelo.</p></div>`;
  return bloques.join('\n');
}

/* Filas <dt>/<dd> de una lista de [etiqueta, valor], saltando las vacias. */
function dlPares(pares) { return pares.filter(([, v]) => v != null && v !== '').map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join(''); }
function viewGuia() {
  const d = D.data, nav = d.proyecto.navegacion, k = nav.kurviger, m = d.proyecto.moto, meta = d.meta;
  const KV = { extra_curvy: 'Extra Curvy', fast: 'Fast', fast_and_curvy: 'Fast & Curvy', curvy: 'Curvy', shaping_points: 'Shaping points', control: 'Control' };
  const conGuia = d.itinerario.filter((e) => e.guia);
  return `${viajesHTML()}${conGuia.length ? `<h2>Guía turística por etapa</h2>
    <div class="card"><p class="muted">Qué ver, dónde parar, qué comer y qué hacer por la tarde. Está en la ficha de cada día.</p>
      <div class="guia-index">${conGuia.map((e) => `<a class="guia-link" href="#/etapas/${e.dia}"><span class="badge">Día ${e.dia}</span><span>${esc((d.alojamientos_resumen.find((n) => n.fecha === e.fecha) || {}).lugar || e.destino.replace(/\s*\(.*\)\s*$/, ''))}</span><small>${esc((e.guia.ver || []).filter((v) => !v.opcional).slice(0, 3).map((v) => v.lugar).join(' · '))}</small></a>`).join('')}</div></div>` : ''}
    ${idiomaHTML(d.idioma)}
    <h2>Rutas en Kurviger</h2>
    ${rutasKurvigerHTML()}
    <p class="row"><a class="btn" href="#/pueblos">🏘️ ¿Me acerco a ese pueblo?</a> <a class="btn" href="#/radares">📷 Radares</a> <a class="btn" href="#/gasolina">⛽ Gasolina</a> <a class="btn" href="#/rutas">🏍️ Rutas recorridas</a></p>
    ${nav.pantalla || nav.app ? `<h2>Navegación</h2>
    <div class="card"><dl>${dlPares([['Pantalla', nav.pantalla], ['Móvil', nav.movil], ['App', nav.app], ['Ubicación', nav.ubicacion_compartida], ['Si falla', nav.fallback], ['Sygic', nav.sygic]])}</dl></div>` : ''}
    ${Object.keys(KV).some((key) => k[key]) ? `<div class="card"><h3>Kurviger</h3><dl>${Object.keys(KV).map((key) => `<dt>${KV[key]}</dt><dd>${esc(k[key])}</dd>`).join('')}${k.mapas_offline ? `<dt>Mapas offline</dt><dd>${esc(k.mapas_offline.join(', '))} (${k.mapas_offline.length} provincias)</dd>` : ''}${k.rutas_a_crear ? `<dt>Rutas a crear</dt><dd>${k.rutas_a_crear}</dd>` : ''}</dl>${k.en_ruta ? `<h4>Siguiendo la ruta</h4>${list(k.en_ruta)}<p><small>Los puntos de despiste de cada día están en su ficha.</small></p>` : ''}</div>` : ''}

    ${d.seguro ? `<h2>Seguro</h2><div class="card">${seguroHTML(true)}</div>` : ''}
    <h2>La moto</h2>
    <div class="card"><dl>${dlPares([['Modelo', m.modelo], ['Rueda delantera', m.rueda_delantera], ['Neumáticos', m.neumaticos]])}${m.toma_usb_c != null ? `<dt>Toma USB-C</dt><dd>${m.toma_usb_c ? 'Sí' : 'No'}</dd>` : ''}${m.autonomia_orientativa_km ? `<dt>Autonomía</dt><dd>${m.autonomia_orientativa_km} km orientativos</dd>` : ''}${dlPares([['Gasolina', m.regla_gasolina]])}${m.presiones ? `<dt>Presiones</dt><dd>${presionesHTML(m)}</dd>` : ''}${m.cadena ? `<dt>Cadena</dt><dd><b>${esc(m.cadena.dias_previstos)}</b><br><small>${esc(m.cadena.cuando)} ${esc(m.cadena.regla_extra)}<br>Producto: ${esc(m.cadena.producto)}<br>Tensión: ${esc(m.cadena.tension)}</small></dd>` : ''}${m.precarga_trasera ? `<dt>Precarga trasera</dt><dd><b>Posición ${esc(m.precarga_trasera.recomendada)}</b> (de serie: ${esc(m.precarga_trasera.de_serie)}; ${m.precarga_trasera.posiciones} posiciones)<br><small>${esc(m.precarga_trasera.como)} ${esc(m.precarga_trasera.por_que)}</small></dd>` : ''}${m.carga ? `<dt>Carga</dt><dd>Estimación del viaje: <b>${m.carga.estimacion_viaje.total_kg} kg</b> (piloto ${m.carga.estimacion_viaje.piloto_kg} + equipación ${m.carga.estimacion_viaje.equipacion_puesta_kg} + maletas ${m.carga.estimacion_viaje.maletas_vacias_kg} + contenido ${m.carga.estimacion_viaje.contenido_kg}) frente a unos ${m.carga.carga_maxima_kg_aprox} kg de carga máxima.<br><small>${esc(m.carga.regla)} ${esc(m.carga.carga_maxima_nota)}</small></dd>` : ''}${m.equipaje.length ? `<dt>Equipaje</dt><dd>${esc(m.equipaje.join(', '))}</dd>` : ''}</dl></div>

    ${d.proyecto.vacaciones ? `<h2>Vacaciones</h2>
    <div class="card"><p>Del ${fmtFecha(d.proyecto.vacaciones.inicio)} al ${fmtFecha(d.proyecto.vacaciones.fin)}. Margen tras el viaje: ${d.proyecto.vacaciones.margen_tras_el_viaje_dias} días.</p></div>` : ''}

    ${d.principios_para_claude.length ? `<h2>Principios del plan</h2>
    <div class="card">${list(d.principios_para_claude)}</div>` : ''}

    <h2>Versión del plan</h2>
    <div class="card"><p><b>JSON v${meta.version}${meta.revision ? `.${meta.revision}` : ''}</b> · actualizado ${meta.actualizado}${meta.sustituye_a ? `<br><small>${esc(meta.sustituye_a)}</small>` : ''}</p>${meta.uso ? `<p><small>${esc(meta.uso)}</small></p>` : ''}${meta.cambios.length ? `<details><summary>Cambios en v${meta.version}</summary>${list(meta.cambios)}</details>` : ''}<p><small>Viaje <code>${esc(V.id || '')}</code>: <code>${esc(V.base || '')}viaje.json</code></small></p></div>`;
}

/* Seccion opcional "idioma" del plan: que se habla, consejos y tabla de frases con pronunciacion. */
function idiomaHTML(i) {
  if (!i) return '';
  const frases = Array.isArray(i.frases) ? i.frases : [];
  return `<h2>Idioma y frases</h2>
    <div class="card">${i.resumen ? `<p>${esc(i.resumen)}</p>` : ''}${Array.isArray(i.donde) && i.donde.length ? `<dl>${i.donde.map((x) => `<dt>${esc(x.zona)}</dt><dd>${esc(x.que)}</dd>`).join('')}</dl>` : ''}${Array.isArray(i.consejos) && i.consejos.length ? list(i.consejos) : ''}</div>
    ${frases.length ? `<div class="card"><h3>Frases útiles</h3><div class="tbl-wrap"><table class="vias"><thead><tr><th>Para</th><th>Frase</th><th>Se dice</th></tr></thead><tbody>${frases.map((f) => `<tr><td>${esc(f.para)}</td><td><b>${esc(f.frase)}</b></td><td><small>${esc(f.pron || '')}</small></td></tr>`).join('')}</tbody></table></div>${i.nota ? `<p><small>${esc(i.nota)}</small></p>` : ''}</div>` : ''}`;
}
/* Resumen de la poliza (sin datos personales). full=true: version completa para la Guia. */
function seguroHTML(full) {
  const s = D.data.seguro; if (!s) return '';
  const seg = contacto('seguro_asistencia');
  const tel = seg && typeof seg === 'object' ? [seg.telefono, ...(seg.telefonos_alternativos || [])].filter(Boolean) : [];
  const pasos = (arr) => `<ol>${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>`;
  const cob = `<div class="tbl-wrap"><table class="seguro"><tbody>${s.coberturas.map((c) => `<tr><td>${esc(c.nombre)}</td><td>${esc(c.limite)}</td></tr>`).join('')}</tbody></table></div>`;
  const acc = s.accesorios_declarados && s.accesorios_declarados.length ? `<h4>Accesorios declarados</h4><ul>${s.accesorios_declarados.map((a) => `<li>${esc(a.nombre)}${a.valor_eur ? ` <small>(${fmtEur(a.valor_eur)})</small>` : ''}</li>`).join('')}</ul>` : '';
  const basico = `<p><b>${esc(s.compania)}</b> · ${esc(s.producto)}<br><small>Vigente del ${fmtFecha(s.vigencia.desde)} ${s.vigencia.desde.slice(0, 4)} al ${fmtFecha(s.vigencia.hasta)} ${s.vigencia.hasta.slice(0, 4)}.</small></p>
    <p>📞 Asistencia 24 h: ${tel.map(telLink).join(' · ')}</p>
    ${s.no_incluye ? `<div class="note"><b>Ojo:</b> ${esc(s.no_incluye)}</div>` : ''}
    <h4>Si hay avería o accidente</h4>${pasos(s.en_caso_de.averia_o_accidente)}
    <h4>Si roban la moto</h4>${pasos(s.en_caso_de.robo)}`;
  if (!full) return `${basico}<p><small>${esc(s.documento)}</small></p>`;
  return `${basico}
    <h4>Coberturas y límites</h4>${cob}
    ${acc}
    <h4>Lo que no cubre (lo que importa en este viaje)</h4>${list(s.exclusiones_relevantes)}
    ${s.aviso ? `<div class="note"><b>Por comprobar:</b> ${esc(s.aviso)}</div>` : ''}
    <p><small>${esc(s.documento)}</small></p>`;
}

/* Tabla con las 11 rutas tal y como se llaman en Kurviger (nombre del GPX), km y tiempo. */
function rutasKurvigerHTML() {
  const it = D.data.itinerario; const con = it.filter((e) => e.gpx && e.gpx.track);
  if (!con.length) return '';
  con.forEach(trackLoad);
  const col = D.data.proyecto.navegacion.kurviger.coleccion;
  const info = (e) => { const k = e.gpx.kurviger; const t = D.tracks[e.dia] && D.tracks[e.dia].data; return k ? { nombre: k.nombre, km: k.km, min: k.duracion_min, url: k.cloud_url, cortes: k.cortes_reportados } : t ? { nombre: t.nombre, km: t.km, min: t.duracion_min } : null; };
  const rows = con.map((e) => { const i = info(e); return `<tr><td><a href="#/etapas/${e.dia}">Día ${e.dia}</a></td><td>${i ? (i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.nombre.replace(/^Día \d+ · /, ''))}</a>` : esc(i.nombre)) : '<span class="muted">cargando…</span>'}${i && i.cortes ? ` <span class="badge warn" title="Cortes de carretera reportados">🚧 ${i.cortes}</span>` : ''}</td><td>${i ? fmtKm(i.km) : `${e.km_aprox} km`}</td><td>${i ? fmtMin(i.min) : '–'}</td><td><a href="${esc(rutaViaje(e.gpx.archivo))}" download title="Descargar GPX">⬇️</a></td></tr>`; }).join('');
  const tot = con.reduce((s, e) => { const i = info(e); return s + (i ? i.km : e.km_aprox); }, 0);
  const min = con.reduce((s, e) => { const i = info(e); return s + (i && i.min ? i.min : 0); }, 0);
  return `<div class="card">${col ? `<p><b>Colección «${esc(col.nombre)}»</b> en Kurviger Cloud · ${col.rutas} rutas · ${fmtKm(Math.round(col.km_total))} · ${fmtMin(col.duracion_min)} · +${fmtM(col.desnivel_subida_m)}<br><a class="btn small primary" href="${esc(col.url)}" target="_blank" rel="noopener">🧭 Abrir la colección en Kurviger</a></p><p class="muted"><small>Toca el nombre de una ruta para abrirla en Kurviger (app o web). Comprueba que en el móvil tienes estas ${con.length} rutas descargadas.</small></p>` : `<p class="muted"><small>Nombre exacto de cada ruta en Kurviger, según el GPX guardado. Comprueba que en el móvil tienes estas ${con.length} rutas.</small></p>`}
    <div class="tbl-wrap"><table class="rutas"><thead><tr><th>Día</th><th>Ruta en Kurviger</th><th>km</th><th>Kurviger</th><th></th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td></td><td><b>Total</b></td><td><b>${fmtKm(Math.round(tot))}</b></td><td><b>${fmtMin(min)}</b></td><td></td></tr></tfoot></table></div>
    <p class="row">${window.VIAJE_DATA ? '' : '<button class="btn primary" type="button" data-mapa="todos">🗺️ Mapa del viaje completo</button>'}<a class="btn" href="#/hoja">📄 Hoja de ruta</a></p></div>`;
}

/* Hoja de ruta: todo el viaje en una pagina compacta, pensada para imprimir o por si falla el movil. */
function viewHoja() {
  const d = D.data, it = d.itinerario, p = d.proyecto, c = d.contactos;
  const seg = contacto('seguro_asistencia'), casa = contacto('en_casa');
  const telTxt = (x) => typeof x === 'string' ? x : (x && x.telefono) || '—';
  const rows = it.map((e) => {
    const a = e.alojamiento; const n = d.alojamientos_resumen.find((x) => x.fecha === e.fecha);
    const t = D.tracks[e.dia] && D.tracks[e.dia].data;
    return `<tr><td><b>${e.dia}</b><br><small>${cap(e.dia_semana).slice(0, 3)} ${fmtFecha(e.fecha)}</small></td>
      <td><b>${esc(e.origen)} → ${esc(e.destino)}</b><br><small>${esc(e.waypoints.join(' · '))}</small>${e.gpx && e.gpx.kurviger ? `<br><small class="muted">Kurviger: ${esc(e.gpx.kurviger.nombre)}</small>` : t ? `<br><small class="muted">Kurviger: ${esc(t.nombre)}</small>` : ''}</td>
      <td class="num">${e.km_aprox} km<br><small>${esc(e.tiempo_real_aprox)}</small>${e.salida ? `<br><small>${esc(e.salida.split(' ')[0])} → ${esc(e.llegada_prevista.split(' ')[0])}</small>` : ''}</td>
      <td>${a ? `<b>${esc(a.nombre)}</b><br><small>${esc(a.direccion)}</small><br>${telLink(a.telefono)}${pagoInfo(a) && pagoInfo(a).pendiente ? `<br><small>Por pagar: ${fmtEur(a.pago.pendiente_eur, a.pago.aproximado)}</small>` : ''}` : n ? `<b>${esc(n.alojamiento)}</b><br><small>${esc(n.lugar)}</small><br>${telLink(n.telefono)}` : '<small>Casa</small>'}</td></tr>`;
  }).join('');
  it.forEach(trackLoad);
  return `<div class="card accent hoja"><div class="card-title"><h1>Hoja de ruta · ${esc(p.nombre)}</h1><button class="btn small" type="button" id="imprimir">🖨️ Imprimir</button></div>
      <p class="muted">${fmtFecha(p.fechas.inicio)} – ${fmtFecha(p.fechas.fin)} ${p.fechas.inicio.slice(0, 4)} · ${it.length} etapas · ${p.distancia_total_aprox_km} km ${p.moto.modelo ? ` · ${esc(p.moto.modelo)}` : ''}${p.piloto.nombre ? ` · ${esc(p.piloto.nombre)}` : ''}</p>
      <p><b>Emergencias ${telLink(c.emergencias)}</b> · Seguro ${typeof seg === 'object' ? esc(seg.compania) + ' ' : ''}${telLink(telTxt(seg))}${typeof seg === 'object' && seg.telefonos_alternativos ? ` / ${seg.telefonos_alternativos.map(telLink).join(' / ')}` : ''} · En casa ${typeof casa === 'object' && casa.telefono ? telLink(casa.telefono) : '<small>(número en el móvil)</small>'}</p>
    </div>
    <div class="card hoja"><div class="tbl-wrap"><table class="hoja-tabla"><thead><tr><th>Día</th><th>Etapa y puntos de paso</th><th>km</th><th>Noche</th></tr></thead><tbody>${rows}</tbody></table></div></div>
    <div class="card hoja"><h3>Reglas</h3><ul>${p.reglas_globales.conduccion_real_objetivo ? `<li>Conducción real: objetivo ${esc(p.reglas_globales.conduccion_real_objetivo)}, máximo ${esc(p.reglas_globales.conduccion_real_maximo)}.</li>` : ''}${p.reglas_globales.horario ? `<li>${esc(p.reglas_globales.horario)}</li>` : ''}${p.moto.regla_gasolina ? `<li>${esc(p.moto.regla_gasolina)}</li>` : ''}${p.moto.presiones ? `<li>Presiones: ${presionesHTML(p.moto, true)}.</li>` : ''}<li>${esc(d.meteo.regla)}</li>${d.seguro ? `<li>Seguro ${esc(d.seguro.compania)}, ${esc(d.seguro.producto.split(' (')[0])}: en avería o accidente llamar a asistencia ANTES de pedir grúa o taller.${contactosLocales()['seguro_asistencia:poliza'] ? ` Póliza nº ${esc(contactosLocales()['seguro_asistencia:poliza'])}.` : ''}</li>` : ''}</ul></div>
    <p class="version no-print"><a href="#/resumen">← Resumen</a></p>`;
}

/* ---------- router y arranque ---------- */
/* ---------- #/radares: todos los radares del viaje y los que tengo alrededor ---------- */
function viewRadares() {
  radaresLoad();
  const m = D.radares;
  if (!m) return '<div class="card"><p class="muted">Cargando los radares…</p></div>';
  if ((!m.radares || !m.radares.length) && m.aviso) return `<div class="card warn"><h3>Sin datos de radares</h3><p>${esc(m.aviso)}</p></div>`;
  if (!m.radares || !m.radares.length) return '<div class="card warn"><h3>Sin datos de radares</h3><p>No se pudo cargar <code>radares.json</code> del viaje. Con conexión, abre la app otra vez.</p></div>';
  const it = D.data.itinerario, today = todayISO();
  const tot = m.totales || {};
  const cerca = D.pos ? radaresCerca(D.pos, 25, 6) : [];
  const tramos = radaresTramos();
  const dias = it.map((e) => {
    const rs = radaresDia(e.dia);
    if (!rs.en_ruta.length && !rs.cerca.length) return '';
    return `<div class="card${e.fecha === today ? ' accent' : ''}">
      <div class="card-title"><h3><a href="#/etapas/${e.dia}">Día ${e.dia} · ${esc(e.origen)} → ${esc(e.destino)}</a></h3><span class="badge${rs.en_ruta.length ? ' warn' : ''}">${rs.en_ruta.length} en ruta</span></div>
      ${rs.en_ruta.length ? radaresTabla(rs.en_ruta, false) : '<p class="muted">Ninguno sobre la ruta.</p>'}
      ${rs.cerca.length ? `<details><summary>Cerca de la ruta (${rs.cerca.length})</summary>${radaresTabla(rs.cerca, true)}</details>` : ''}
    </div>`;
  }).join('');
  const sinRadar = it.filter((e) => { const rs = radaresDia(e.dia); return !rs.en_ruta.length && !rs.cerca.length; }).map((e) => e.dia);
  return `<div class="card accent">
      <div class="card-title"><h1>Radares</h1><span class="badge">${tot.en_ruta || 0} en ruta</span></div>
      <p>La app lleva los <b>${tot.puntos || m.radares.length} puntos de radar</b> ${esc(radarOrg())} ${esc(m.ambito || 'de toda España')} (${tot.fijos} fijos${tot.tramo ? ` y ${tot.tramo} de tramo` : ''}), no solo los de la ruta: así avisa también si te desvías.</p>
      <p class="row">${localizarBtn(null)}</p>
      ${radarFuente()}
    </div>
    ${D.pos ? `<h2>Alrededor de donde estás</h2>
      <div class="card">${cerca.length
        ? `<ul class="radar-cerca">${cerca.map((x) => `<li><b>${fmtKm(Math.round(x.dist_km * 10) / 10)} al ${esc(x.rumbo)}</b> · ${radarIcono(x)} ${esc(radarTipo(x))} · ${esc(radarSitio(x))} <a href="${mapsSearch(`${x.lat},${x.lon}`)}" target="_blank" rel="noopener">mapa ↗</a></li>`).join('')}</ul>`
        : `<p class="muted">Ningún radar ${esc(radarOrg())} en 25 km a la redonda.</p>`}</div>` : ''}
    ${tot.tramo === 0 ? '' : `<h2>Radares de tramo</h2>
    <div class="card">
      <p>${tramos.length ? `Ninguno de los ${tramos.length} radares de tramo de la DGT pisa la ruta. El más cercano queda a <b>${tramos[0].dist_km} km</b> del día ${tramos[0].dia}. Los de la zona del viaje salen en el mapa como línea roja discontinua que sigue la carretera entre sus dos cabinas.` : 'Sin datos de tramos.'}</p>
      ${tramos.length ? `<div class="tbl-wrap"><table class="vias"><thead><tr><th>De la ruta</th><th>Tramo</th><th>Largo</th><th></th></tr></thead><tbody>${tramos.slice(0, 10).map((t) => `<tr>
        <td>${fmtKm(t.dist_km)}<br><small>día ${t.dia}, km ${t.km}</small></td>
        <td>📏 ${esc(radarSitio(t.ini))}${t.fin.pk != null && t.fin.pk !== t.ini.pk ? ` → pk ${t.fin.pk.toLocaleString('es-ES', { minimumFractionDigits: 1 })}` : ''}<br><small>pk ${esc(t.ini.sentido || '?')}</small></td>
        <td>${fmtKm(t.largo_km)}</td>
        <td><a href="${mapsSearch(`${t.ini.lat},${t.ini.lon}`)}" target="_blank" rel="noopener">mapa ↗</a></td></tr>`).join('')}</tbody></table></div><p><small>Los 10 más cercanos al viaje de los ${tramos.length} que hay en España.</small></p>` : ''}
    </div>`}
    <h2>Por etapa</h2>
    ${dias || '<div class="card"><p class="muted">Ningún radar cerca de las etapas.</p></div>'}
    ${sinRadar.length ? `<div class="card ok"><p>Sin ningún radar ${esc(radarOrg())} ni cerca: días ${sinRadar.join(', ')}.</p></div>` : ''}`;
}

/* ---------- Historial de rutas (#/rutas) ----------
   rutas/historial.json, comun a todos los viajes: lo ya recorrido, para no repetir carreteras.
   Cada ruta tipo "viaje" pinta los tracks de viajes/<viaje>/; una de un dia, su `track` (json como
   los de los viajes) o, si solo hay GPX de puntos de paso, una linea discontinua entre ellos. */
const HIST_COLORS = ['#e6194b', '#4363d8', '#3cb44b', '#f58231', '#911eb4', '#469990', '#f032e6', '#9a6324', '#000075', '#808000'];
function historialLoad() {
  if (D.hist) return;
  D.hist = { status: 'loading', data: null };
  fetch('rutas/historial.json', { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then((data) => { D.hist = { status: 'ok', data }; rerender('rutas'); })
    .catch((err) => { D.hist = { status: 'error', error: err.message }; rerender('rutas'); });
}
function histTexto(r) { return norm([r.titulo, r.inicio, (r.zonas || []).join(' '), (r.carreteras || []).join(' '), (r.etapas || []).join(' '), r.nota, r.valoracion].join(' ')); }
function histFecha(r) { return r.fin && r.fin !== r.inicio ? `${fmtFecha(r.inicio)} – ${fmtFecha(r.fin)}` : fmtFecha(r.inicio); }
function histEstrellas(v) { if (v == null || v === '') return ''; const n = Number(v); return Number.isFinite(n) ? `<span class="hist-nota" title="${n} de 5">${'★'.repeat(Math.round(n))}${'☆'.repeat(Math.max(0, 5 - Math.round(n)))}</span>` : `<span class="hist-nota">${esc(v)}</span>`; }
function histBuscar(q) {
  const box = document.getElementById('hist-res'); if (!box || !D.hist || !D.hist.data) return;
  const t = norm(q).trim();
  document.querySelectorAll('[data-hist-ruta]').forEach((c) => c.classList.remove('hist-match'));
  if (t.length < 2) { box.innerHTML = ''; return; }
  const rutas = D.hist.data.rutas || [];
  const hits = rutas.map((r, i) => ({ r, i })).filter(({ r }) => histTexto(r).includes(t));
  hits.forEach(({ i }) => { const c = document.querySelector(`[data-hist-ruta="${i}"]`); if (c) c.classList.add('hist-match'); });
  if (!hits.length) { box.innerHTML = `<p class="hist-si-no ok">✅ <b>Nuevo:</b> «${esc(q.trim())}» no sale en ninguna ruta hecha.</p>`; return; }
  box.innerHTML = `<p class="hist-si-no warn">🔁 <b>Ya recorrido</b> en ${hits.length === 1 ? 'una ruta' : `${hits.length} rutas`}:</p><ul>${hits.map(({ r }) => {
    const et = (r.etapas || []).map((e, k) => ({ e, k })).filter(({ e }) => norm(e).includes(t));
    return `<li><b>${esc(r.titulo)}</b> · ${histFecha(r)}${et.length ? `<br><small>${et.map(({ e, k }) => `Día ${k + 1}: ${esc(e)}`).join('<br>')}</small>` : ''}</li>`;
  }).join('')}</ul>`;
}
function viewRutas() {
  historialLoad();
  const h = D.hist;
  if (h.status === 'loading') return '<div class="card"><p class="muted">Cargando el historial de rutas…</p></div>';
  if (h.status === 'error') return `<div class="card warn"><h3>Sin historial</h3><p>No se pudo cargar <code>rutas/historial.json</code> (${esc(h.error)}). Con conexión, abre la app otra vez.</p></div>`;
  const d = h.data, rutas = (d.rutas || []).slice().sort((a, b) => String(b.inicio).localeCompare(String(a.inicio)));
  const km = rutas.reduce((s, r) => s + (Number(r.km) || 0), 0);
  const dias = rutas.reduce((s, r) => s + (Number(r.dias) || 1), 0);
  const carreteras = [...new Set(rutas.flatMap((r) => r.carreteras || []))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  const zonas = [...new Set(rutas.flatMap((r) => r.zonas || []))];
  const idx = (r) => (d.rutas || []).indexOf(r);
  return `<div class="card accent">
      <div class="card-title"><h1>Rutas recorridas</h1><span class="badge">${rutas.length} ${rutas.length === 1 ? 'ruta' : 'rutas'}</span></div>
      <div class="statgrid">
        <div class="stat"><small>Kilómetros</small><b>${fmtKm(km)}</b></div>
        <div class="stat"><small>Días de moto</small><b>${dias}</b></div>
        <div class="stat"><small>Zonas</small><b>${zonas.length}</b></div>
        <div class="stat"><small>Carreteras con número</small><b>${carreteras.length}</b></div>
      </div>
      ${window.VIAJE_DATA ? '' : '<p class="row"><button class="btn primary" type="button" data-mapa-hist>🗺️ Mapa de lo recorrido</button></p>'}
    </div>
    <div class="card">
      <h3>¿Ya he pasado por…?</h3>
      <input type="search" id="hist-q" class="hist-q" placeholder="Carretera, pueblo o sierra: A-349, Tahal, Cazorla…" autocomplete="off">
      <div id="hist-res" aria-live="polite"></div>
    </div>
    ${(d.zonas_gastadas_almeria || []).length ? `<div class="card warn"><h3>Ya gastado cerca de Almería</h3><ul>${d.zonas_gastadas_almeria.map((z) => `<li>${esc(z.zona)}</li>`).join('')}</ul><p><small>Si una ruta nueva pasa por aquí, que diga por qué.</small></p></div>` : ''}
    <h2>Hechas</h2>
    ${rutas.map((r) => { const i = idx(r), color = HIST_COLORS[i % HIST_COLORS.length]; return `<div class="card hist-ruta" data-hist-ruta="${i}" style="--c:${color}">
      <div class="card-title"><h3>${esc(r.titulo)}</h3><span class="badge">${r.tipo === 'viaje' ? `${r.dias || '?'} días` : 'Un día'}</span></div>
      <p class="muted">${histFecha(r)}${r.km ? ` · ${fmtKm(r.km)}` : ''} ${histEstrellas(r.valoracion)}</p>
      ${(r.carreteras || []).length ? `<p class="hist-carreteras">${r.carreteras.map((c) => `<span class="hist-ctra">${esc(c)}</span>`).join('')}</p>` : ''}
      ${(r.zonas || []).length ? `<p class="hist-zonas">${r.zonas.map((z) => `<span class="badge">${esc(z)}</span>`).join(' ')}</p>` : ''}
      ${(r.etapas || []).length ? `<details><summary>${r.etapas.length > 1 ? `Etapas (${r.etapas.length})` : 'Recorrido'}</summary><ol class="hist-etapas">${r.etapas.map((e) => `<li>${esc(e)}</li>`).join('')}</ol></details>` : ''}
      ${r.nota ? `<p><small>${esc(r.nota)}</small></p>` : ''}
      <p class="row">
        ${window.VIAJE_DATA ? '' : `<button class="btn small" type="button" data-mapa-hist="${i}">🗺️ En el mapa</button>`}
        ${r.viaje ? `<a class="btn small" href="?viaje=${encodeURIComponent(r.viaje)}#/resumen">Abrir el viaje</a>` : ''}
        ${r.gpx ? `<a class="btn small" href="${esc(r.gpx)}" download>⬇️ GPX</a>` : ''}
      </p>
    </div>`; }).join('') || '<div class="card"><p class="muted">Todavía no hay rutas hechas.</p></div>'}
    ${(d.planificadas || []).length ? `<h2>Planificadas, sin hacer</h2><div class="card"><ul>${d.planificadas.map((p) => `<li>${p.viaje ? `<a href="?viaje=${encodeURIComponent(p.viaje)}#/resumen">${esc(p.titulo)}</a>` : esc(p.titulo)} · <span class="muted">${esc(p.fechas || '')}</span></li>`).join('')}</ul><p><small>No cuentan como recorridas hasta que estén hechas.</small></p></div>` : ''}
    ${carreteras.length ? `<h2>Carreteras</h2><div class="card"><p class="hist-carreteras">${carreteras.map((c) => `<span class="hist-ctra">${esc(c)}</span>`).join('')}</p><p><small>Solo las que tienen número apuntado; los pueblos de cada etapa están en su ficha.</small></p></div>` : ''}
    ${(d.criterios || []).length ? `<details class="card"><summary><b>Criterios para diseñar rutas</b></summary><ul>${d.criterios.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></details>` : ''}`;
}
/* Puntos de un GPX (wpt, rtept o trkpt), para las rutas de un dia que solo traen puntos de paso. */
async function gpxPuntos(url) {
  const txt = await (await fetch(url)).text();
  const doc = new DOMParser().parseFromString(txt, 'application/xml');
  for (const tag of ['trkpt', 'rtept', 'wpt']) {
    const pts = [...doc.getElementsByTagName(tag)].map((p) => [+p.getAttribute('lat'), +p.getAttribute('lon')]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
    if (pts.length >= 2) return { pts, aprox: tag !== 'trkpt' };
  }
  return null;
}
async function openMapHist(sel) {
  mapaAbrirCaja('Lo recorrido · cargando…');
  try { await loadLeaflet(); } catch (err) { closeMap(); alert(err.message); return; }
  const rutas = (D.hist && D.hist.data && D.hist.data.rutas) || [];
  const cargadas = await Promise.all(rutas.map(async (r) => {
    try {
      if (r.viaje) {
        const base = `viajes/${r.viaje}/`;
        const plan = await (await fetch(`${base}viaje.json`)).json();
        const ts = await Promise.all(plan.itinerario.filter((e) => e.gpx && e.gpx.track).map((e) => fetch(base + e.gpx.track).then((x) => x.json()).then((t) => ({ e, pts: t.track })).catch(() => null)));
        return ts.filter(Boolean);
      }
      if (r.track) { const t = await (await fetch(r.track)).json(); return [{ pts: t.track }]; }
      if (r.gpx) { const g = await gpxPuntos(r.gpx); return g ? [{ pts: g.pts, aprox: g.aprox }] : []; }
    } catch (err) { /* sin esa ruta */ }
    return [];
  }));
  if (document.getElementById('mapa').hidden) return;
  mapaBase();
  const capas = {}, bounds = [];
  rutas.forEach((r, i) => {
    const color = HIST_COLORS[i % HIST_COLORS.length];
    const partes = cargadas[i]; if (!partes.length) return;
    const g = L.featureGroup(partes.map((p) => L.polyline(p.pts, { color, weight: 5, opacity: .9, dashArray: p.aprox ? '8 8' : null })
      .bindTooltip(`${esc(r.titulo)}${p.e ? ` · día ${p.e.dia}: ${esc(p.e.origen)} → ${esc(p.e.destino)}` : ''} · ${histFecha(r)}`, { sticky: true }))).addTo(LMAP);
    const b = g.getBounds(); bounds.push(b);
    const mid = partes[0].pts[Math.floor(partes[0].pts.length / 2)];
    const num = L.marker(mid, { zIndexOffset: 1000, icon: L.divIcon({ className: 'via-icon via-dia', html: `<span style="background:${color}">${i + 1}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(LMAP).bindTooltip(esc(r.titulo));
    num.on('click', () => mapaResaltar(String(i)));
    capas[i] = { color, line: g, marcas: [num], bounds: b };
  });
  posMarker();
  D.mapaCapas = capas; D.mapaSel = null;
  D.mapaBounds = bounds.length ? bounds.reduce((a, b) => L.latLngBounds(a.getSouthWest(), a.getNorthEast()).extend(b)) : null;
  const tot = rutas.reduce((s, r) => s + (Number(r.km) || 0), 0);
  document.getElementById('mapa-titulo').textContent = `Lo recorrido · ${rutas.length} ${rutas.length === 1 ? 'ruta' : 'rutas'} · ${fmtKm(tot)}`;
  const ley = document.getElementById('mapa-leyenda'); if (ley) ley.textContent = bounds.length ? 'Línea continua: track real · discontinua: solo puntos de paso. Toca una ruta abajo para verla sola.' : 'Ninguna ruta tiene track todavía.';
  const dias = document.getElementById('mapa-dias');
  if (dias) {
    dias.hidden = false;
    dias.innerHTML = `<button type="button" class="mapa-dia todos activo" data-mapa-dia="">Todas</button>` + rutas.map((r, i) => capas[i] ? `<button type="button" class="mapa-dia" data-mapa-dia="${i}" style="--c:${capas[i].color}"><b>${i + 1}</b>${esc(r.titulo)}</button>` : '').join('');
  }
  if (D.mapaBounds) LMAP.fitBounds(D.mapaBounds, { padding: [24, 24] }); else LMAP.setView([36.84, -2.46], 9);
  setTimeout(() => { if (!LMAP) return; LMAP.invalidateSize(); if (sel != null && capas[sel]) mapaResaltar(String(sel)); }, 60);
}

const VIEWS = { resumen: viewResumen, etapas: viewEtapas, noches: viewNoches, tiempo: viewTiempo, listas: viewListas, equipaje: viewEquipaje, guia: viewGuia, hoja: viewHoja, sos: viewSos, buscar: viewBuscar, ahora: viewAhora, pueblos: viewPueblos, radares: viewRadares, gasolina: viewGasolina, rutas: viewRutas };

function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [view, arg] = h.split('/');
  return { view: VIEWS[view] ? view : 'resumen', arg };
}
/* #/diario/N/<texto codificado>: apunta una linea en el diario del dia N y abre su ficha.
   No pisa lo que ya hubiera escrito: lo añade debajo. */
function diarioDesdeEnlace() {
  const m = location.hash.match(/^#\/diario\/(\d+)\/(.+)$/);
  if (!m) return false;
  let txt = '';
  try { txt = decodeURIComponent(m[2]).trim(); } catch (err) { txt = m[2]; }
  const dia = m[1];
  if (txt) {
    const all = lsGet(DIARIO_KEY, {});
    const antes = (all[dia] || '').trim();
    if (antes.indexOf(txt) < 0) all[dia] = antes ? `${antes}\n${txt}` : txt;
    lsSet(DIARIO_KEY, all);
  }
  location.replace(`#/etapas/${dia}`);
  setTimeout(() => toast(`Apuntado en el diario del día ${dia}`), 100);
  return true;
}

function render() {
  if (!D.data) return;
  const { view, arg } = route();
  document.getElementById('view').innerHTML = VIEWS[view](arg);
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
  const titles = { resumen: 'Resumen', etapas: arg ? `Día ${arg}` : 'Etapas', noches: 'Noches', tiempo: 'Tiempo', listas: 'Listas', equipaje: 'Equipaje', guia: 'Guía', hoja: 'Hoja de ruta', sos: 'Emergencia', buscar: 'Buscar', ahora: 'Ahora', pueblos: 'Pueblos', radares: 'Radares', gasolina: 'Gasolina', rutas: 'Rutas recorridas' };
  document.body.classList.toggle('vista-sos', view === 'sos');
  document.title = `${titles[view]} · ${nombreCorto()}`;
  window.scrollTo(0, 0);
  const q = document.getElementById('buscar-q'); if (q && !arg) { try { q.focus(); } catch (e) { /* nada */ } }
  if (view === 'ahora') seguirPos(true); else seguirPos(false);
  const chip = document.querySelector('.chip.active');
  if (chip && chip.scrollIntoView) { try { chip.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) { /* navegadores antiguos */ } }
}

document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (!(el instanceof HTMLInputElement) || !el.dataset.key) return;
  if (el.checked) D.checks[el.dataset.key] = true; else delete D.checks[el.dataset.key];
  saveChecks();
  el.closest('.check').classList.toggle('done', el.checked);
  // Refresca contadores sin perder el scroll.
  const y = window.scrollY; render(); window.scrollTo(0, y);
});

document.addEventListener('submit', (ev) => {
  const g = ev.target.closest('.gasto-form');
  if (g) {
    ev.preventDefault();
    const dia = g.dataset.gasto; const all = lsGet(GASTOS_KEY, {}); const imp = parseFloat(String(g.importe.value).replace(',', '.'));
    if (!(imp > 0)) return;
    (all[dia] = all[dia] || []).push({ tipo: g.tipo.value, importe: Math.round(imp * 100) / 100, concepto: g.concepto.value.trim(), t: Date.now() });
    lsSet(GASTOS_KEY, all); const y = window.scrollY; render(); window.scrollTo(0, y); return;
  }
  const pf = ev.target.closest('#pueblo-form');
  if (pf) { ev.preventDefault(); const q = document.getElementById('pueblo-q').value.trim(); if (q.length >= 2) puebloBuscar(q); return; }
  const b = ev.target.closest('#buscar-form');
  if (b) { ev.preventDefault(); location.hash = `#/buscar/${encodeURIComponent(document.getElementById('buscar-q').value.trim())}`; return; }
  const f = ev.target.closest('.tel-local'); if (!f) return;
  ev.preventDefault();
  const k = f.dataset.campo === 'poliza' ? `${f.dataset.contacto}:poliza` : f.dataset.campo === 'texto' ? `${f.dataset.contacto}:texto` : f.dataset.contacto;
  setContactoLocal(k, f.querySelector('input').value.trim());
  const y = window.scrollY; render(); window.scrollTo(0, y);
});
let DIARIO_T = 0;
document.addEventListener('input', (ev) => {
  if (ev.target.id === 'hist-q') { histBuscar(ev.target.value); return; }
  const ta = ev.target.closest('[data-diario]'); if (!ta) return;
  clearTimeout(DIARIO_T);
  DIARIO_T = setTimeout(() => { const all = lsGet(DIARIO_KEY, {}); if (ta.value.trim()) all[ta.dataset.diario] = ta.value; else delete all[ta.dataset.diario]; lsSet(DIARIO_KEY, all); }, 400);
});

document.addEventListener('click', (ev) => {
  if (ev.target.closest('#reload-plan')) { ev.preventDefault(); forzarActualizacion(); return; }
  if (ev.target.closest('#meteo-refresh')) { meteoFetch(true); render(); return; }
  const del = ev.target.closest('[data-borrar]');
  if (del) { const f = del.closest('.tel-local'); setContactoLocal(f.dataset.campo === 'poliza' ? `${f.dataset.contacto}:poliza` : f.dataset.campo === 'texto' ? `${f.dataset.contacto}:texto` : f.dataset.contacto, ''); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const mh = ev.target.closest('[data-mapa-hist]'); if (mh) { openMapHist(mh.dataset.mapaHist === '' ? null : mh.dataset.mapaHist); return; }
  const mb = ev.target.closest('[data-mapa]'); if (mb) { openMap(mb.dataset.mapa); return; }
  const av = ev.target.closest('[data-avisar]'); if (av) { avisarCasa(av.dataset.avisar); return; }
  const lz = ev.target.closest('[data-localizar]'); if (lz) { localizar(lz.dataset.localizar); return; }
  if (ev.target.closest('[data-compartir-pos]')) { compartirPos(); return; }
  const gb = ev.target.closest('[data-gasto-borrar]'); if (gb) { const [dia, i] = gb.dataset.gastoBorrar.split('|'); const all = lsGet(GASTOS_KEY, {}); (all[dia] || []).splice(+i, 1); lsSet(GASTOS_KEY, all); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const ps = ev.target.closest('[data-pueblo-sel]'); if (ps) { ev.preventDefault(); D.pueblo.sel = D.pueblo.hits[+ps.dataset.puebloSel]; puebloGuardar(D.pueblo.sel); tracksLoadAll().then(() => render()); return; }
  const pp = ev.target.closest('[data-pueblo-prev]'); if (pp) { const p = lsGet(PUEBLOS_KEY, [])[+pp.dataset.puebloPrev]; if (p) { D.pueblo = { q: p.nombre, status: 'ok', hits: [p], sel: p, error: null }; tracksLoadAll().then(() => render()); } return; }
  if (ev.target.closest('[data-pueblo-borrar]')) { lsSet(PUEBLOS_KEY, []); render(); return; }
  const pr = ev.target.closest('[data-precios]'); if (pr) { preciosFetch(pr.dataset.precios, true).then(() => { const y = window.scrollY; render(); window.scrollTo(0, y); }); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  const rp = ev.target.closest('[data-repostaje]'); if (rp) { const [dia, km] = rp.dataset.repostaje.split('|'); marcarRepostaje(dia, +km); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  if (ev.target.closest('#tema')) { ciclarTema(); return; }
  if (ev.target.closest('#backup-copiar')) { backupCopiar(); return; }
  if (ev.target.closest('#backup-restaurar')) { backupRestaurar(); return; }
  if (ev.target.closest('#imprimir')) { ev.preventDefault(); window.print(); return; }
  if (ev.target.closest('#instalar')) { const p = D.installEvt; if (!p) return; D.installEvt = null; p.prompt(); p.userChoice.then(() => render()).catch(() => render()); return; }
  if (ev.target.closest('#ios-hint-ok')) { try { localStorage.setItem(IOS_HINT_KEY, '1'); } catch (e) { /* nada */ } render(); return; }
  if (ev.target.closest('#mapa-cerrar')) { closeMap(); return; }
  const chipDia = ev.target.closest('[data-mapa-dia]'); if (chipDia) { mapaResaltar(chipDia.dataset.mapaDia); return; }
  const btn = ev.target.closest('#reset-checks');
  if (!btn) return;
  if (confirm('¿Borrar todas las marcas de las listas en este dispositivo?')) { D.checks = {}; saveChecks(); render(); }
});

window.addEventListener('beforeinstallprompt', (ev) => { ev.preventDefault(); D.installEvt = ev; rerender('resumen'); });
window.addEventListener('appinstalled', () => { D.installEvt = null; toast('App instalada'); rerender('resumen'); });
/* Al imprimir se abren todos los desplegables y se restauran despues. */
let PRINT_OPEN = [];
window.addEventListener('beforeprint', () => { PRINT_OPEN = [...document.querySelectorAll('details:not([open])')]; PRINT_OPEN.forEach((d) => { d.open = true; }); });
window.addEventListener('afterprint', () => { PRINT_OPEN.forEach((d) => { d.open = false; }); PRINT_OPEN = []; });

/* Tema: auto (segun el sistema), claro o oscuro. Con sol en la carretera el claro se lee mejor. */
const TEMAS = ['auto', 'light', 'dark'];
function aplicarTema() {
  const t = lsGet(TEMA_KEY, 'auto');
  if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  const b = document.getElementById('tema'); if (b) { b.textContent = t === 'auto' ? '◐' : t === 'light' ? '☀️' : '🌙'; b.title = `Tema: ${t === 'auto' ? 'según el sistema' : t === 'light' ? 'claro' : 'oscuro'} (pulsa para cambiar)`; }
}
function ciclarTema() { const t = lsGet(TEMA_KEY, 'auto'); lsSet(TEMA_KEY, TEMAS[(TEMAS.indexOf(t) + 1) % TEMAS.length]); aplicarTema(); }

/* Copia de seguridad de todo lo local (portapapeles). */
/* Lo que entra en la copia de seguridad: lo del dispositivo y lo del viaje abierto. */
function localKeys() { return [STORAGE_KEY, CONTACTOS_KEY, DIARIO_KEY, GASTOS_KEY, TEMA_KEY, REPOSTAJES_KEY, PUEBLOS_KEY, IOS_HINT_KEY]; }
async function backupCopiar() {
  const out = { app: 'viaje-nx500', fecha: new Date().toISOString(), datos: {} };
  localKeys().forEach((k) => { const v = localStorage.getItem(k); if (v != null) out.datos[k] = v; });
  const txt = JSON.stringify(out);
  try { await navigator.clipboard.writeText(txt); toast('Copia de seguridad copiada al portapapeles'); }
  catch (e) { prompt('Copia este texto y guárdalo:', txt); }
}
async function backupRestaurar() {
  let txt = '';
  try { txt = await navigator.clipboard.readText(); } catch (e) { txt = prompt('Pega aquí la copia de seguridad:') || ''; }
  let obj; try { obj = JSON.parse(txt); } catch (e) { toast('Eso no es una copia de seguridad válida'); return; }
  if (!obj || obj.app !== 'viaje-nx500' || !obj.datos) { toast('Eso no es una copia de seguridad válida'); return; }
  if (!confirm(`Restaurar la copia del ${new Date(obj.fecha).toLocaleString('es-ES')}? Sustituye las marcas y datos locales de este móvil.`)) return;
  Object.keys(obj.datos).forEach((k) => { if (localKeys().includes(k)) localStorage.setItem(k, obj.datos[k]); });
  D.checks = loadChecks(); aplicarTema(); render(); toast('Copia restaurada');
}

function updateNet() { const n = document.getElementById('net'); n.classList.toggle('off', !navigator.onLine); n.title = navigator.onLine ? 'Con conexión' : 'Sin conexión (modo offline)'; }
window.addEventListener('online', updateNet);
window.addEventListener('offline', updateNet);

function registerSW() {
  if (!('serviceWorker' in navigator) || window.VIAJE_DATA) return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing; if (!nw) return;
      nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) {
          const t = document.getElementById('toast');
          document.getElementById('toast-text').textContent = 'Hay una versión nueva del plan.';
          t.hidden = false;
          document.getElementById('toast-btn').onclick = () => { nw.postMessage('skipWaiting'); };
        }
      });
    });
    reg.update().catch(() => null);
    let ultimoCheck = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || Date.now() - ultimoCheck < 60000) return;
      ultimoCheck = Date.now(); reg.update().catch(() => null);
    });
  }).catch(() => { /* sin SW (p. ej. file://) */ });
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloaded) return; reloaded = true; location.reload(); });
}

/* Rellena lo que falte del plan con valores vacios del tipo correcto: un viaje recien creado con
   tools/nuevo_viaje.py solo trae fechas e itinerario, y cada vista enseña una seccion solo si tiene
   contenido. Tambien da nombre generico a dos claves que en el primer viaje llevaban fecha. */
function completar(d) {
  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const arr = (x) => (Array.isArray(x) ? x : []);
  d.meta = obj(d.meta);
  d.meta.cambios = arr(d.meta.cambios || d.meta.cambios_v3);
  const it = d.itinerario = arr(d.itinerario);
  const p = d.proyecto = obj(d.proyecto);
  p.fechas = obj(p.fechas);
  d.ferry = arr(d.ferry);
  if (!p.fechas.inicio && it.length) p.fechas.inicio = it[0].fecha;
  if (!p.fechas.fin && it.length) p.fechas.fin = it[it.length - 1].fecha;
  if (!p.distancia_total_aprox_km) p.distancia_total_aprox_km = Math.round(it.reduce((n, e) => n + (e.km_aprox || 0), 0));
  p.moto = obj(p.moto); p.moto.equipaje = arr(p.moto.equipaje);
  p.navegacion = obj(p.navegacion); p.navegacion.kurviger = obj(p.navegacion.kurviger);
  p.reglas_globales = obj(p.reglas_globales);
  d.meteo = obj(d.meteo);
  if (!d.meteo.zona_horaria) d.meteo.zona_horaria = 'Europe/Madrid';
  if (!d.meteo.proveedor) d.meteo.proveedor = 'Open-Meteo (api.open-meteo.com), gratuito, sin clave, previsión diaria a 16 días';
  if (!d.meteo.regla) d.meteo.regla = 'Mirar la previsión la noche anterior y por la mañana antes de salir.';
  if (!d.meteo.criterio) d.meteo.criterio = { malo: 'Tormenta, probabilidad de lluvia >= 70%, >= 8 mm o rachas >= 70 km/h', regular: 'Probabilidad de lluvia >= 40%, >= 2 mm, chubascos o rachas >= 50 km/h', bueno: 'Todo lo demás' };
  d.meteo.enlaces = Object.assign({ aemet: 'https://www.aemet.es/es/eltiempo/prediccion/municipios', windy: 'https://www.windy.com/' }, obj(d.meteo.enlaces));
  p.piloto = obj(p.piloto); p.piloto.filosofia = arr(p.piloto.filosofia);
  d.equipacion_moto = obj(d.equipacion_moto); d.equipacion_moto.configuracion_por_tipo_de_dia = obj(d.equipacion_moto.configuracion_por_tipo_de_dia);
  d.reparto_equipaje = obj(d.reparto_equipaje); d.reparto_equipaje.dias_sin_laterales = obj(d.reparto_equipaje.dias_sin_laterales);
  d.reparto_equipaje.dias_sin_laterales.dias = arr(d.reparto_equipaje.dias_sin_laterales.dias);
  d.alojamientos_resumen = arr(d.alojamientos_resumen);
  d.contactos = obj(d.contactos);
  if (!d.contactos.emergencias) d.contactos.emergencias = '112';
  if (!d.contactos.en_casa) d.contactos.en_casa = { nombre: 'En casa', telefono: null, local: true };
  if (!d.contactos.seguro_asistencia) d.contactos.seguro_asistencia = { compania: 'Seguro', telefono: null, nota: 'Añade la asistencia en carretera en contactos.seguro_asistencia.' };
  d.rutina_diaria = obj(d.rutina_diaria);
  d.checklist_previa = obj(d.checklist_previa);
  d.compras_pendientes = arr(d.compras_pendientes);
  d.pedidos = arr(d.pedidos || d.pedido_amazon_llega_2026_09_10);
  const rc = Object.keys(d).find((k) => /^ropa_comprada/.test(k));
  d.ropa_comprada = rc ? obj(d[rc]) : null;
  d.principios_para_claude = arr(d.principios_para_claude);
  it.forEach((e) => {
    e.waypoints = arr(e.waypoints); e.meteo_puntos = arr(e.meteo_puntos);
    if (!e.dia_semana && e.fecha) e.dia_semana = new Date(e.fecha + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'long' });
    ['salida', 'llegada_prevista', 'tiempo_real_aprox', 'perfil_kurviger', 'tipo'].forEach((k) => { if (e[k] == null) e[k] = ''; });
  });
  return d;
}
/* Que viaje abrir: ?viaje=<id> en la URL, si no el activo del indice. Sin indice (copia antigua
   en cache, o sin red la primera vez) se abre el primer viaje. */
async function viajeElegir() {
  try {
    const r = await fetch('viajes/index.json', { cache: 'no-store' });
    if (r.ok) V.indice = await r.json();
  } catch (e) { /* sin indice */ }
  const pedido = new URLSearchParams(location.search).get('viaje');
  const lista = (V.indice && V.indice.viajes) || [];
  V.id = (pedido && /^[\w.-]+$/.test(pedido) && (lista.some((v) => v.id === pedido) || !lista.length) ? pedido : null)
    || (V.indice && V.indice.activo) || LEGADO;
  V.base = `viajes/${V.id}/`;
}
/* Otros viajes del indice, para la Guia. El activo va sin ?viaje= para que la URL quede limpia. */
function viajesHTML() {
  const lista = ((V.indice && V.indice.viajes) || []).filter((v) => !v.oculto);
  if (lista.length < 2) return '';
  const activo = V.indice.activo;
  return `<h2>Viajes</h2><div class="card"><div class="guia-index">${lista.map((v) => `<a class="guia-link" href="${v.id === activo ? './' : `?viaje=${encodeURIComponent(v.id)}`}#/resumen"><span class="badge${v.id === V.id ? ' ok' : ''}">${v.id === V.id ? 'Abierto' : fmtFecha(v.inicio)}</span><span>${esc(v.nombre)}</span><small>${fmtFecha(v.inicio)} – ${fmtFecha(v.fin)} ${esc(String(v.inicio).slice(0, 4))} · ${v.dias} días${v.km ? ` · ${v.km} km` : ''}${v.id === activo ? ' · el activo' : ''}</small></a>`).join('')}</div></div>`;
}
/* Selector arriba en Resumen cuando hay varios viajes por hacer (p. ej. dos opciones para las
   mismas vacaciones): uno pulsado por cada viaje no oculto que no haya terminado. */
/* Barcos del viaje (seccion opcional "ferry" del plan): ida y vuelta con hora local de cada puerto. */
function ferryHTML() {
  const fs = D.data.ferry || []; if (!fs.length) return '';
  return `<div class="card"><div class="card-title"><h3>⛴️ Ferry</h3></div>${fs.map((f) => `<div class="ferry">
      <p><b>${esc(f.tramo)}</b> · ${fmtFecha(f.fecha)} <span class="badge ${/reservad|pagad/i.test(f.estado || '') ? 'ok' : 'warn'}">${esc(f.estado || 'Sin reservar')}</span></p>
      <p>Sale ${esc(f.salida)} · llega ${esc(f.llegada)}${f.llegada_fecha && f.llegada_fecha !== f.fecha ? ` (${fmtFecha(f.llegada_fecha)})` : ''}<br><small>${esc([f.naviera, f.plaza, f.precio_eur != null ? `${f.precio_eur} €` : ''].filter(Boolean).join(' · '))}</small></p>
      ${f.nota ? `<p><small>${esc(f.nota)}</small></p>` : ''}</div>`).join('')}</div>`;
}
function alternativasHTML() {
  const hoy = todayISO();
  const lista = ((V.indice && V.indice.viajes) || []).filter((v) => !v.oculto && String(v.fin || '') >= hoy);
  if (lista.length < 2) return '';
  const activo = V.indice.activo;
  return `<div class="card"><p class="muted"><small>Opciones de viaje · elige cuál ver</small></p><p class="row">${lista.map((v) => `<a class="btn small${v.id === V.id ? ' primary' : ''}" href="${v.id === activo ? './' : `?viaje=${encodeURIComponent(v.id)}`}#/resumen">${esc(v.corto || v.nombre)}<br><small>${fmtFecha(v.inicio)} – ${fmtFecha(v.fin)} · ${v.dias} días${v.km ? ` · ${v.km} km` : ''}</small></a>`).join(' ')}</p></div>`;
}
async function init() {
  updateNet(); aplicarTema();
  try {
    if (window.VIAJE_DATA) {
      D.data = window.VIAJE_DATA; // version empaquetada en un solo fichero
      V.id = window.VIAJE_ID || LEGADO;
    } else {
      await viajeElegir();
      const res = await fetch(rutaViaje('viaje.json'), { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status} en ${rutaViaje('viaje.json')}`);
      D.fromCache = res.headers.get('X-Viaje-Cache') === 'offline';
      D.data = await res.json();
    }
    completar(D.data);
  } catch (err) {
    document.getElementById('view').innerHTML = `<div class="card warn"><h3>No se pudo cargar el plan</h3><p>${esc(err.message)}</p><p><small>Si abres el archivo directamente (file://), sirve la carpeta con un servidor local o usa la versión publicada.</small></p></div>`;
    return;
  }
  const f = D.data.proyecto.fechas;
  document.getElementById('brand-sub').textContent = `${fmtFecha(f.inicio)} – ${fmtFecha(f.fin)} ${f.inicio.slice(0, 4)} · ${planVersion()}`;
  claves(); D.checks = loadChecks(); D.precios = lsGet(GASOLINA_KEY, D.precios);
  document.title = nombreCorto();
  const marca = document.querySelector('.brand-text strong'); if (marca) marca.textContent = nombreCorto();
  meteoLoadCache(); meteoHLoadCache(); radaresLoad(); gasolinerasLoad();
  window.addEventListener('hashchange', () => { closeMap(); if (diarioDesdeEnlace()) return; render(); });
  if (!diarioDesdeEnlace()) render();
  registerSW();
  if (route().view !== 'tiempo') meteoFetch(false); // la vista Tiempo ya lo pide
}

init();
