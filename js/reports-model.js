/* ==========================================================================
 * PANGEA · js/reports-model.js
 * KZ-PANGEA-007 (F2) · Modelo PURO de reportes: taxonomía, validaciones,
 * máquina de estados de 7 estados, resolución, duplicados y agregado público.
 * Sin DOM, sin IndexedDB: se puede probar en Node y reutilizar en F3.
 * ==========================================================================*/

export const CATEGORIES = Object.freeze([
  'seguridad_ciudadana', 'seguridad_empresarial', 'emergencias_y_rescate',
  'incidentes_rurales', 'riesgos_ambientales', 'solicitudes_comunitarias',
  'novedades_institucionales',
]);
export const UNCLASSIFIED = 'sin_clasificar';
export const CATEGORY_VALUES = Object.freeze([...CATEGORIES, UNCLASSIFIED]);

export const KINDS = Object.freeze([
  'reporte_ciudadano', 'alerta_informativa', 'solicitud_apoyo',
  'emergencia_real', 'novedad_empresarial',
]);

export const STATES = Object.freeze([
  'recibido', 'en_validacion', 'clasificado', 'canalizado',
  'en_seguimiento', 'atendido', 'cerrado',
]);

export const RESOLUTIONS = Object.freeze([
  'atendido', 'duplicado', 'rechazado', 'expirado', 'sin_competencia',
]);

export const VISIBILITIES = Object.freeze(['publico_agregado', 'institucional', 'restringido']);
export const SEVERITIES = Object.freeze(['sin_evaluar', 'low', 'medium', 'high', 'critical']);
export const CLASSIFIABLE_SEVERITIES = Object.freeze(['low', 'medium', 'high', 'critical']);

export const TITLE_MIN = 8, TITLE_MAX = 120;
export const DESCRIPTION_MIN = 20, DESCRIPTION_MAX = 2000;
export const PUBLIC_AGGREGATE_MIN = 5;

/** Actor de la simulación local (nunca se presenta como rol real). */
export const DEMO_ACTOR = Object.freeze({
  uid: 'demo-operador', name: 'Operador de demostración', role: 'demo_operador',
});

/** Transiciones permitidas (solo estos 7 estados; sin saltos). */
export const TRANSITIONS = Object.freeze({
  recibido: Object.freeze(['en_validacion']),
  en_validacion: Object.freeze(['clasificado', 'cerrado']),
  clasificado: Object.freeze(['canalizado', 'cerrado']),
  canalizado: Object.freeze(['en_seguimiento']),
  en_seguimiento: Object.freeze(['atendido']),
  atendido: Object.freeze(['cerrado']),
  cerrado: Object.freeze([]),
});

export class ReportError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'ReportError';
    this.code = code;
  }
}

const txt = (v) => (typeof v === 'string' ? v.trim() : '');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function isEmergency(kind, category) {
  return kind === 'emergencia_real' || category === 'emergencias_y_rescate';
}

export function allowedTransitions(from) {
  return [...(TRANSITIONS[from] || [])];
}

/** Validaciones normativas de creación (§9). Devuelve lista de {field, code}. */
export function validateNew(raw = {}) {
  const e = [];
  if (!KINDS.includes(raw.kind)) e.push({ field: 'kind', code: 'KIND_INVALID' });
  if (!CATEGORY_VALUES.includes(raw.category)) e.push({ field: 'category', code: 'CATEGORY_INVALID' });
  const title = txt(raw.title);
  if (title.length < TITLE_MIN || title.length > TITLE_MAX) e.push({ field: 'title', code: 'TITLE_LENGTH' });
  const desc = txt(raw.description);
  if (desc.length < DESCRIPTION_MIN || desc.length > DESCRIPTION_MAX) e.push({ field: 'description', code: 'DESCRIPTION_LENGTH' });
  if (raw.visibility !== undefined && !VISIBILITIES.includes(raw.visibility)) e.push({ field: 'visibility', code: 'VISIBILITY_INVALID' });
  if (raw.categoryHint != null && (typeof raw.categoryHint !== 'string' || raw.categoryHint.length > 300)) e.push({ field: 'categoryHint', code: 'CATEGORY_HINT_INVALID' });
  if (raw.contact != null && (typeof raw.contact !== 'string' || raw.contact.length > 300)) e.push({ field: 'contact', code: 'CONTACT_INVALID' });
  const loc = raw.location;
  if (loc != null) {
    if (typeof loc !== 'object' || Array.isArray(loc)) { e.push({ field: 'location', code: 'LOCATION_INVALID' }); }
    else {
      const hasLat = loc.lat != null, hasLng = loc.lng != null;
      if (hasLat !== hasLng) e.push({ field: 'location', code: 'LOCATION_INVALID' });
      if (hasLat && (!isNum(loc.lat) || loc.lat < -90 || loc.lat > 90)) e.push({ field: 'location', code: 'LOCATION_INVALID' });
      if (hasLng && (!isNum(loc.lng) || loc.lng < -180 || loc.lng > 180)) e.push({ field: 'location', code: 'LOCATION_INVALID' });
      if (loc.label != null && (typeof loc.label !== 'string' || loc.label.length > 200)) e.push({ field: 'location', code: 'LOCATION_INVALID' });
      if (!hasLat && !hasLng && !txt(loc.label)) e.push({ field: 'location', code: 'LOCATION_INVALID' });
      if (!['approximate', 'exact'].includes(raw.locationPrecision)) e.push({ field: 'locationPrecision', code: 'LOCATION_PRECISION_REQUIRED' });
    }
  }
  return e;
}

/** Normaliza location/precisión para guardar. null si no hay nada. */
function cleanLocation(raw) {
  const loc = raw.location;
  if (!loc || typeof loc !== 'object') return { location: null, locationPrecision: null };
  const out = {};
  if (loc.lat != null) { out.lat = loc.lat; out.lng = loc.lng; }
  if (txt(loc.label)) out.label = txt(loc.label);
  if (!Object.keys(out).length) return { location: null, locationPrecision: null };
  return { location: out, locationPrecision: raw.locationPrecision === 'exact' ? 'exact' : 'approximate' };
}

/**
 * Construye un reporte nuevo en estado `recibido`.
 * meta = { reporter, lang, id, now }
 */
export function buildReport(raw = {}, meta = {}) {
  const errors = validateNew(raw);
  if (errors.length) throw new ReportError(errors[0].code, errors[0].field + ': ' + errors[0].code);
  const now = isNum(meta.now) ? meta.now : Date.now();
  const { location, locationPrecision } = cleanLocation(raw);
  return {
    id: meta.id,
    kind: raw.kind,
    category: raw.category,
    severity: 'sin_evaluar',
    title: txt(raw.title),
    description: txt(raw.description),
    location,
    locationPrecision,
    visibility: raw.visibility || 'publico_agregado',
    status: 'recibido',
    resolution: null,
    duplicateOf: null,
    reporter: meta.reporter || { fingerprint: 'local-anon', name: '', anon: true },
    reporterUid: null,
    assignedOrgId: null,
    assignedUid: null,
    confirmation: null,
    categoryHint: txt(raw.categoryHint) || null,
    contact: txt(raw.contact) || null,
    attachments: Array.isArray(raw.attachments) ? raw.attachments.slice() : [],
    history: [{ at: now, from: null, to: 'recibido', by: 'ciudadano', note: 'Reporte creado' }],
    lang: meta.lang || 'es',
    source: 'local',
    syncState: 'local',
    interestCount: 0,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
}

/**
 * Aplica una transición y devuelve un reporte NUEVO (no muta el original).
 * change = { to, note?, by?, at?, category?, severity?, assignedOrgId?,
 *            assignedUid?, confirmation?, resolution?, duplicateOf? }
 * Lanza ReportError con código (INVALID_TRANSITION, NOTE_REQUIRED, ...).
 */
export function applyTransition(rep, change = {}) {
  if (!rep || typeof rep !== 'object' || !STATES.includes(rep.status)) throw new ReportError('INVALID_REPORT');
  const from = rep.status;
  const to = change.to;
  if (change.kind !== undefined && change.kind !== rep.kind) throw new ReportError('KIND_IMMUTABLE');
  if (to !== 'clasificado' && change.category !== undefined && change.category !== rep.category) throw new ReportError('CATEGORY_IMMUTABLE');
  if (!STATES.includes(to)) throw new ReportError('INVALID_STATE');
  if (!(TRANSITIONS[from] || []).includes(to)) throw new ReportError('INVALID_TRANSITION');

  const at = isNum(change.at) ? change.at : Date.now();
  const note = txt(change.note);
  const by = change.by && typeof change.by === 'object' ? change.by : DEMO_ACTOR;
  if (!(by.uid || by.fingerprint) || !(by.name || by.nombre) || !by.role) throw new ReportError('ACTOR_REQUIRED');

  const patch = {};
  const entry = { at, from, to, by: { ...by }, note };

  if (to === 'clasificado') {
    const category = change.category !== undefined ? change.category : rep.category;
    if (!CATEGORIES.includes(category)) throw new ReportError('CATEGORY_REQUIRED');
    const severity = change.severity !== undefined ? change.severity : rep.severity;
    if (!CLASSIFIABLE_SEVERITIES.includes(severity)) throw new ReportError('SEVERITY_REQUIRED');
    patch.category = category;
    patch.severity = severity;
    entry.categoryFrom = rep.category;
    entry.categoryTo = category;
    entry.severity = severity;
  }

  if (to === 'canalizado') {
    const org = change.assignedOrgId !== undefined ? txt(change.assignedOrgId) : txt(rep.assignedOrgId);
    if (!org) throw new ReportError('ORG_REQUIRED');
    patch.assignedOrgId = org;
    entry.assignedOrgId = org;
  }

  if (to === 'en_seguimiento') {
    if (!note) throw new ReportError('NOTE_REQUIRED');
    const uid = change.assignedUid !== undefined ? txt(change.assignedUid) : txt(rep.assignedUid);
    if (!uid) throw new ReportError('ASSIGNEE_REQUIRED');
    patch.assignedUid = uid;
    entry.assignedUid = uid;
  }

  if (to === 'atendido') {
    const c = change.confirmation;
    if (!c || typeof c !== 'object') throw new ReportError('CONFIRMATION_REQUIRED');
    const cb = c.by || {};
    if (!(cb.fingerprint || cb.uid) || !(cb.nombre || cb.name) || !(cb.rol || cb.role) || !isNum(c.at)
      || !txt(c.evidence) || !note) throw new ReportError('CONFIRMATION_INCOMPLETE');
    patch.confirmation = {
      by: { ...cb }, at: c.at, evidence: txt(c.evidence), note,
    };
    entry.confirmation = patch.confirmation;
  }

  if (to === 'cerrado') {
    const resolution = change.resolution;
    if (!RESOLUTIONS.includes(resolution)) throw new ReportError('RESOLUTION_REQUIRED');
    if (from === 'atendido') {
      if (resolution !== 'atendido') throw new ReportError('RESOLUTION_INVALID');
    } else if (resolution === 'atendido') {
      throw new ReportError('RESOLUTION_INVALID');
    }
    if (!note) throw new ReportError('NOTE_REQUIRED');
    if (resolution === 'duplicado') {
      const dup = txt(change.duplicateOf);
      if (!dup || dup === rep.id) throw new ReportError('DUPLICATE_TARGET_REQUIRED');
      /* H-01 (KZ-PANGEA-009): un canónico que ya tiene duplicados no puede
       * convertirse a su vez en duplicado: eso crearía una cadena. */
      if (hasDuplicateDependents(rep)) throw new ReportError('DUPLICATE_SOURCE_HAS_DUPLICATES');
      patch.duplicateOf = dup;
      entry.duplicateOf = dup;
    }
    patch.resolution = resolution;
    entry.resolution = resolution;
  }

  return {
    ...rep, ...patch,
    status: to,
    updatedAt: at,
    version: (rep.version || 1) + 1,
    history: [...(Array.isArray(rep.history) ? rep.history : []), entry],
  };
}

/**
 * Comprueba que duplicateOf sea un canónico válido dentro de la lista.
 * Devuelve null si es válido, o el código de error.
 */
export function checkDuplicateReference(rep, duplicateOf, allReports = []) {
  if (!duplicateOf || duplicateOf === rep.id) return 'DUPLICATE_TARGET_REQUIRED';
  if (hasDuplicateDependents(rep)) return 'DUPLICATE_SOURCE_HAS_DUPLICATES';
  const c = allReports.find((r) => r.id === duplicateOf);
  if (!c) return 'DUPLICATE_NOT_FOUND';
  if (c.duplicateOf || c.resolution === 'duplicado') return 'DUPLICATE_CHAIN';
  return null;
}

/** ¿El reporte ya es canónico de otros (tiene duplicados o interés acumulado)? */
function hasDuplicateDependents(rep) {
  return (rep?.duplicateIds?.length ?? 0) > 0 || (rep?.interestCount ?? 0) > 0;
}

/** Copia el canónico con interestCount incrementado y el id del duplicado. */
export function addDuplicateInterest(canonical, duplicateId, at) {
  return {
    ...canonical,
    interestCount: (canonical.interestCount || 0) + 1,
    duplicateIds: [...(Array.isArray(canonical.duplicateIds) ? canonical.duplicateIds : []), duplicateId],
    updatedAt: at,
    version: (canonical.version || 1) + 1,
  };
}

/** Los duplicados no cuentan como reportes propios: el canónico cuenta una vez. */
export function uniqueReports(reports = []) {
  return reports.filter((r) => !(r.resolution === 'duplicado' && r.duplicateOf));
}
export function countUniqueReports(reports = []) { return uniqueReports(reports).length; }

/**
 * Agregado público: SOLO conteos por categoría de reportes con visibility
 * publico_agregado y con al menos `min` casos. Nunca texto, identidad ni coords.
 */
export function publicAggregate(reports = [], min = PUBLIC_AGGREGATE_MIN) {
  const counts = {};
  for (const r of uniqueReports(reports)) {
    if (r.visibility !== 'publico_agregado') continue;
    counts[r.category] = (counts[r.category] || 0) + 1;
  }
  return Object.entries(counts).filter(([, n]) => n >= min)
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);
}

/** Redondeo de ubicación aproximada a 2 decimales (~1,1 km), como en SOS. */
export function approximateCoords(lat, lng) {
  return { lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100 };
}
