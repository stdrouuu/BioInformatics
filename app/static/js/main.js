import {
  $,
  api,
  state,
  events,
  el,
  icon,
  table,
  percent,
  message,
  toast,
  saveBlob,
  focusColumn,
  selectRange,
  classNames,
  methodNames,
} from './store.js';
import { initAlignment, renderAlignment, speciesName } from './alignment.js';
import { initConservation, renderConservation } from './conservation.js';
import { initHero, initStructure, renderStructure, structureSnapshot } from './structure.js';

let presets = [];
let uploads = [];
let selectedPresetIds = new Set();
let inputMode = 'preset';
let busy = false;
let requestVersion = 0;
let tripletVersion = 0;
let latestId = null;

const categoryColors = {
  identical_all: '#69b995',
  pair_identical: '#efc55b',
  all_different: '#e47d8e',
  gap: '#a6aec0',
};
const categoryNames = {
  identical_all: 'Identik bertiga',
  pair_identical: 'Dua identik',
  all_different: 'Semua berbeda',
  gap: 'Gap',
};
const countFormat = new Intl.NumberFormat('id-ID');

const pageCopy = {
  start: ['Mulai dari sini', 'Mulai analisis protein p53 atau kelola data Anda.'],
  history: ['Riwayat', 'Semua analisis yang tersimpan pada workspace browser ini.'],
  data: ['Data', 'Sekuens referensi TP53, berkas unggahan, dan sumber data.'],
  analysis: ['Analisis', 'Bandingkan protein p53: alignment, BLAST, konservasi, struktur, dan triplet.'],
  report: ['Laporan', 'Ringkasan temuan dan ekspor hasil analisis yang dipilih.'],
};

/* ============================== NAVIGASI ============================== */

function openPage(name) {
  const page = pageCopy[name] ? name : 'start';
  document.querySelectorAll('.page').forEach((section) => {
    section.hidden = section.id !== `page-${page}`;
  });
  document.querySelectorAll('.rail-btn[data-page]').forEach((button) => {
    const active = button.dataset.page === page;
    button.classList.toggle('on', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  $('page-heading').textContent = pageCopy[page][0];
  $('page-subtitle').textContent = pageCopy[page][1];
  $('breadcrumb-page').textContent = pageCopy[page][0];
  if (page === 'analysis') {
    const has = Boolean(state.analysis);
    $('analysis-empty').hidden = has;
    $('analysis-results').hidden = !has;
    $('analysis-intake').hidden = false;
  }
  if (page === 'report') {
    const has = Boolean(state.analysis);
    $('report-empty').hidden = has;
    $('report-content').hidden = !has;
  }
  $('new-analysis').hidden = !(state.analysis && page === 'analysis');
  $('open-report-btn').hidden = !(state.analysis && page === 'analysis');
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function openTab(name) {
  document.querySelectorAll('#analysis-tabs button[data-tab]').forEach((button) => {
    const active = button.dataset.tab === name;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.hidden = panel.dataset.tab !== name;
  });
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

const legacySections = {
  dataset: 'data',
  data: 'data',
  blast: 'blast',
  msa: 'alignment',
  alignment: 'alignment',
  konservasi: 'conservation',
  conservation: 'conservation',
  struktur: 'structure',
  structure: 'structure',
  triplet: 'triplet',
  summary: 'summary',
  ringkasan: 'summary',
  laporan: 'report',
  report: 'report',
};

function openSection(name) {
  const target = legacySections[name] || name;
  if (target === 'data') {
    openPage('data');
    return;
  }
  if (target === 'report') {
    openPage('report');
    return;
  }
  if (['start', 'history'].includes(target)) {
    openPage(target);
    return;
  }
  openPage('analysis');
  openTab(target);
}

function showApp(page = 'start') {
  $('landing-view').hidden = true;
  $('app-view').hidden = false;
  document.body.classList.add('in-app');
  window.history.replaceState(null, '', '#app');
  openPage(page);
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

function showLanding() {
  $('app-view').hidden = true;
  $('landing-view').hidden = false;
  document.body.classList.remove('in-app');
  window.history.replaceState(null, '', '#');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ============================== LANDING ============================== */

function renderOrbit() {
  const target = $('genome-orbit');
  if (!target) return;
  const colors = ['#ebedef', '#ebedef', '#ebedef', '#ef6b6b', '#e9b32f', '#55b88b', '#287fa1'];
  const rings = [];
  for (let ring = 0; ring < 9; ring++) {
    const radius = 325 + ring * 27;
    const bars = [];
    for (let index = 0; index < 72; index++) {
      const seed = (ring * 97 + index * 37 + ring * index * 7) % 101;
      if (seed < 28) continue;
      const length = 5 + (seed % 15);
      const special =
        (ring === 4 && index === 18) || (ring === 5 && index === 54) || (ring === 7 && index === 19);
      bars.push(
        `<rect x="${-length / 2}" y="${-radius - 8}" width="${length}" height="16" fill="${
          special ? '#c6a4e2' : colors[(seed + ring) % colors.length]
        }" opacity="${seed % 8 === 0 ? 0.4 : 0.85}" transform="rotate(${index * 5 + ring * 1.7})"></rect>`,
      );
    }
    rings.push(
      `<g><circle r="${radius}" fill="none" stroke="#ebedef" stroke-width="1"></circle>${bars.join('')}</g>`,
    );
  }
  target.innerHTML = `<svg class="genome-orbit" viewBox="0 0 1200 760" aria-hidden="true"><g transform="translate(600 390)">${rings.join(
    '',
  )}</g></svg>`;
}

function setupLanding() {
  const demo = () => {
    showApp('analysis');
    setInputMode('preset');
    run('preset');
  };
  const enter = () => showApp('start');
  $('landing-enter')?.addEventListener('click', enter);
  $('footer-enter')?.addEventListener('click', enter);
  $('landing-demo')?.addEventListener('click', demo);
  $('footer-demo')?.addEventListener('click', demo);
  $('landing-brand')?.addEventListener('click', () =>
    window.scrollTo({ top: 0, behavior: 'smooth' }),
  );
  document.querySelectorAll('[data-goto]').forEach((button) => {
    button.addEventListener('click', () => showApp(button.dataset.goto));
  });
  $('rail-brand')?.addEventListener('click', showLanding);
  $('rail-back')?.addEventListener('click', showLanding);

  const menuButton = $('landing-menu-btn');
  const menu = $('landing-menu');
  if (menuButton && menu) {
    menuButton.addEventListener('click', () => {
      const open = menu.classList.toggle('open');
      menuButton.setAttribute('aria-expanded', open ? 'true' : 'false');
      menu.inert = !open;
    });
    menu.querySelectorAll('a').forEach((link) =>
      link.addEventListener('click', () => {
        menu.classList.remove('open');
        menuButton.setAttribute('aria-expanded', 'false');
        menu.inert = true;
      }),
    );
  }
}

function setupRail() {
  const shell = document.querySelector('.shell');
  const rail = $('ws-rail');
  const backdrop = $('rail-backdrop');
  const mobile = $('mobile-menu');
  $('rail-toggle')?.addEventListener('click', () => {
    const expanded = shell.classList.toggle('rail-expanded');
    $('rail-toggle').setAttribute('aria-expanded', expanded ? 'true' : 'false');
  });
  mobile?.addEventListener('click', () => {
    const open = rail.classList.toggle('open');
    mobile.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  backdrop?.addEventListener('click', () => {
    rail.classList.remove('open');
    mobile?.setAttribute('aria-expanded', 'false');
  });
  document.querySelectorAll('.rail-btn[data-page]').forEach((button) =>
    button.addEventListener('click', () => {
      openPage(button.dataset.page);
      rail.classList.remove('open');
    }),
  );
  $('open-report-btn')?.addEventListener('click', () => openPage('report'));
}

function setupWorkspaceActions() {
  const demo = () => {
    showApp('analysis');
    setInputMode('preset');
    run('preset');
  };
  const fresh = () => {
    if (state.analysis) resetAnalysis();
    showApp('analysis');
    setInputMode('upload');
    openTab('summary');
    $('fasta-drop').focus();
  };
  $('start-demo')?.addEventListener('click', demo);
  $('data-load-demo')?.addEventListener('click', demo);
  $('start-new')?.addEventListener('click', fresh);
  $('data-upload')?.addEventListener('click', fresh);
  $('new-analysis')?.addEventListener('click', () => {
    resetAnalysis();
    setInputMode('preset');
    openPage('analysis');
    openTab('summary');
  });
  $('start-recent-open')?.addEventListener('click', () => {
    if (latestId != null) {
      openAnalysis(latestId).then(() => openSection('summary')).catch((error) => toast(error.message, true));
    }
  });
  $('data-history-link')?.addEventListener('click', () => openPage('history'));
  $('glossary-open')?.addEventListener('click', () => $('glossary-dialog').showModal());
  $('analysis-tabs')?.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-tab]');
    if (button) openTab(button.dataset.tab);
  });
  document.querySelectorAll('[data-summary-threshold]').forEach((button) =>
    button.addEventListener('click', () => {
      document.querySelectorAll('[data-summary-threshold]').forEach((item) => {
        const on = item === button;
        item.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      renderSummaryWindows(Number(button.dataset.summaryThreshold));
    }),
  );
  $('summary-to-conservation')?.addEventListener('click', () => openTab('conservation'));
  if (window.location.hash === '#app') showApp('start');
}

/* ============================== STATUS ============================== */

function uploadBody(file, flags = {}) {
  const body = new FormData();
  body.append('file', file);
  for (const [key, value] of Object.entries(flags)) body.append(key, value);
  return body;
}

function setBusy(value, stage = 0, text = '') {
  busy = value;
  $('run-state').hidden = !value;
  $('run-progress').value = stage;
  $('run-message').textContent = text;
  document.querySelectorAll('.demo-button').forEach((button) => {
    button.disabled = value;
  });
  $('msa-upload').disabled = value;
  $('blast-upload').disabled = value || !state.analysis;
  syncRunButton();
}

function syncRunButton() {
  const standalone = $('upload-mode').value === 'upload_query';
  const selectedCount = inputMode === 'preset' ? selectedPresetIds.size : uploads.length;
  $('run-analysis').disabled =
    busy ||
    (inputMode === 'preset' && selectedCount < 3) ||
    (inputMode === 'upload' && (!uploads.length || (standalone && uploads.length < 3)));
  if (inputMode === 'preset') {
    $('selection-count').textContent = `${selectedCount} dari ${presets.length} dipilih`;
    $('selection-summary').textContent = `${selectedCount} dari ${presets.length} sekuens dipilih`;
  } else {
    $('selection-count').textContent = `${uploads.length} unggahan`;
    $('selection-summary').textContent = `${uploads.length} sekuens unggahan siap dianalisis.`;
  }
  if (inputMode === 'upload' && standalone && uploads.length < 3) {
    message(
      'upload-message',
      `Minimal 3 sekuens diperlukan untuk MSA. Kamu memilih ${uploads.length}.`,
      Boolean(uploads.length),
    );
  } else if ($('upload-message').textContent.startsWith('Minimal 3')) {
    message('upload-message');
  }
}

function setInputMode(mode) {
  inputMode = mode;
  for (const key of ['preset', 'upload'])
    $(`mode-${key}`).setAttribute('aria-pressed', key === mode ? 'true' : 'false');
  $('upload-options').hidden = mode === 'preset';
  $('preset-sequences').hidden = mode !== 'preset';
  $('fasta-drop').hidden = mode === 'preset';
  $('uploads').hidden = mode === 'preset' || !uploads.length;
  syncRunButton();
}

function renderPresetSequences() {
  $('preset-sequences').replaceChildren(
    ...presets.map((sequence) => {
      const checked = selectedPresetIds.has(sequence.id);
      const checkbox = el('input', { type: 'checkbox', checked: checked ? '' : null });
      const label = el(
        'label',
        { class: checked ? 'on' : null },
        checkbox,
        el('span', { class: 'sequence-option-name' }, sequence.label),
        el('small', { class: 'sequence-option-id' }, sequence.accession),
      );
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) selectedPresetIds.add(sequence.id);
        else selectedPresetIds.delete(sequence.id);
        checkbox.closest('label').classList.toggle('on', checkbox.checked);
        syncRunButton();
      });
      return label;
    }),
  );
}

/* ============================== DATASET ============================== */

function sequenceInfo(item) {
  const mass =
    item.mass == null
      ? 'Massa tidak tersedia (residu ambigu)'
      : `Massa ${(item.mass / 1000).toLocaleString('id-ID', { maximumFractionDigits: 2 })} kDa`;
  return `${mass}${item.gc == null ? '' : ` · GC ${percent(item.gc)}`} · ${Object.entries(item.composition)
    .map(([aa, count]) => `${aa} ${count}`)
    .join(', ')}`;
}

function renderDataset() {
  const shown = state.analysis?.sequences ?? presets;
  const rows = shown.map((seq) => {
    const origin = seq.url
      ? el('a', { href: seq.url, target: '_blank', rel: 'noreferrer', class: 'mono' }, seq.accession)
      : el('span', { class: 'mono' }, seq.accession);
    const summary = el(
      'details',
      { class: 'record-inspect' },
      el('summary', {}, seq.molecule === 'dna' ? 'GC & komposisi' : 'Komposisi & massa'),
      el('div', {}, sequenceInfo(seq)),
    );
    return [
      speciesName(seq),
      el(
        'div',
        {},
        origin,
        seq.reviewed === false ? el('span', { class: 'unreviewed' }, 'Unreviewed') : null,
      ),
      `${seq.length} ${seq.molecule === 'dna' ? 'nt' : 'aa'}${seq.protein_length ? ` → ${seq.protein_length} aa` : ''}`,
      summary,
    ];
  });
  $('dataset-table').replaceChildren(
    shown.length
      ? table(['Spesies / sekuens', 'Aksesi', 'Panjang', 'Ringkasan'], rows)
      : el('p', { class: 'muted padded' }, 'Dataset tidak tersedia.'),
  );
  $('dataset-count').textContent = state.analysis ? `${shown.length} sekuens` : `${shown.length} spesies`;
  $('dataset-title').textContent =
    state.analysis && state.analysis.analysis.mode !== 'preset'
      ? 'Sekuens dalam analisis'
      : 'Referensi TP53';
}

function renderUploads() {
  $('uploads').replaceChildren(
    ...uploads.map((seq) => {
      const remove = el(
        'button',
        { type: 'button', class: 'icon-button', 'aria-label': `Hapus ${seq.label}` },
        icon('close'),
      );
      remove.addEventListener('click', async () => {
        try {
          await api(`/sequences/${seq.id}`, { method: 'DELETE' });
          uploads = uploads.filter((item) => item.id !== seq.id);
          renderUploads();
        } catch (error) {
          message('upload-message', error.message, true);
        }
      });
      return el(
        'li',
        {},
        el(
          'span',
          { title: sequenceInfo(seq) },
          `${seq.label} · ${seq.length} ${seq.molecule === 'dna' ? 'nt' : 'aa'}`,
        ),
        remove,
      );
    }),
  );
  $('uploads').hidden = inputMode !== 'upload' || !uploads.length;
  syncRunButton();
}

async function uploadFasta(file, aligned = false) {
  if (!file || busy) return;
  if (!aligned) setInputMode('upload');
  const slot = aligned ? 'msa-message' : 'upload-message';
  message(slot, `Membaca ${file.name}…`);
  setBusy(true, 1, 'Memvalidasi FASTA…');
  try {
    if (aligned && state.analysis) {
      const meta = await api(`/analyses/${state.analysis.analysis.id}/msa/upload`, {
        method: 'POST',
        body: uploadBody(file),
      });
      await openAnalysis(meta.id);
      message(slot, `MSA ${file.name} dimuat.`);
      openSection('msa');
    } else {
      if (aligned) {
        const response = await api('/alignments/upload', { method: 'POST', body: uploadBody(file) });
        await openAnalysis(response.id);
        openSection('msa');
        message(slot, `MSA ${file.name} dimuat.`);
      } else {
        const result = await api('/datasets/upload', {
          method: 'POST',
          body: uploadBody(file, { molecule: $('molecule').value }),
        });
        const next = new Map(uploads.map((sequence) => [sequence.id, sequence]));
        result.sequences.forEach((sequence) => next.set(sequence.id, sequence));
        uploads = [...next.values()];
        message(slot, `${result.sequences.length} sekuens dibaca dari ${file.name}.`);
        renderUploads();
      }
    }
  } catch (error) {
    message(slot, error.message, true);
    toast(error.message, true);
  } finally {
    setBusy(false);
  }
}

async function run(mode) {
  if (busy) return;
  setBusy(true, 1, 'Memeriksa sekuens…');
  message('upload-message');
  try {
    const sequence_ids = mode === 'preset' ? [...selectedPresetIds] : uploads.map((seq) => seq.id);
    setBusy(true, 2, 'Menyiapkan alignment dan konservasi…');
    let meta = await api('/analyses', { method: 'POST', body: { mode, sequence_ids } });
    while (['pending', 'running'].includes(meta.status)) {
      await new Promise((resolve) => setTimeout(resolve, 450));
      meta = await api(`/analyses/${meta.id}`);
    }
    if (meta.status === 'error') throw new Error(meta.error?.message || 'Analisis gagal.');
    setBusy(true, 3, 'Membuka hasil dan visualisasi…');
    await openAnalysis(meta.id);
    toast('Analisis tersimpan di riwayat.');
    openSection('summary');
  } catch (error) {
    message('upload-message', error.message, true);
    toast(error.message, true);
  } finally {
    setBusy(false);
  }
}

/* ============================== BLAST ============================== */

function blastSegment(text) {
  return text
    .split(/(-+)/)
    .map((part) => (part.startsWith('-') ? el('mark', { class: 'hsp-gap' }, part) : part));
}

function blastDetails(hit) {
  const details = el(
    'details',
    { class: 'disclosure' },
    el('summary', {}, `${hit.accession} · ${hit.hsps.length} HSP`),
    el('p', { class: 'muted' }, hit.definition),
  );
  for (const [index, hsp] of hit.hsps.entries()) {
    const pre = el('pre', { class: 'hsp-text' });
    for (let start = 0; start < hsp.align_len; start += 65) {
      pre.append(
        'Query  ',
        ...blastSegment(hsp.qseq.slice(start, start + 65)),
        '\n       ',
        hsp.midline.slice(start, start + 65),
        '\nHit    ',
        ...blastSegment(hsp.hseq.slice(start, start + 65)),
        '\n\n',
      );
    }
    details.append(
      el(
        'details',
        { open: index === 0 ? '' : null },
        el(
          'summary',
          {},
          `HSP ${index + 1} · Query ${hsp.query_from}–${hsp.query_to} · Hit ${hsp.hit_from}–${hsp.hit_to}`,
        ),
        el(
          'p',
          { class: 'muted' },
          `Kolom gap HSP pada query ${hsp.query_gap_columns.join(', ') || '—'} · pada hit ${hsp.hit_gap_columns.join(', ') || '—'}`,
        ),
        pre,
      ),
    );
  }
  return details;
}

function renderBlast(reset = false) {
  const blast = state.analysis?.blast;
  $('blast-filters').hidden = !blast;
  const box = $('blast-content');
  if (!blast) {
    $('blast-meta').textContent = '';
    box.replaceChildren(
      el('p', { class: 'muted' }, 'Tarik BLAST XML ke panel ini atau gunakan tombol Unggah XML.'),
    );
    return;
  }
  if (reset) {
    $('blast-query').replaceChildren(
      ...blast.queries.map((query, i) => el('option', { value: i }, query.id || `Query ${i + 1}`)),
    );
    $('blast-filter').value = '';
  }
  const query = blast.queries[Number($('blast-query').value)] ?? blast.queries[0];
  const search = $('blast-filter').value.trim().toLowerCase();
  const sort = $('blast-sort').value;
  const hits = query.hits
    .filter((hit) => `${hit.accession} ${hit.organism} ${hit.definition}`.toLowerCase().includes(search))
    .sort((a, b) =>
      sort === 'evalue' ? a.evalue - b.evalue || b.bit_score - a.bit_score : b[sort] - a[sort],
    );
  $('blast-meta').textContent =
    `${blast.version || blast.program} · ${blast.sample ? 'Contoh terhadap lima sekuens TP53' : blast.filename} · ${hits.length} dari ${query.hits.length} hit`;
  const rows = hits
    .slice(0, 250)
    .map((hit) => [
      el('span', { class: 'mono', title: hit.definition }, hit.accession),
      hit.organism,
      el(
        'span',
        { class: 'identity-cell' },
        el(
          'i',
          { class: 'bar', 'aria-hidden': 'true' },
          el('b', { style: `width:${hit.identity_pct * 100}%` }),
        ),
        percent(hit.identity_pct),
      ),
      percent(hit.query_cover),
      hit.evalue.toExponential(2),
      hit.bit_score,
      hit.gaps,
    ]);
  const results = rows.length
    ? el(
        'div',
        { class: 'table-wrap bounded' },
        table(['Aksesi', 'Organisme', 'Identitas HSP', 'Cakupan', 'E-value', 'Bit score', 'Gap'], rows),
      )
    : el('p', { class: 'muted' }, 'Tidak ada hit yang cocok.');
  const drill = el('label', { class: 'field', style: 'margin-top:9px;max-width:360px' }, 'Detail HSP');
  const select = el(
    'select',
    { 'aria-label': 'Pilih hit untuk detail HSP' },
    ...hits.slice(0, 250).map((hit, i) => el('option', { value: i }, `${hit.accession} · ${hit.organism}`)),
  );
  const detail = el('div');
  if (hits.length) {
    drill.append(select);
    detail.append(blastDetails(hits[0]));
    select.addEventListener('change', () => detail.replaceChildren(blastDetails(hits[Number(select.value)])));
  }
  box.replaceChildren(
    results,
    ...(hits.length > 250
      ? [el('p', { class: 'muted' }, '250 hit ditampilkan. Gunakan pencarian untuk mempersempit hasil.')]
      : []),
    ...(hits.length ? [drill, detail] : []),
  );
}

async function uploadBlast(file) {
  if (!file || !state.analysis) return;
  const id = state.analysis.analysis.id;
  message('blast-message', 'Membaca BLAST XML…');
  try {
    const blast = await api(`/analyses/${id}/blast`, { method: 'POST', body: uploadBody(file) });
    if (state.analysis?.analysis.id !== id) return;
    state.analysis.blast = blast;
    message('blast-message', `${file.name} tersimpan dalam analisis.`);
    renderBlast(true);
    openTab('blast');
  } catch (error) {
    message('blast-message', error.message, true);
  }
}

/* ============================== SUMMARY ============================== */

function metricCard(title, value, detail, iconName) {
  return el(
    'div',
    { class: 'metric' },
    el('div', { class: 'm-ico' }, icon(iconName)),
    el('span', {}, title),
    el('b', {}, value),
    detail ? el('small', {}, detail) : null,
  );
}

function renderSummaryPairs(result) {
  const pairs = [];
  result.identity_matrix.forEach((row, a) => {
    row.forEach((pair, b) => {
      if (b > a) pairs.push({ a, b, identity: pair.identity, alignment: pair.identity_alignment });
    });
  });
  pairs.sort((left, right) => (right.identity ?? 0) - (left.identity ?? 0));
  const label = (index) => result.sequences[index]?.label ?? `Sekuens ${index + 1}`;
  const top = pairs[0];
  if (!top) {
    $('summary-pairs').replaceChildren();
    return;
  }
  const openBtn = el(
    'button',
    { type: 'button', class: 'btn-link', style: 'justify-self:start;background:none;border:0;padding:4px 0;color:var(--accent);font:600 .86rem/1.2 inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px' },
    'Buka alignment →',
  );
  openBtn.addEventListener('click', () => openTab('alignment'));
  $('summary-pairs').replaceChildren(
    el(
      'div',
      { class: 'pair-summary' },
      el('div', { class: 'pair-head' }, el('span', {}, `${label(top.a)} ↔ ${label(top.b)}`)),
      el('b', { style: 'font-size:1.35rem;color:var(--accent);line-height:1.1' }, percent(top.identity)),
      el('div', { class: 'pair-track', style: 'height:7px' }, el('i', { class: 'pair-fill', style: `width:${(top.identity ?? 0) * 100}%` })),
      el('small', {}, `Identitas sepanjang pasangan ${percent(top.alignment)}`),
    ),
    openBtn,
  );
}

function renderSummaryDonut(result) {
  const groups = [
    { key: 'identik', label: 'Identik', color: '#55b88b', count: 0 },
    { key: 'variabel', label: 'Bervariasi', color: '#9fb6c9', count: 0 },
    { key: 'gap', label: 'Gap dominan', color: '#e9b32f', count: 0 },
  ];
  for (const column of result.columns) {
    if (column.col_class === 'identical' || column.col_class === 'identical_except_gap') groups[0].count++;
    else if (column.col_class === 'gap' || column.col_class === 'gap_dominant') groups[2].count++;
    else groups[1].count++;
  }
  const total = result.columns.length || 1;
  let offset = 0;
  const stops = groups.map((group) => {
    const start = (offset / total) * 100;
    offset += group.count;
    return `${group.color} ${start.toFixed(2)}% ${((offset / total) * 100).toFixed(2)}%`;
  });
  const donut = $('summary-donut');
  donut.style.background = `conic-gradient(${stops.join(',')})`;
  donut.replaceChildren(
    el('b', {}, el('strong', {}, String(result.columns.length)), 'kolom'),
  );
  $('summary-legend').replaceChildren(
    ...groups.map((group) =>
      el(
        'li',
        {},
        el('i', { style: `background:${group.color}` }),
        el('span', {}, group.label),
        el('b', {}, `${group.count}`),
      ),
    ),
  );
}

function renderSummaryWindows(threshold = 0.8) {
  const columns = state.analysis?.columns ?? [];
  const runs = [];
  let start = null;
  for (const column of columns) {
    const passes = column.identity != null && column.identity >= threshold;
    if (passes && start == null) start = column.col;
    if (!passes && start != null) {
      runs.push([start, column.col - 1]);
      start = null;
    }
  }
  if (start != null) runs.push([start, columns.length]);
  const target = $('summary-windows');
  if (!runs.length) {
    target.replaceChildren(el('p', { class: 'muted' }, 'Tidak ada wilayah yang melampaui ambang ini.'));
    return;
  }
  target.replaceChildren(
    ...runs.slice(0, 8).map(([from, to]) => {
      const chip = el('button', { type: 'button', class: 'chip neutral' }, `Kolom ${from}–${to}`);
      chip.addEventListener('click', () => {
        selectRange([from, to]);
        focusColumn(from, 'summary');
        openTab('conservation');
      });
      return chip;
    }),
    ...(runs.length > 8
      ? [el('span', { class: 'muted' }, `+${runs.length - 8} wilayah lain`)]
      : []),
  );
}

function renderSummaryMatrix(result) {
  $('summary-matrix').replaceChildren(
    table(
      ['Sekuens', ...result.sequences.map((sequence) => sequence.label)],
      result.identity_matrix.map((values, row) => [
        result.sequences[row].label,
        ...values.map((pair) =>
          el(
            'span',
            {
              class: `heat${pair.identity > 0.94 ? ' dark-text' : ''}`,
              style: `--strength:${100 - pair.identity * 74}%`,
              title: `Identitas seluruh kolom pasangan ${percent(pair.identity_alignment)} · Kemiripan ${percent(pair.similarity)}`,
            },
            percent(pair.identity),
          ),
        ),
      ]),
      'matrix',
    ),
  );
}

function renderSummary() {
  const result = state.analysis;
  if (!result) return;
  const { summary, columns } = result;
  const identicalShare = summary.aln_length ? summary.fully_identical_columns / summary.aln_length : 0;
  $('summary-metrics').replaceChildren(
    metricCard('Sekuens', String(summary.n_seq), methodNames[summary.method] || 'Alignment lokal', 'layers'),
    metricCard('Panjang alignment', `${summary.aln_length} kolom`, `${countFormat.format(summary.n_seq * summary.aln_length)} sel`, 'grid'),
    metricCard('Kolom identik', percent(identicalShare), `${summary.fully_identical_columns} kolom penuh`, 'chart'),
    metricCard('Identitas DBD', percent(summary.mean_identity_dbd), 'Domain pengikat DNA', 'activity'),
  );
  renderSummaryPairs(result);
  renderSummaryDonut(result);
  renderSummaryWindows(Number(document.querySelector('[data-summary-threshold][aria-pressed="true"]')?.dataset.summaryThreshold || 0.8));
  renderSummaryMatrix(result);
  $('summary-insights').replaceChildren(
    ...result.insights.map((text) => el('p', { class: 'muted' }, text)),
  );
}

/* ============================== REPORT ============================== */

function renderReportFacts() {
  const result = state.analysis;
  if (!result) return;
  const created = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(result.analysis.created_at),
  );
  $('report-facts').replaceChildren(
    el('div', {}, el('span', {}, 'Metode'), el('b', {}, methodNames[result.summary.method] || result.summary.method)),
    el('div', {}, el('span', {}, 'Sekuens'), el('b', {}, String(result.summary.n_seq))),
    el('div', {}, el('span', {}, 'Kolom alignment'), el('b', {}, String(result.summary.aln_length))),
    el('div', {}, el('span', {}, 'Dibuat'), el('b', {}, created)),
    el('div', {}, el('span', {}, 'BLAST'), el('b', {}, result.blast ? `${result.blast.queries.length} query` : 'Belum diunggah')),
  );
}

function applyAnalysisState() {
  const has = Boolean(state.analysis);
  $('analysis-empty').hidden = has;
  $('analysis-results').hidden = !has;
  $('analysis-intake').hidden = false;
  $('new-analysis').hidden = !(has && !$('page-analysis').hidden);
  $('report-empty').hidden = has;
  $('report-content').hidden = !has;
  $('open-report-btn').hidden = !has || $('page-analysis').hidden;
}

/* ============================== TRIPLET ============================== */

function renderTripletOptions() {
  const { sequences } = state.analysis;
  $('triplet-options').replaceChildren(
    ...sequences.map((seq, index) => {
      const selected = state.selected.includes(index);
      const chip = el(
        'button',
        {
          type: 'button',
          'aria-pressed': selected,
          disabled: !selected && state.selected.length >= 3 ? '' : null,
        },
        seq.label,
      );
      chip.addEventListener('click', () => {
        state.selected = selected
          ? state.selected.filter((item) => item !== index)
          : [...state.selected, index].sort((a, b) => a - b);
        renderTripletOptions();
        $('triplet-options').children[index].focus();
        loadTriplet();
      });
      return chip;
    }),
  );
  events.dispatchEvent(new Event('triplet'));
}

function renderTripletRanks() {
  const ranks = state.analysis.ranking;
  const sequences = state.analysis.sequences;
  $('triplet-ranking').replaceChildren(
    el(
      'p',
      { class: 'muted subcopy' },
      `${countFormat.format(ranks.length)} kombinasi · Skor = rerata identitas pasangan dan fraksi kolom identik bertiga.`,
    ),
    el(
      'div',
      { class: 'table-wrap bounded' },
      table(
        ['Peringkat', 'Spesies / sekuens', 'Identik bertiga', 'Identitas pasangan', 'Skor'],
        ranks.map((item, index) => {
          const use = el(
            'button',
            { type: 'button', class: 'text-button ranking-button' },
            item.indices.map((i) => sequences[i].label).join(' · '),
          );
          use.addEventListener('click', () => {
            state.selected = [...item.indices];
            renderTripletOptions();
            loadTriplet();
          });
          return [
            index + 1,
            use,
            percent(item.identical_fraction),
            percent(item.pair_mean),
            percent(item.score),
          ];
        }),
      ),
    ),
  );
}

function tripletFocus(globalCol, label = String(globalCol)) {
  if (globalCol == null) return label;
  const control = el('button', { type: 'button', class: 'text-button' }, label);
  control.addEventListener('click', () => focusColumn(globalCol, 'triplet'));
  return control;
}

function displayTrio(trio) {
  const sequences = state.analysis.sequences;
  const labels = trio.indices.map((i) => sequences[i].label);
  const closest = trio.closest.map(
    (pair) => `${pair.indices.map((i) => sequences[i].label).join('–')} (${percent(pair.identity)})`,
  );
  const map = el('div', {
    class: 'trio-map',
    'aria-label': 'Peta kesamaan triplet. Pilih segmen untuk melompat ke MSA.',
  });
  for (let i = 0; i < trio.categories.length; ) {
    const category = trio.categories[i];
    let end = i + 1;
    while (trio.categories[end] === category) end++;
    const label = `${categoryNames[category]} · Kolom triplet ${i + 1}–${end}`;
    const global = trio.columns.slice(i, end).find((value) => value != null);
    const part = el('button', {
      type: 'button',
      title: label,
      'aria-label': label,
      style: `--category:${categoryColors[category]};flex-grow:${end - i}`,
      disabled: global == null ? '' : null,
    });
    part.addEventListener('click', () => focusColumn(global, 'triplet'));
    map.append(part);
    i = end;
  }
  const legend = el(
    'div',
    { class: 'legend' },
    ...Object.entries(categoryColors).map(([key, color]) =>
      el('span', {}, el('i', { class: 'swatch', style: `--swatch:${color}` }), categoryNames[key]),
    ),
  );
  const pairs = trio.pairs.map((pair) => [
    pair.indices.map((i) => sequences[i].label).join('–'),
    percent(pair.identity),
    percent(pair.identity_alignment),
    percent(pair.similarity),
    pair.pair_only,
  ]);
  const ranges = trio.ranges.map((range) => [
    tripletFocus(
      range.global_columns.find((value) => value != null),
      `${range.start}–${range.end}`,
    ),
    ...range.residues.map((residue) => residue.join('–')),
  ]);
  const gapRows = trio.gaps.flatMap((item, i) =>
    item.segments.map((gap) => [
      labels[i],
      tripletFocus(
        gap.global_columns.find((value) => value != null),
        `${gap.col_start}–${gap.col_end}`,
      ),
      gap.length,
      gap.after_residue,
      gap.kind,
    ]),
  );
  const differences = trio.differences.map((row) => [
    tripletFocus(row.col, String(row.col ?? '—')),
    ...row.residues.map((letter, i) => `${letter}${row.positions[i] ?? ''}`),
    classNames[row.class],
    row.hotspot ? 'Hotspot' : row.dbd ? 'DBD' : '—',
  ]);
  const details = (title, headers, rows) =>
    el(
      'details',
      { class: 'disclosure trio-details' },
      el('summary', {}, `${title} (${rows.length})`),
      rows.length
        ? el('div', { class: 'table-wrap' }, table(headers, rows))
        : el('p', { class: 'muted' }, 'Tidak ada posisi untuk kategori ini.'),
    );
  $('triplet-body').replaceChildren(
    el(
      'div',
      { class: 'trio-text' },
      el(
        'strong',
        {},
        `${trio.identical_all} / ${trio.length} kolom identik (${percent(trio.identical_fraction)})`,
      ),
      el(
        'div',
        {},
        `Pasangan terdekat: ${closest.join(', ')} · Identitas rata-rata terendah: ${trio.outliers.map((i) => sequences[i].label).join(', ')}.`,
      ),
      el(
        'div',
        {},
        `${trio.shared_gaps.length} kolom gap bersama · ${trio.realigned ? 'Alignment khusus triplet' : 'Subset alignment global'}`,
      ),
    ),
    map,
    legend,
    el(
      'div',
      { class: 'table-wrap space-top' },
      table(
        [
          'Pasangan',
          'Identitas non-gap',
          'Identitas sepanjang pasangan',
          'Kemiripan BLOSUM62',
          'Identik khusus pasangan',
        ],
        pairs,
      ),
    ),
    details('Rentang identik bertiga', ['Kolom triplet', ...labels], ranges),
    details('Segmen gap', ['Sekuens', 'Kolom triplet', 'Panjang', 'Setelah residu', 'Letak'], gapRows),
    details('Posisi berbeda', ['Kolom MSA global', ...labels, 'Status', 'Wilayah'], differences),
  );
}

async function loadTriplet() {
  const token = ++tripletVersion;
  const analysis = state.analysis;
  state.trio = null;
  $('triplet-body').replaceChildren();
  if (state.selected.length !== 3) {
    message('triplet-message', `${state.selected.length} dari 3 sekuens dipilih.`);
    return;
  }
  message('triplet-message', 'Menghitung perbandingan…');
  try {
    const trio = await api(`/analyses/${analysis.analysis.id}/triplet`, {
      method: 'POST',
      body: {
        sequence_ids: state.selected.map((i) => analysis.sequences[i].id),
        realign: $('triplet-realign').checked,
      },
    });
    if (token !== tripletVersion || state.analysis !== analysis) return;
    state.trio = trio;
    message('triplet-message');
    displayTrio(trio);
  } catch (error) {
    if (token === tripletVersion) message('triplet-message', error.message, true);
  }
}

/* ============================== ANALYSIS ============================== */

async function openAnalysis(id) {
  const version = ++requestVersion;
  const result = await api(`/analyses/${id}/result`);
  if (version !== requestVersion) return;
  state.analysis = result;
  state.focus = null;
  state.range = null;
  state.coordinate = 'column';
  state.selected = [0, 1, 2];
  state.trio = null;
  $('triplet-realign').checked = false;
  $('metric').value = result.analysis.params.conservation_metric;
  document.body.classList.add('ready');
  localStorage.setItem('tp53-last-analysis', String(id));
  $('blast-upload').disabled = false;
  message('blast-message');
  message('report-message');
  renderDataset();
  renderBlast(true);
  renderAlignment();
  renderConservation();
  renderStructure();
  renderTripletOptions();
  renderTripletRanks();
  loadTriplet();
  renderSummary();
  renderReportFacts();
  applyAnalysisState();
  $('insights').replaceChildren(...result.insights.map((text) => el('p', {}, text)));
  $('analysis-warnings').replaceChildren(
    ...(result.warnings.length
      ? [el('ul', { class: 'warning-list' }, ...result.warnings.map((text) => el('li', {}, text)))]
      : []),
  );
  $('report-meta').textContent = `${result.analysis.name} · Analisis #${id}`;
  latestId = id;
}

function resetAnalysis() {
  requestVersion++;
  tripletVersion++;
  state.analysis = null;
  state.selected = [];
  latestId = null;
  localStorage.removeItem('tp53-last-analysis');
  document.body.classList.remove('ready');
  $('blast-upload').disabled = true;
  $('triplet-body').replaceChildren();
  $('summary-metrics').replaceChildren();
  $('summary-pairs').replaceChildren();
  $('summary-windows').replaceChildren();
  $('summary-matrix').replaceChildren();
  $('summary-insights').replaceChildren();
  renderDataset();
  applyAnalysisState();
}

/* ============================== HISTORY ============================== */

function historyMeta(row) {
  const date = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(row.created_at),
  );
  return `${date} · ${row.summary ? `${row.summary.n_seq} sekuens · ${row.summary.aln_length} kolom` : row.error?.message || row.status}`;
}

async function goToAnalysis(id) {
  await openAnalysis(id);
  openSection('summary');
}

function historyActions(row) {
  const controls = el('div', { class: 'controls' });
  if (row.status === 'done') {
    const copy = el('button', { type: 'button', class: 'btn sm' }, 'Duplikat');
    copy.addEventListener('click', async () => {
      try {
        const next = await api(`/analyses/${row.id}/duplicate`, { method: 'POST' });
        await goToAnalysis(next.id);
        await renderHistory();
      } catch (error) {
        message('history-message', error.message, true);
      }
    });
    controls.append(copy);
  }
  const remove = el('button', { type: 'button', class: 'btn sm danger' }, 'Hapus');
  remove.addEventListener('click', async () => {
    if (!window.confirm(`Hapus analisis “${row.name}”?`)) return;
    try {
      await api(`/analyses/${row.id}`, { method: 'DELETE' });
      if (state.analysis?.analysis.id === row.id) resetAnalysis();
      await renderHistory();
    } catch (error) {
      message('history-message', error.message, true);
    }
  });
  controls.append(remove);
  return controls;
}

function historyRow(row, compact = false) {
  const open = el(
    'button',
    {
      type: 'button',
      class: 'list-row',
      disabled: row.status !== 'done' ? '' : null,
      title: row.status === 'done' ? 'Buka analisis' : 'Analisis belum selesai',
    },
    el('span', { class: 'l-ico' }, icon('history')),
    el(
      'span',
      {},
      el('strong', {}, row.name),
      el('small', {}, historyMeta(row)),
    ),
    icon('chevron-right'),
  );
  if (row.status === 'done')
    open.addEventListener('click', async () => {
      try {
        await goToAnalysis(row.id);
      } catch (error) {
        message('history-message', error.message, true);
      }
    });
  const li = el('li', { class: 'history-row' });
  li.append(open);
  if (!compact) li.append(historyActions(row));
  return li;
}

async function renderHistory() {
  const list = $('history-list');
  if (!list) return;
  list.replaceChildren(el('li', { class: 'history-empty' }, 'Memuat riwayat…'));
  try {
    const rows = await api('/analyses');
    list.replaceChildren(
      ...(rows.length
        ? rows.map((row) => historyRow(row))
        : [el('li', { class: 'history-empty' }, 'Belum ada analisis tersimpan.')]),
    );
    $('clear-workspace').disabled = false;
    const dataHistory = $('data-history');
    if (dataHistory) {
      dataHistory.replaceChildren(
        ...(rows.length
          ? rows.slice(0, 3).map((row) => historyRow(row, true))
          : [el('p', { class: 'history-empty' }, 'Belum ada analisis tersimpan.')]),
      );
    }
    const done = rows.filter((row) => row.status === 'done');
    const recent = $('start-recent');
    if (recent) {
      recent.hidden = !done.length;
      if (done.length) {
        latestId = latestId ?? done[0].id;
        $('start-recent-meta').textContent = `${done[0].name} · ${historyMeta(done[0])}`;
      }
    }
  } catch (error) {
    list.replaceChildren(el('li', { class: 'history-empty' }, error.message));
  }
}

/* ============================== UTIL ============================== */

function setupFileDrop(id, inputId, handler) {
  const target = $(id);
  target.addEventListener('dragover', (event) => {
    event.preventDefault();
    target.classList.add('dragging');
  });
  target.addEventListener('dragleave', () => target.classList.remove('dragging'));
  target.addEventListener('drop', (event) => {
    event.preventDefault();
    target.classList.remove('dragging');
    handler(event.dataTransfer.files[0]);
  });
  $(inputId).addEventListener('change', (event) => {
    handler(event.target.files[0]);
    event.target.value = '';
  });
}

function setupWorkspaceControls() {
  $('mode-preset').addEventListener('click', () => setInputMode('preset'));
  $('mode-upload').addEventListener('click', () => setInputMode('upload'));
  $('fasta-drop').addEventListener('click', () => $('fasta-file').click());
  $('fasta-drop').addEventListener('keydown', (event) => {
    if (['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      $('fasta-file').click();
    }
  });
  setupFileDrop('fasta-drop', 'fasta-file', uploadFasta);
  setupFileDrop('blast-drop', 'blast-file', uploadBlast);
  $('msa-upload').addEventListener('click', () => $('msa-file').click());
  $('msa-file').addEventListener('change', (event) => {
    uploadFasta(event.target.files[0], true);
    event.target.value = '';
  });
  $('upload-mode').addEventListener('change', syncRunButton);
  $('run-analysis').addEventListener('click', () =>
    run(inputMode === 'preset' ? 'preset' : $('upload-mode').value),
  );
  $('blast-upload').addEventListener('click', () => $('blast-file').click());
  for (const id of ['blast-query', 'blast-sort', 'blast-filter'])
    $(id).addEventListener('input', () => renderBlast());
  $('triplet-realign').addEventListener('change', loadTriplet);
  $('clear-workspace').addEventListener('click', async () => {
    if (!window.confirm('Hapus semua unggahan dan analisis di workspace ini?')) return;
    try {
      await api('/workspace', { method: 'DELETE' });
      uploads = [];
      renderUploads();
      resetAnalysis();
      await renderHistory();
      openPage('start');
    } catch (error) {
      message('history-message', error.message, true);
    }
  });
  for (const button of document.querySelectorAll('[data-export]'))
    button.addEventListener('click', async () => {
      if (!state.analysis) return;
      const { id } = state.analysis.analysis;
      const format = button.dataset.export;
      try {
        saveBlob(
          await api(`/analyses/${id}/export?format=${format}`, { response: 'blob' }),
          `tp53-analisis-${id}.${format}`,
        );
      } catch (error) {
        message('report-message', error.message, true);
      }
    });
  $('report-pdf').addEventListener('click', async () => {
    if (!state.analysis) return;
    const { id } = state.analysis.analysis;
    const button = $('report-pdf');
    button.disabled = true;
    message('report-message', 'Menyusun PDF…');
    try {
      const payload = { realign: Boolean(state.trio?.realigned) };
      if (state.trio)
        payload.sequence_ids = state.trio.indices.map((index) => state.analysis.sequences[index].id);
      if ($('include-snapshot').checked) payload.snapshot = await structureSnapshot();
      saveBlob(
        await api(`/analyses/${id}/report`, { method: 'POST', body: payload, response: 'blob' }),
        `tp53-analisis-${id}.pdf`,
      );
      message('report-message', 'Laporan PDF siap.');
    } catch (error) {
      message('report-message', error.message, true);
    } finally {
      button.disabled = false;
    }
  });
}

async function boot() {
  renderOrbit();
  setupLanding();
  setupRail();
  setupWorkspaceActions();
  setupWorkspaceControls();
  initAlignment();
  initConservation();
  initStructure();
  initHero();
  setBusy(false);
  try {
    [presets, uploads] = await Promise.all([api('/datasets/preset'), api('/datasets/uploads')]);
    selectedPresetIds = new Set(presets.map((sequence) => sequence.id));
    renderPresetSequences();
    renderDataset();
    renderUploads();
  } catch (error) {
    toast(error.message, true);
  }
  await renderHistory();
  const lastId = localStorage.getItem('tp53-last-analysis');
  if (lastId) {
    try {
      await openAnalysis(Number(lastId));
    } catch {
      localStorage.removeItem('tp53-last-analysis');
    }
  }
}

boot().catch((error) => toast(error.message, true));
