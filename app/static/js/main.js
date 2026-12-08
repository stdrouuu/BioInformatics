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
  classNames,
} from './store.js';
import { initAlignment, renderAlignment, speciesName } from './alignment.js';
import { initConservation, renderConservation } from './conservation.js';
import { initHero, initStructure, renderStructure, structureSnapshot } from './structure.js';

let presets = [];
let uploads = [];
let inputMode = 'preset';
let busy = false;
let requestVersion = 0;
let tripletVersion = 0;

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

function openSection(name) {
  $(name).scrollIntoView({ block: 'start' });
  history.replaceState(null, '', `#${name}`);
}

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
  $('run-analysis').disabled =
    busy || (inputMode === 'upload' && (!uploads.length || (standalone && uploads.length < 3)));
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
  for (const key of ['preset', 'upload']) $(`mode-${key}`).setAttribute('aria-pressed', key === mode);
  $('upload-options').hidden = mode === 'preset';
  $('uploads').hidden = mode === 'preset' || !uploads.length;
  syncRunButton();
}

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
  $('dataset-table').previousElementSibling.querySelector('h3').textContent =
    state.analysis && state.analysis.analysis.mode !== 'preset' ? 'Sekuens dalam analisis' : 'Referensi TP53';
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
    const sequence_ids = mode === 'preset' ? [] : uploads.map((seq) => seq.id);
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
    openSection('msa');
  } catch (error) {
    message('upload-message', error.message, true);
    toast(error.message, true);
  } finally {
    setBusy(false);
  }
}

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
    document.querySelector('.stepper a[href="#blast"]').classList.add('step-complete');
  } catch (error) {
    message('blast-message', error.message, true);
  }
}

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
  $('insights').replaceChildren(...result.insights.map((text) => el('p', {}, text)));
  $('analysis-warnings').replaceChildren(
    ...(result.warnings.length
      ? [el('ul', { class: 'warning-list' }, ...result.warnings.map((text) => el('li', {}, text)))]
      : []),
  );
  $('report-meta').textContent = `${result.analysis.name} · Analisis #${id}`;
  document.querySelectorAll('.stepper a').forEach((step) => {
    const done = step.hash !== '#blast' || Boolean(result.blast);
    step.classList.toggle('step-complete', done);
  });
}

function resetAnalysis() {
  requestVersion++;
  tripletVersion++;
  state.analysis = null;
  state.selected = [];
  localStorage.removeItem('tp53-last-analysis');
  document.body.classList.remove('ready');
  document.querySelectorAll('.step-complete').forEach((step) => step.classList.remove('step-complete'));
  $('blast-upload').disabled = true;
  renderDataset();
}

async function renderHistory() {
  const list = $('history-list');
  list.replaceChildren(el('li', { class: 'muted' }, 'Memuat riwayat…'));
  try {
    const historyRows = await api('/analyses');
    list.replaceChildren(
      ...historyRows.map((row) => {
        const open = el(
          'button',
          { class: 'button outline', type: 'button', disabled: row.status !== 'done' ? '' : null },
          'Buka',
        );
        const copy = el(
          'button',
          { class: 'button outline', type: 'button', disabled: row.status !== 'done' ? '' : null },
          'Duplikat',
        );
        const remove = el('button', { class: 'button danger', type: 'button' }, 'Hapus');
        const go = async (id) => {
          await openAnalysis(id);
          $('history-dialog').close();
          openSection('msa');
        };
        open.addEventListener('click', async () => {
          try {
            await go(row.id);
          } catch (error) {
            message('history-message', error.message, true);
          }
        });
        copy.addEventListener('click', async () => {
          try {
            const next = await api(`/analyses/${row.id}/duplicate`, { method: 'POST' });
            await go(next.id);
          } catch (error) {
            message('history-message', error.message, true);
          }
        });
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
        const date = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(
          new Date(row.created_at),
        );
        return el(
          'li',
          {},
          el('strong', {}, row.name),
          el(
            'small',
            {},
            `${date} · ${row.summary ? `${row.summary.n_seq} sekuens` : row.error?.message || row.status}`,
          ),
          el('div', { class: 'controls' }, open, copy, remove),
        );
      }),
    );
    if (!historyRows.length) list.append(el('li', { class: 'muted' }, 'Belum ada analisis tersimpan.'));
    $('clear-workspace').disabled = false;
  } catch (error) {
    list.replaceChildren(el('li', { class: 'muted' }, error.message));
  }
}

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

function setupNav() {
  const sections = [...document.querySelectorAll('.workflow')];
  let frame;
  const update = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const offset = document.querySelector('.topbar').getBoundingClientRect().height + 55;
      const current =
        sections.findLast((section) => section.getBoundingClientRect().top < offset) || sections[0];
      document.querySelectorAll('.nav a').forEach((link) => {
        const active = link.hash === `#${current.id}`;
        link.classList.toggle('active', active);
        if (active) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      });
    });
  };
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update);
  update();
}

function setupTheme() {
  const apply = (theme) => {
    document.documentElement.dataset.theme = theme;
    $('theme').replaceChildren(icon(theme === 'dark' ? 'sun' : 'moon'));
    $('theme').setAttribute('aria-label', theme === 'dark' ? 'Aktifkan mode terang' : 'Aktifkan mode gelap');
    localStorage.setItem('tp53-theme', theme);
    events.dispatchEvent(new Event('theme'));
  };
  apply(localStorage.getItem('tp53-theme') || 'light');
  $('theme').addEventListener('click', () =>
    apply(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'),
  );
}

function setupTour() {
  const steps = [
    ['dataset', 'Mulai dengan lima protein TP53, atau unggah FASTA sendiri.'],
    ['blast', 'Buka hit BLAST dan lihat di mana query dan hit memiliki gap.'],
    ['msa', 'Klik kolom MSA untuk melihat status dan nomor residu tiap sekuens.'],
    ['konservasi', 'Pilih rentang pada grafik agar alignment dan struktur ikut tersorot.'],
    ['laporan', 'Baca kesimpulan atau unduh laporan dan data yang bisa dibuka kembali.'],
  ];
  let step = 0;
  const update = () => {
    const [section, copy] = steps[step];
    $('tour-title').textContent = `Tur analisis · ${step + 1}/${steps.length}`;
    $('tour-copy').textContent = copy;
    $('tour-link').href = `#${section}`;
    $('tour-next').textContent = step === steps.length - 1 ? 'Selesai' : 'Lanjut';
  };
  $('tour-start').addEventListener('click', () => {
    step = 0;
    update();
    $('glossary-dialog').close();
    $('tour-dialog').showModal();
  });
  $('tour-next').addEventListener('click', () => {
    if (++step === steps.length) $('tour-dialog').close();
    else update();
  });
  $('tour-link').addEventListener('click', () => $('tour-dialog').close());
}

async function boot() {
  setupTheme();
  setupNav();
  setupTour();
  initAlignment();
  initConservation();
  initStructure();
  initHero();
  setBusy(false);
  document.querySelectorAll('.demo-button').forEach((button) =>
    button.addEventListener('click', () => {
      setInputMode('preset');
      run('preset');
    }),
  );
  $('mode-preset').addEventListener('click', () => setInputMode('preset'));
  $('mode-upload').addEventListener('click', () => setInputMode('upload'));
  $('hero-upload').addEventListener('click', () => setInputMode('upload'));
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
  $('history-open').addEventListener('click', () => {
    $('history-dialog').showModal();
    message('history-message');
    renderHistory();
  });
  $('glossary-open').addEventListener('click', () => $('glossary-dialog').showModal());
  $('clear-workspace').addEventListener('click', async () => {
    if (!window.confirm('Hapus semua unggahan dan analisis di workspace ini?')) return;
    try {
      await api('/workspace', { method: 'DELETE' });
      uploads = [];
      renderUploads();
      resetAnalysis();
      renderHistory();
    } catch (error) {
      message('history-message', error.message, true);
    }
  });
  for (const button of document.querySelectorAll('[data-export]'))
    button.addEventListener('click', async () => {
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
  try {
    [presets, uploads] = await Promise.all([api('/datasets/preset'), api('/datasets/uploads')]);
    renderDataset();
    renderUploads();
  } catch (error) {
    toast(error.message, true);
  }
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
