/* ============================================================================
 * PANGEA · js/modules/reportes.js
 * KZ-PANGEA-007 · F2 · Núcleo de reportes (local-first, sin backend).
 *
 * Implementa la especificación PANGEA-004 (F2):
 *  - asistente de 3 pasos para crear un reporte (tipo, categoría, título,
 *    descripción, ubicación opcional y visibilidad),
 *  - «Mis reportes» con chip de estado (icono + texto, nunca color solo),
 *  - detalle con ID público, línea de tiempo append-only y siguiente paso,
 *  - máquina de 7 estados en MODO DEMOSTRACIÓN etiquetado (sin roles reales).
 *    El ciudadano no marca «Atendido»: eso solo existe en el panel simulado.
 *
 * Almacén: IndexedDB `reports` (añadido en store.js, DB_VERSION 2).
 * ==========================================================================*/

import { h, icon, scope, clear, fmt } from '../utils.js';
import { Store, COLLECTIONS } from '../store.js';
import { Crypto } from '../crypto.js';
import {
  CATEGORIES, UNCLASSIFIED, KINDS, STATES, RESOLUTIONS, VISIBILITIES,
  SEVERITIES, CLASSIFIABLE_SEVERITIES, allowedTransitions, applyTransition,
  validateNew, buildReport, checkDuplicateReference, addDuplicateInterest,
  countUniqueReports, uniqueReports, publicAggregate, isEmergency, ReportError,
  DEMO_ACTOR, PUBLIC_AGGREGATE_MIN, TITLE_MIN, TITLE_MAX, DESCRIPTION_MIN, DESCRIPTION_MAX,
} from '../reports-model.js';

const STATE_ICON = {
  recibido: 'file', en_validacion: 'search', clasificado: 'layers', canalizado: 'send',
  en_seguimiento: 'clock', atendido: 'check', cerrado: 'lock',
};
const STATE_TONE = {
  recibido: '', en_validacion: 'warn', clasificado: 'primary', canalizado: 'primary',
  en_seguimiento: 'primary', atendido: 'ok', cerrado: '',
};

/** Códigos de error del modelo → clave i18n. */
const ERROR_KEY = {
  INVALID_TRANSITION: 'reports.errTransition',
  KIND_IMMUTABLE: 'reports.errKindImmutable',
  CATEGORY_IMMUTABLE: 'reports.errCategoryImmutable',
  INVALID_STATE: 'reports.errTransition',
  INVALID_REPORT: 'reports.errTransition',
  ACTOR_REQUIRED: 'reports.errTransition',
  CATEGORY_REQUIRED: 'reports.errCategory',
  CATEGORY_INVALID: 'reports.errCategory',
  SEVERITY_REQUIRED: 'reports.errSeverity',
  ORG_REQUIRED: 'reports.errOrg',
  ASSIGNEE_REQUIRED: 'reports.errUid',
  NOTE_REQUIRED: 'reports.errNote',
  CONFIRMATION_REQUIRED: 'reports.errConfirmation',
  CONFIRMATION_INCOMPLETE: 'reports.errConfirmation',
  RESOLUTION_REQUIRED: 'reports.errResolution',
  RESOLUTION_INVALID: 'reports.errResolution',
  DUPLICATE_TARGET_REQUIRED: 'reports.errDup',
  DUPLICATE_NOT_FOUND: 'reports.errDup',
  DUPLICATE_CHAIN: 'reports.errDup',
  DUPLICATE_SOURCE_HAS_DUPLICATES: 'reports.errDupSource',
  STALE_REPORT: 'reports.errStale',
  TITLE_LENGTH: 'reports.errTitle',
  DESCRIPTION_LENGTH: 'reports.errDescription',
  LOCATION_INVALID: 'reports.errLocation',
  LOCATION_PRECISION_REQUIRED: 'reports.errLocation',
  VISIBILITY_INVALID: 'reports.errVisibility',
  KIND_INVALID: 'reports.errKind',
  CATEGORY_HINT_INVALID: 'reports.errCategory',
  CONTACT_INVALID: 'reports.errLocation',
};

/* Valores FIJOS de la simulación local: nunca son una organización ni una
 * persona real; no se leen de campos editables (no se puede "asignar"). */
const DEMO_ORG = 'demo:organizacion';
const DEMO_UID = 'demo:responsable';

export default {
  id: 'reportes', icon: 'flag', accent: 'amber',
  titleKey: 'reports.title', subKey: 'reports.sub',

  async mount(root, ctx) {
    const t = (k, params) => ctx.t(k, params);
    const lang = () => ctx.I18n.lang;
    const view = h('div.view');
    root.append(view);
    const s = scope(view);

    let reports = [];
    let demo = false;           // modo demostración (solo sesión actual)
    let filtro = 'todos';
    let seqPintado = 0;
    let vivo = true;

    const unsubs = [ctx.onStore(COLLECTIONS.reports, () => { pintar(); })];
    const mensajeError = (code) => t(ERROR_KEY[code] || 'reports.errTransition');

    async function pintar() {
      const mio = ++seqPintado;
      const all = await Store.all(COLLECTIONS.reports);
      if (!vivo || mio !== seqPintado) return;
      reports = (all || []).slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      clear(view);
      pintarCabecera();
      pintarLista();
    }

    function estadoChip(status) {
      return h('span', { class: ('badge ' + (STATE_TONE[status] || '')).trim(), 'data-state': status },
        icon(STATE_ICON[status] || 'file', 12), t('reports.states.' + status));
    }

    function dato(labelKey, valueNode) {
      return h('div', h('div.sm.dim', { text: t(labelKey) }), h('div', valueNode));
    }

    /* ----------------------------------------------------------- cabecera -- */
    function pintarCabecera() {
      view.append(h('header.view-header',
        h('h1.view-title', icon('flag', 26), t('reports.title')),
        h('p.view-sub', { text: t('reports.sub') }),
      ));

      /* Modo demostración: SIEMPRE etiquetado como simulación local. */
      view.append(h('div.card', h('div.card-body.row.between.gap-3',
        h('div',
          h('div.row.gap-2.wrap', h('span.badge.warn', { text: t('reports.demoStamp') }), h('strong', { text: t('reports.demoTitle') })),
          h('div.sm.dim', { text: t('reports.demoBody') })),
        h('button.btn.sm', {
          'aria-pressed': demo ? 'true' : 'false',
          onclick: () => { demo = !demo; pintar(); },
        }, icon('spark', 15), demo ? t('reports.demoDisable') : t('reports.demoEnable')),
      )));
      if (demo) {
        view.append(h('div.banner.warn', icon('spark', 20), h('div', h('strong', { text: t('reports.demoStamp') }),
          h('div.sm', { text: t('reports.demoActive') }))));
      }

      view.append(h('div.row.gap-2.wrap.mt-4',
        h('button.btn.primary.lg', { onclick: abrirAsistente }, icon('plus', 18), t('reports.cta')),
        h('span.badge', { text: t('reports.demoBadge') }),
      ));
    }

    function pintarLista() {
      const uniques = uniqueReports(reports);
      const agg = publicAggregate(reports);

      view.append(h('h2.section-title.mt-6', { text: t('reports.mine') }));

      /* Agregado público: SOLO conteos (sin texto, identidad ni coordenadas) */
      view.append(h('details.card', h('summary.card-body.row.between.gap-2',
          h('strong', { text: t('reports.publicAggTitle') }),
          h('span.badge.primary', icon('chart', 12), fmt.num(uniques.length, lang())),
        ),
        h('div.card-body.stack',
          h('p.hint', { text: t('reports.publicAggHint') }),
          agg.length
            ? h('div.stack', ...agg.map((a) => h('div.row.between.gap-2',
                h('span', { text: t('reports.cat.' + a.category) }),
                h('span.badge', { text: fmt.num(a.count, lang()) }))))
            : h('p.sm.dim', { text: t('reports.publicAggNone') }),
        )));

      if (!reports.length) {
        view.append(h('div.empty', icon('flag', 30),
          h('div.empty-title', { text: t('reports.emptyTitle') }),
          h('div.empty-body', { text: t('reports.emptyBody') })));
        return;
      }

      const sel = h('select.input', { 'aria-label': t('reports.filter') },
        h('option', { value: 'todos' }, t('reports.filterAll')),
        ...STATES.map((st) => h('option', { value: st }, t('reports.states.' + st))));
      sel.value = filtro;
      sel.addEventListener('change', () => { filtro = sel.value; pintar(); });
      view.append(h('div.row.gap-2.wrap.mt-4', sel,
        h('span.badge', { text: t('reports.countReports', { n: fmt.num(reports.length, lang()) }) })));

      const vis = filtro === 'todos' ? reports : reports.filter((r) => r.status === filtro);
      if (!vis.length) { view.append(h('p.sm.dim.mt-4', { text: t('reports.emptyFilter') })); return; }
      view.append(h('div.stack.mt-4', ...vis.map((r) => h('article.card', { 'data-report-id': r.id },
        h('div.card-body.stack',
          h('div.row.between.gap-3.wrap', estadoChip(r.status), h('span.sm.dim', { text: r.id })),
          h('h3', { text: r.title }),
          h('p.sm.dim', { text: `${t('reports.cat.' + r.category)} · ${t('reports.kind.' + r.kind)} · ${fmt.date(r.createdAt, lang())}` }),
          h('p', { text: r.description.length > 220 ? r.description.slice(0, 220) + '…' : r.description }),
          h('div.row.gap-2.wrap',
            h('button.btn.sm.primary', { onclick: () => mostrarDetalle(r.id) }, icon('search', 15), t('reports.open')),),
        )))));
    }

    /* ---------------------------------------------------- crear reporte ---- */
    function abrirAsistente() {
      let paso = 1;
      let errMsg = '';
      const borrador = {
        kind: 'reporte_ciudadano', category: 'sin_clasificar', title: '', description: '',
        categoryHint: '', visibility: 'publico_agregado', label: '', lat: '', lng: '',
        locationPrecision: 'approximate', contact: '',
      };
      const cont = h('div.stack');
      const m = ctx.openModal({ title: t('reports.new'), iconName: 'flag', size: 'wide', body: cont });

      const payload = () => {
        const p = {
          kind: borrador.kind, category: borrador.category, title: borrador.title,
          description: borrador.description, categoryHint: borrador.categoryHint || undefined,
          visibility: borrador.visibility, contact: borrador.contact || undefined,
        };
        const loc = {};
        if (borrador.label.trim()) loc.label = borrador.label.trim();
        if (borrador.lat !== '' && borrador.lng !== '') { loc.lat = Number(borrador.lat); loc.lng = Number(borrador.lng); }
        if (Object.keys(loc).length) { p.location = loc; p.locationPrecision = borrador.locationPrecision; }
        return p;
      };
      const primerError = (errs) => { if (errs.length) { errMsg = mensajeError(errs[0].code); return true; } return false; };
      const input = (props) => h('input.input', props);
      const verErr = () => (errMsg ? h('div.banner.warn', { role: 'alert' }, h('div', { text: errMsg })) : null);

      function pintarPaso() {
        clear(cont);
        errMsg = errMsg || '';
        if (paso === 1) {
          cont.append(h('h3', { text: t('reports.step1') }));
          const kindSel = h('select.input', { 'aria-label': t('reports.kind'), onchange: (e) => { borrador.kind = e.target.value; } },
            ...KINDS.map((k) => h('option', { value: k }, t('reports.kind.' + k))));
          kindSel.value = borrador.kind;
          const catSel = h('select.input', { 'aria-label': t('reports.category'), onchange: (e) => { borrador.category = e.target.value; pintarPaso(); } },
            ...CATEGORIES.map((c) => h('option', { value: c }, t('reports.cat.' + c))),
            h('option', { value: UNCLASSIFIED }, t('reports.cat.sin_clasificar')));
          catSel.value = borrador.category;
          const titleIn = input({ type: 'text', maxlength: TITLE_MAX, placeholder: t('reports.titlePh'), 'aria-label': t('reports.titleField'), oninput: (e) => { borrador.title = e.target.value; } });
          titleIn.value = borrador.title;
          const descIn = h('textarea.input', { rows: 5, maxlength: DESCRIPTION_MAX, placeholder: t('reports.descriptionPh'), 'aria-label': t('reports.descriptionField'), oninput: (e) => { borrador.description = e.target.value; } });
          descIn.value = borrador.description;
          cont.append(
            h('div.field', h('label', { text: t('reports.kind') }), kindSel),
            h('div.field', h('label', { text: t('reports.category') }), catSel,
              h('p.hint', { text: t('reports.categoryHintHelp') })),
          );
          if (borrador.category === UNCLASSIFIED) {
            const hintIn = input({ type: 'text', maxlength: 300, placeholder: t('reports.categoryHintPh'), 'aria-label': t('reports.categoryHint') });
            hintIn.value = borrador.categoryHint;
            hintIn.addEventListener('input', (e) => { borrador.categoryHint = e.target.value; });
            cont.append(h('div.field', h('label', { text: t('reports.categoryHint') }), hintIn));
          }
          cont.append(
            h('div.field', h('label', { text: t('reports.titleField') }), titleIn,
              h('p.hint', { text: t('reports.titleHelp', { min: TITLE_MIN, max: TITLE_MAX }) })),
            h('div.field', h('label', { text: t('reports.descriptionField') }), descIn,
              h('p.hint', { text: t('reports.descriptionHelp', { min: DESCRIPTION_MIN, max: DESCRIPTION_MAX }) })),
            verErr(),
            h('div.row.between.gap-2.wrap',
              h('button.btn', { type: 'button', onclick: () => m.close() }, t('action.cancel')),
              h('button.btn.primary', { type: 'button', onclick: () => {
                  errMsg = '';
                  const errs = validateNew(payload()).filter((e) => ['kind', 'category', 'title', 'description', 'categoryHint'].includes(e.field));
                  if (primerError(errs)) { pintarPaso(); return; }
                  paso = 2; pintarPaso();
                } }, t('reports.next'))),
          );
        } else if (paso === 2) {
          cont.append(h('h3', { text: t('reports.step2') }));
          const labelIn = input({ type: 'text', maxlength: 200, placeholder: t('reports.locationPh'), 'aria-label': t('reports.location') });
          labelIn.value = borrador.label;
          labelIn.addEventListener('input', (e) => { borrador.label = e.target.value; });
          const latIn = input({ type: 'number', step: 'any', min: '-90', max: '90', placeholder: t('reports.lat'), 'aria-label': t('reports.lat') });
          const lngIn = input({ type: 'number', step: 'any', min: '-180', max: '180', placeholder: t('reports.lng'), 'aria-label': t('reports.lng') });
          latIn.value = borrador.lat; lngIn.value = borrador.lng;
          latIn.addEventListener('input', (e) => { borrador.lat = e.target.value; });
          lngIn.addEventListener('input', (e) => { borrador.lng = e.target.value; });
          const precSel = h('select.input', { 'aria-label': t('reports.precision'), onchange: (e) => { borrador.locationPrecision = e.target.value; } },
            h('option', { value: 'approximate' }, t('reports.prec.approximate')),
            h('option', { value: 'exact' }, t('reports.prec.exact')));
          precSel.value = borrador.locationPrecision;
          const contactIn = input({ type: 'text', maxlength: 300, 'aria-label': t('reports.contact'), placeholder: t('reports.contactPh') });
          contactIn.value = borrador.contact;
          contactIn.addEventListener('input', (e) => { borrador.contact = e.target.value; });
          cont.append(
            h('p.sm.dim', { text: t('reports.locationHelp') }),
            h('div.field', h('label', { text: t('reports.location') }), labelIn),
            h('div.field', h('label', { text: t('reports.lat') }), latIn),
            h('div.field', h('label', { text: t('reports.lng') }), lngIn),
            h('div.field', h('label', { text: t('reports.precision') }), precSel,
              h('p.hint', { text: t('reports.precisionHelp') })),
            h('div.field', h('label', { text: t('reports.contact') }), contactIn,
              h('p.hint', { text: t('reports.contactHint') })),
            verErr(),
            h('div.row.between.gap-2.wrap',
              h('button.btn', { type: 'button', onclick: () => { errMsg = ''; paso = 1; pintarPaso(); } }, t('reports.back')),
              h('button.btn.primary', { type: 'button', onclick: () => {
                  errMsg = '';
                  const errs = validateNew(payload()).filter((e) => ['location', 'locationPrecision', 'contact'].includes(e.field));
                  if (primerError(errs)) { pintarPaso(); return; }
                  paso = 3; pintarPaso();
                } }, t('reports.next'))),
          );
        } else {
          cont.append(h('h3', { text: t('reports.step3') }));
          const p = payload();
          if (isEmergency(p.kind, p.category)) {
            cont.append(h('div.banner.warn', icon('sos', 20), h('div',
              h('strong', { text: t('reports.emergencyBanner') }),
              h('div', h('a.btn.sm', { href: 'tel:123' }, t('reports.call123'))),
            )));
          }
          cont.append(h('div.card', h('div.card-body.stack',
            h('div.sm.dim', { text: t('reports.reviewTitle') }),
            h('strong', { text: p.title }),
            h('p', { text: p.description }),
            h('div.sm', { text: `${t('reports.kind')}: ${t('reports.kind.' + p.kind)}` }),
            h('div.sm', { text: `${t('reports.category')}: ${t('reports.cat.' + p.category)}` }),
            h('div.sm', { text: p.location ? t('reports.location') : t('reports.noLocation') }),
          )));
          const visSel = h('select.input', { 'aria-label': t('reports.visibility'), onchange: (e) => { borrador.visibility = e.target.value; } },
            ...VISIBILITIES.map((v) => h('option', { value: v }, t('reports.vis.' + v))));
          visSel.value = borrador.visibility;
          cont.append(h('div.field', h('label', { text: t('reports.visibility') }), visSel,
            h('p.hint', { text: t('reports.vis.' + borrador.visibility + 'Hint') })));
          cont.append(verErr());
          cont.append(h('div.row.between.gap-2.wrap',
            h('button.btn', { type: 'button', onclick: () => { errMsg = ''; paso = 2; pintarPaso(); } }, t('reports.back')),
            h('button.btn.primary', { type: 'button', onclick: async () => {
                errMsg = '';
                const errs = validateNew(payload());
                if (primerError(errs)) { pintarPaso(); return; }
                try {
                  const me = await Crypto.current();
                  const reporter = me
                    ? { fingerprint: me.fingerprint, name: me.name || '', anon: false }
                    : { fingerprint: 'local-anon', name: '', anon: true };
                  const rec = buildReport(payload(), { reporter, lang: lang(), id: await nextId(), now: Date.now() });
                  await Store.put(COLLECTIONS.reports, rec);
                  ctx.toast(t('reports.createdOk', { id: rec.id }), 'ok');
                  m.close();
                } catch (e) {
                  errMsg = e instanceof ReportError ? mensajeError(e.code) : String(e.message || e);
                  pintarPaso();
                }
              } }, t('reports.send'))),
          );
        }
      }
      pintarPaso();
    }

    async function nextId() {
      const year = new Date().getFullYear();
      let seq = Number(await Store.kv('reports.seq', 0)) || 0;
      for (let i = 0; i < 100; i++) {
        seq += 1;
        const id = `PAN-R-${year}-${String(seq).padStart(6, '0')}`;
        if (!(await Store.get(COLLECTIONS.reports, id))) { await Store.setKv('reports.seq', seq); return id; }
      }
      throw new Error('No se pudo generar el ID del reporte');
    }

    /* ------------------------------------------------------------- detalle -- */
    async function mostrarDetalle(id) {
      const rec = await Store.get(COLLECTIONS.reports, id);
      if (!rec) { ctx.toast(t('reports.notFound'), 'warn'); return; }
      let m;
      const contenido = h('div.stack');
      if (demo) {
        contenido.append(h('div.banner.warn', icon('spark', 18), h('div',
          h('strong', { text: t('reports.demoStamp') }), h('div.sm', { text: t('reports.demoPanelHint') }))));
      }
      contenido.append(
        h('div.row.gap-2.wrap', estadoChip(rec.status), h('span.badge', { text: rec.id })),
        h('h3', { text: rec.title }),
        h('p', { text: rec.description }),
        h('div.grid.grid-2',
          dato('reports.kind', t('reports.kind.' + rec.kind)),
          dato('reports.category', t('reports.cat.' + rec.category)),
          dato('reports.severity', t('reports.sev.' + rec.severity)),
          dato('reports.visibility', t('reports.vis.' + rec.visibility)),
          dato('reports.createdLabel', fmt.date(rec.createdAt, lang()) + ' ' + fmt.time(rec.createdAt, lang())),
          dato('reports.versionLabel', String(rec.version)),
          dato('reports.location', rec.location ? locationText(rec) : t('reports.noLocation')),
          dato('reports.authorLabel', rec.reporter ? (rec.reporter.name || rec.reporter.fingerprint || '—') : '—'),
        ),
      );
      if (rec.resolution) contenido.append(h('div.banner', h('div', h('strong', { text: t('reports.resolution') + ': ' + t('reports.res.' + rec.resolution) }))));
      if (rec.duplicateOf) {
        contenido.append(h('div.banner.warn', icon('layers', 20), h('div',
          h('strong', { text: t('reports.unified', { id: rec.duplicateOf }) }),
          h('button.btn.sm', { onclick: () => { m.close(); mostrarDetalle(rec.duplicateOf); } }, t('reports.viewCanonical')))));
      }
      if (rec.interestCount) contenido.append(h('p.sm', { text: t('reports.interest', { n: rec.interestCount }) }));

      contenido.append(h('h4', { text: t('reports.nextStep') }));
      contenido.append(h('div.banner', icon('spark', 18), h('div', { text: t('reports.next.' + rec.status) })));

      contenido.append(h('h4', { text: t('reports.history') }));
      contenido.append(h('div.timeline', ...rec.history.map((ev) => {
        const by = typeof ev.by === 'string' ? ev.by : (ev.by && (ev.by.name || ev.by.nombre) ? (ev.by.name || ev.by.nombre) : (ev.by && (ev.by.uid || ev.by.fingerprint)) || '—');
        return h('div.timeline-item',
          h('div.row.between.gap-3.wrap',
            h('div.sm', { text: `${ev.from ? t('reports.states.' + ev.from) + ' → ' : ''}${t('reports.states.' + ev.to)}` }),
            h('time.timeline-time', { text: fmt.date(ev.at, lang()) + ' ' + fmt.time(ev.at, lang()) })),
          h('div.sm.dim', { text: `${t('reports.by')}: ${by}${ev.note ? ' · ' + ev.note : ''}` }),
          ev.confirmation ? h('div.sm', { text: `${t('reports.evidence')}: ${ev.confirmation.evidence}` }) : null,
          ev.resolution ? h('div.sm', { text: `${t('reports.resolution')}: ${t('reports.res.' + ev.resolution)}` }) : null,
        );
      })));

      /* Panel de demostración (solo si se activó el modo). */
      if (demo) contenido.append(panelDemo(rec, () => { m.close(); setTimeout(() => mostrarDetalle(rec.id), 60); }));

      m = ctx.openModal({ title: t('reports.detail'), iconName: 'flag', size: 'wide', body: contenido });
    }

    function locationText(rec) {
      const l = rec.location || {};
      const parts = [];
      if (l.label) parts.push(l.label);
      if (l.lat != null) parts.push(`${l.lat}, ${l.lng}`);
      return `${parts.join(' · ')} (${t('reports.prec.' + rec.locationPrecision)})`;
    }

    /* ------------------------------------------- panel de demostración ---- */
    function panelDemo(rec, reabrir) {
      const panel = h('div.card', h('div.card-body.stack',
        h('h4', { text: t('reports.demoStamp') + ' · ' + t('reports.demoPanelTitle') }),
        h('p.hint', { text: t('reports.demoPanelHint') }),
      ));
      const allowed = allowedTransitions(rec.status);
      if (!allowed.length) { panel.append(h('p.sm.dim', { text: t('reports.demoDone') })); return panel; }

      for (const to of allowed) {
        if (to === 'atendido') { panel.append(formularioAtendido(rec, reabrir)); continue; }
        panel.append(h('button.btn.primary', { type: 'button', onclick: () => abrirSimulacion(rec.id, to, reabrir) },
          icon('play', 16), t('reports.simulate', { state: t('reports.states.' + to) })));
      }
      return panel;
    }

    function formularioAtendido(rec, reabrir) {
      const evTa = h('textarea.input', { rows: 2, placeholder: t('reports.evidencePh'), 'aria-label': t('reports.evidence') });
      const notaTa = h('textarea.input', { rows: 2, placeholder: t('reports.notePh'), 'aria-label': t('reports.note') });
      const btn = h('button.btn.primary', { type: 'button', disabled: true, 'aria-describedby': 'report-atendido-motivo' }, icon('check', 16), t('reports.markAttended'));
      const motivo = h('p.hint', { id: 'report-atendido-motivo', 'aria-live': 'polite' });
      const sync = () => {
        const ok = !!evTa.value.trim() && !!notaTa.value.trim();
        btn.disabled = !ok;
        motivo.textContent = ok ? t('reports.confirmationReady') : t('reports.confirmationMissing');
      };
      evTa.addEventListener('input', sync); notaTa.addEventListener('input', sync); sync();
      btn.addEventListener('click', async () => {
        const nota = notaTa.value.trim();
        const cambio = {
          to: 'atendido', note: nota, at: Date.now(), by: DEMO_ACTOR,
          confirmation: {
            by: { uid: DEMO_ACTOR.uid, nombre: DEMO_ACTOR.name, rol: DEMO_ACTOR.role },
            at: Date.now(), evidence: evTa.value.trim(), note: nota,
          },
        };
        if (await ejecutarTransicion(rec, cambio)) reabrir();
      });
      return h('div.stack',
        h('h5', { text: t('reports.demoStamp') + ' · ' + t('reports.confirmAttendedTitle') }),
        h('div.field', h('label', { text: t('reports.evidence') }), evTa),
        h('div.field', h('label', { text: t('reports.note') }), notaTa),
        btn, motivo);
    }

    async function abrirSimulacion(recId, to, reabrir) {
      const rec = await Store.get(COLLECTIONS.reports, recId);
      if (!rec) return;
      const cont = h('div.stack');
      const ta = h('textarea.input', { rows: 2, 'aria-label': t('reports.note'), placeholder: t('reports.notePh') });
      const err = h('div.hint', { role: 'alert', 'aria-live': 'polite' });
      const fields = [];

      if (to === 'clasificado') {
        const catSel = h('select.input', { 'aria-label': t('reports.category') },
          h('option', { value: '' }, t('reports.chooseCategory')),
          ...CATEGORIES.map((c) => h('option', { value: c }, t('reports.cat.' + c))));
        catSel.value = CATEGORIES.includes(rec.category) ? rec.category : '';
        const sevSel = h('select.input', { 'aria-label': t('reports.severity') },
          h('option', { value: '' }, t('reports.chooseSeverity')),
          ...CLASSIFIABLE_SEVERITIES.map((sv) => h('option', { value: sv }, t('reports.sev.' + sv))));
        sevSel.value = CLASSIFIABLE_SEVERITIES.includes(rec.severity) ? rec.severity : '';
        fields.push(h('div.field', h('label', { text: t('reports.category') }), catSel),
          h('div.field', h('label', { text: t('reports.severity') }), sevSel));
        fields.catSel = catSel; fields.sevSel = sevSel;
        fields.push(h('div.field', h('label', { text: t('reports.note') }), ta));
      } else if (to === 'canalizado') {
        const org = h('input.input', { type: 'text', 'aria-label': t('reports.org'), readOnly: true });
        org.value = DEMO_ORG;
        fields.push(h('div.field', h('label', { text: t('reports.org') }), org, h('p.hint', { text: t('reports.demoValueHint') })));
        fields.org = org;
      } else if (to === 'en_seguimiento') {
        const uid = h('input.input', { type: 'text', 'aria-label': t('reports.responsible'), readOnly: true });
        uid.value = DEMO_UID;
        fields.push(h('div.field', h('label', { text: t('reports.responsible') }), uid, h('p.hint', { text: t('reports.demoValueHint') })));
        fields.uid = uid;
        fields.push(h('div.field', h('label', { text: t('reports.note') }), ta, h('p.hint', { text: t('reports.noteRequired') })));
      } else if (to === 'cerrado') {
        const from = rec.status;
        const opts = from === 'atendido' ? ['atendido'] : RESOLUTIONS.filter((r) => r !== 'atendido');
        const resSel = h('select.input', { 'aria-label': t('reports.resolution') },
          h('option', { value: '' }, t('reports.chooseResolution')),
          ...opts.map((r) => h('option', { value: r }, t('reports.res.' + r))));
        fields.resSel = resSel;
        fields.push(h('div.field', h('label', { text: t('reports.resolution') }), resSel));
        const dupSel = h('select.input', { 'aria-label': t('reports.duplicateOf') }, h('option', { value: '' }, t('reports.chooseDuplicate')));
        const all = await Store.all(COLLECTIONS.reports);
        for (const r of all.filter((x) => x.id !== rec.id && !x.duplicateOf && x.resolution !== 'duplicado')) {
          dupSel.append(h('option', { value: r.id }, `${r.id} · ${r.title.slice(0, 48)}`));
        }
        fields.dupSel = dupSel;
        const dupField = h('div.field', { hidden: true }, h('label', { text: t('reports.duplicateOf') }), dupSel);
        fields.dupField = dupField;
        fields.push(dupField);
        fields.push(h('div.field', h('label', { text: t('reports.note') }), ta, h('p.hint', { text: t('reports.noteRequired') })));
        resSel.addEventListener('change', () => { dupField.hidden = resSel.value !== 'duplicado'; });
      } else { // en_validacion
        fields.push(h('div.field', h('label', { text: t('reports.note') }), ta, h('p.hint', { text: t('reports.noteOptional') })));
      }

      cont.append(h('p.sm.dim', { text: t('reports.simulateTitle', { state: t('reports.states.' + to) }) }), ...fields, err);
      const m = ctx.openModal({
        title: t('reports.demoStamp') + ' · ' + t('reports.simulateModalTitle'), iconName: 'spark', size: 'narrow', body: cont,
        actions: [
          { label: t('action.cancel') },
          { label: t('reports.simulateConfirm'), variant: 'primary', iconName: 'play', onClick: async () => {
              err.textContent = '';
              const nota = ta.value.trim();
              const cambio = { to, note: nota, at: Date.now(), by: DEMO_ACTOR };
              try {
                if (to === 'clasificado') {
                  cambio.category = fields.catSel.value || UNCLASSIFIED;
                  cambio.severity = fields.sevSel.value || 'sin_evaluar';
                  if (cambio.category === UNCLASSIFIED) throw new ReportError('CATEGORY_REQUIRED');
                }
                /* Valores fijos de la simulación: NO se leen de campos editables. */
                if (to === 'canalizado') cambio.assignedOrgId = DEMO_ORG;
                if (to === 'en_seguimiento') cambio.assignedUid = DEMO_UID;
                if (to === 'cerrado') {
                  cambio.resolution = fields.resSel.value;
                  if (cambio.resolution === 'duplicado') cambio.duplicateOf = fields.dupSel.value;
                }
                if (!(await ejecutarTransicion(rec, cambio))) return false;
                m.close();
                reabrir && reabrir();
                return false;
              } catch (e) {
                err.textContent = e instanceof ReportError ? mensajeError(e.code) : String(e.message || e);
                return false;
              }
            } },
        ],
      });
    }

    /** Aplica la transición, con validación de duplicado y contador del canónico. */
    async function ejecutarTransicion(rec, cambio) {
      try {
        if (cambio.to === 'cerrado' && cambio.resolution === 'duplicado') {
          const all = await Store.all(COLLECTIONS.reports);
          const code = checkDuplicateReference(rec, cambio.duplicateOf, all);
          if (code) throw new ReportError(code);
          const canon = all.find((r) => r.id === cambio.duplicateOf);
          /* H-03 (KZ-PANGEA-011): control optimista de concurrencia. `closeDuplicate`
           * relee origen y canónico DENTRO de la transacción y exige estas versiones;
           * si otro los cambió → STALE_REPORT, sin escribir. */
          await Store.closeDuplicate({
            sourceId: rec.id, canonicalId: cambio.duplicateOf,
            expectedSourceVersion: rec.version, expectedCanonicalVersion: canon.version,
            decide: (source, canonical) => {
              const c2 = checkDuplicateReference(source, canonical.id, [canonical]);
              if (c2) throw new ReportError(c2);
              const next = applyTransition(source, cambio);
              return [next, addDuplicateInterest(canonical, source.id, next.updatedAt)];
            },
          });
        } else {
          const next = applyTransition(rec, cambio);
          await Store.put(COLLECTIONS.reports, next);
        }
        ctx.toast(t('reports.transitionOk', { state: t('reports.states.' + cambio.to) }), 'ok');
        return true;
      } catch (e) {
        const msg = (e instanceof ReportError || (e && typeof e.code === 'string' && ERROR_KEY[e.code]))
          ? mensajeError(e.code)
          : String(e.message || e);
        ctx.toast(msg, 'warn');
        return false;
      }
    }

    await pintar();
    return () => {
      vivo = false;
      for (const u of unsubs) { try { if (typeof u === 'function') u(); } catch {} }
      s.destroy();
    };
  },
};
