import {
  $,
  state,
  events,
  classNames,
  el,
  table,
  focusColumn,
  coordinatePositions,
  percent,
  saveBlob,
  methodNames,
  sequenceLabel,
} from './store.js?v=2';

const chem = [
  ['AVLIMC', '#bde7cd', 'Hydrophobic'],
  ['FWY', '#ded0fc', 'Aromatic'],
  ['STNQ', '#c0e7f2', 'Polar'],
  ['KRH', '#f7c8e0', 'Basic'],
  ['DE', '#fac9bd', 'Acidic'],
  ['G', '#d5e2e3', 'Glycine'],
  ['P', '#fae8a6', 'Proline'],
  ['-', '#f4e9c9', 'Gap'],
];
const clustal = [
  ['AVLIMFW', '#c2d5ff', 'Hydrophobic'],
  ['KR', '#ffc0c8', 'Basic'],
  ['STNQ', '#b5edd1', 'Polar'],
  ['DE', '#e5c3fa', 'Acidic'],
  ['HY', '#a7e7ef', 'H / Y'],
  ['C', '#ffb7d8', 'Cysteine'],
  ['G', '#ffd5ab', 'Glycine'],
  ['P', '#f4ed9c', 'Proline'],
  ['-', '#e2e5ef', 'Gap'],
];
const CELL = 21;
const ROW = 25;

export function speciesLabel(sequence) {
  const organism = sequence.organism || sequence.description?.match(/\[([^\]]+)\]/)?.[1] || null;
  const commonNames = {
    'Homo sapiens': 'Human',
    'Mus musculus': 'Mouse',
    'Rattus norvegicus': 'Rat',
    'Bos taurus': 'Cow',
    'Pan troglodytes': 'Chimpanzee',
    'Canis lupus familiaris': 'Dog',
    'Macaca mulatta': 'Rhesus macaque',
    'Sus scrofa': 'Pig',
  };
  return sequence.label === sequence.accession
    ? commonNames[organism] || sequence.label
    : sequenceLabel(sequence);
}

export function speciesName(sequence) {
  const organism = sequence.organism || sequence.description?.match(/\[([^\]]+)\]/)?.[1] || null;
  const dot = el('span', { class: 'dot', style: `--species:${sequence.color || '#897bc2'}` });
  return el(
    'div',
    { class: 'species' },
    dot,
    el(
      'span',
      { class: 'species-text' },
      el('strong', {}, speciesLabel(sequence)),
      organism ? el('em', {}, organism) : null,
    ),
  );
}

function palette() {
  return $('msa-palette').value === 'clustal' ? clustal : chem;
}

function cellColor(letter, consensus) {
  if ($('msa-palette').value === 'difference' && letter === consensus) return '#f0f1f7';
  return palette().find(([letters]) => letters.includes(letter))?.[1] || '#e1e5f0';
}

function renderLegend() {
  $('aa-legend').replaceChildren(
    ...palette().map(([letters, color, label]) =>
      el('span', { title: letters }, el('i', { class: 'swatch', style: `--swatch:${color}` }), label),
    ),
  );
}

function css(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function paint(canvas, width, offset, scale = window.devicePixelRatio || 1, includeNames = false) {
  const analysis = state.analysis;
  if (!analysis || width < 1) return;
  const height = (analysis.rows.length + 2) * ROW;
  const labelWidth = includeNames ? 135 : 0;
  canvas.width = Math.ceil((width + labelWidth) * scale);
  canvas.height = Math.ceil(height * scale);
  if (!includeNames) {
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.fillStyle = css('--surface', '#fff');
  ctx.fillRect(0, 0, width + labelWidth, height);
  if (includeNames) {
    ctx.fillStyle = css('--soft', '#f4f5fa');
    ctx.fillRect(0, 0, labelWidth, height);
    ctx.fillStyle = css('--ink', '#182035');
    ctx.font = '600 11px Inter, sans-serif';
    ['Column', ...analysis.sequences.map(sequenceLabel), 'Consensus'].forEach((name, i) =>
      ctx.fillText(name, 8, i * ROW + 16, 120),
    );
  }
  ctx.translate(labelWidth, 0);
  const first = Math.floor(offset / CELL);
  const last = Math.min(analysis.columns.length, Math.ceil((offset + width) / CELL));
  const dbd = analysis.annotations.domains.find((domain) => domain.name === 'DBD');
  const hotspots = new Set(state.hotspots ? analysis.annotations.hotspots.map((spot) => spot.col) : []);
  const coords = coordinatePositions();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = first; i < last; i++) {
    const x = i * CELL - offset;
    const stat = analysis.columns[i];
    ctx.fillStyle =
      dbd && stat.col >= dbd.col_start && stat.col <= dbd.col_end
        ? css('--tint', '#eeecff')
        : css('--soft', '#f7f7fc');
    ctx.fillRect(x, 0, CELL, ROW);
    if (coords[i] != null && (coords[i] === 1 || coords[i] % 5 === 0)) {
      ctx.font = '10px Consolas, monospace';
      ctx.fillStyle = css('--muted', '#5f6981');
      ctx.fillText(String(coords[i]), x + CELL / 2, ROW / 2);
    }
    const letters = [...analysis.rows.map((row) => row[i]), stat.consensus];
    ctx.font = 'bold 12px Consolas, monospace';
    letters.forEach((letter, index) => {
      const y = (index + 1) * ROW;
      ctx.fillStyle = cellColor(letter, stat.consensus);
      ctx.fillRect(x + 1, y + 2, CELL - 2, ROW - 4);
      ctx.fillStyle = '#25273e';
      ctx.fillText(letter, x + CELL / 2, y + ROW / 2);
    });
    if (state.range && stat.col >= state.range[0] && stat.col <= state.range[1]) {
      ctx.fillStyle = '#7564ff25';
      ctx.fillRect(x, 0, CELL, height);
    }
    if (hotspots.has(stat.col)) {
      ctx.strokeStyle = '#d13b5f';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(x + 1.5, 1.5, CELL - 3, height - 3);
    }
    if (stat.col === state.focus) {
      ctx.strokeStyle = css('--accent', '#5549dc');
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, 1, CELL - 2, height - 2);
    }
  }
}

let frame;
function requestPaint() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() =>
    paint($('msa-canvas'), $('msa-scroll').clientWidth, $('msa-scroll').scrollLeft),
  );
}

function goto(column) {
  const scroller = $('msa-scroll');
  const left = (column - 1) * CELL;
  if (left < scroller.scrollLeft || left + CELL > scroller.scrollLeft + scroller.clientWidth) {
    scroller.scrollLeft = Math.max(0, left - Math.floor(scroller.clientWidth / 4));
  }
}

function renderLabels() {
  const { analysis } = state;
  if (!analysis) return;
  $('msa-labels').replaceChildren(
    el('div', {}, 'Coordinates'),
    ...analysis.sequences.map((seq, i) =>
      el(
        'div',
        { class: state.selected.includes(i) ? 'chosen' : null, title: sequenceLabel(seq) },
        el('i', { class: 'dot', style: `background:${seq.color || '#897bc2'}` }),
        el('span', {}, sequenceLabel(seq)),
      ),
    ),
    el('div', {}, 'Consensus'),
  );
}

function renderColumn() {
  if (!state.analysis) return;
  const index = (state.focus || 1) - 1;
  const stat = state.analysis.columns[index];
  const parts = state.analysis.sequences.map((sequence, i) => {
    const residue = state.analysis.rows[i][index];
    return `${sequenceLabel(sequence)} ${residue}${state.analysis.positions[i][index] ?? ''}`;
  });
  const spot =
    state.hotspots && state.analysis.annotations.hotspots.find((hotspot) => hotspot.col === stat.col);
  $('column-detail').replaceChildren(
    el('strong', {}, `Column ${stat.col} · ${classNames[stat.col_class]}`),
    el('div', {}, (spot ? [...parts, `Hotspot ${spot.common.join('/')}`] : parts).join(' · ')),
    el(
      'small',
      {},
      `Identity ${percent(stat.identity)} · Gap ${percent(stat.gap_fraction)} · Entropy ${stat.entropy.toFixed(3)}`,
    ),
  );
  $('msa-jump').value = stat.col;
}

function renderGaps() {
  const { analysis } = state;
  const rows = [];
  analysis.gaps.forEach((item, index) => {
    if (!item.segments.length) rows.push([sequenceLabel(analysis.sequences[index]), '—', 0, '—', 'No gaps']);
    for (const gap of item.segments) {
      const jump = el('button', { type: 'button', class: 'text-button' }, `${gap.col_start}–${gap.col_end}`);
      jump.addEventListener('click', () => focusColumn(gap.col_start, 'gap'));
      rows.push([sequenceLabel(analysis.sequences[index]), jump, gap.length, gap.after_residue, gap.kind]);
    }
  });
  $('gaps-content').replaceChildren(
    el(
      'div',
      { class: 'table-wrap bounded' },
      table(['Sequences', 'MSA column', 'Length', 'After residue', 'Gap location'], rows),
    ),
  );
}

function renderTree() {
  const { branches, tips } = state.analysis.tree;
  const longest = Math.max(...tips.map((tip) => tip.x), 0.000001);
  const x = (length) => 12 + (288 * length) / longest;
  const y = (tip) => 17 + 23 * tip;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 450 ${y(tips.length - 1) + 17}`);
  svg.setAttribute('class', 'tree');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'UPGMA dendrogram of aligned sequences');
  branches.forEach(([x1, y1, x2, y2]) => {
    const line = document.createElementNS(svg.namespaceURI, 'line');
    Object.entries({ x1: x(x1), y1: y(y1), x2: x(x2), y2: y(y2) }).forEach(([key, value]) =>
      line.setAttribute(key, value),
    );
    svg.append(line);
  });
  tips.forEach((tip) => {
    const label = document.createElementNS(svg.namespaceURI, 'text');
    label.setAttribute('x', x(tip.x) + 7);
    label.setAttribute('y', y(tip.y) + 4);
    const sequence = state.analysis.sequences.find((item) => item.label === tip.label);
    const name = sequence ? sequenceLabel(sequence) : tip.label;
    label.textContent = name.length > 18 ? name.slice(0, 16) + '…' : name;
    svg.append(label);
  });
  const download = el('button', { type: 'button', class: 'text-button' }, 'Download Newick');
  download.addEventListener('click', () =>
    saveBlob(new Blob([state.analysis.tree.newick], { type: 'text/plain' }), 'tp53-upgma.nwk'),
  );
  $('tree').replaceChildren(svg, download);
}

export function renderAlignment() {
  const { analysis } = state;
  const coords = $('coord-mode');
  coords.replaceChildren(
    el('option', { value: 'column' }, 'Alignment columns'),
    ...analysis.sequences.map((seq, i) => el('option', { value: i }, `Residue · ${sequenceLabel(seq)}`)),
  );
  coords.value = state.coordinate;
  $('msa-jump').max = analysis.columns.length;
  $('msa-track').style.width = `${analysis.columns.length * CELL}px`;
  $('msa-scroll').scrollLeft = 0;
  $('msa-meta').textContent = `${analysis.rows.length} sequences · ${analysis.columns.length} columns · ${methodNames[analysis.summary.method]}`;
  renderLabels();
  renderLegend();
  renderColumn();
  renderGaps();
  renderTree();
  $('matrix').replaceChildren(
    table(
      ['Sequences', ...analysis.sequences.map(sequenceLabel)],
      analysis.identity_matrix.map((values, row) => [
        sequenceLabel(analysis.sequences[row]),
        ...values.map((pair) =>
          el(
            'span',
            {
              class: `heat${pair.identity > 0.94 ? ' dark-text' : ''}`,
              style: `--strength:${225 - pair.identity * 180}%`,
              title: `Identity across all pairwise columns ${percent(pair.identity_alignment)} · Similarity ${percent(pair.similarity)}`,
            },
            percent(pair.identity),
          ),
        ),
      ]),
      'matrix',
    ),
    el('div', { class: 'matrix-legend' }, 'Rendah', el('span', { class: 'matrix-gradient', 'aria-hidden': 'true' }), 'Tinggi'),
  );
  requestPaint();
}

function columnAt(event) {
  return (
    Math.floor(
      ($('msa-scroll').scrollLeft + event.clientX - $('msa-canvas').getBoundingClientRect().left) / CELL,
    ) + 1
  );
}

export function initAlignment() {
  const canvas = $('msa-canvas');
  $('msa-scroll').addEventListener('scroll', requestPaint, { passive: true });
  new ResizeObserver(requestPaint).observe($('msa-scroll'));
  canvas.addEventListener('click', (event) => focusColumn(columnAt(event), 'msa'));
  canvas.addEventListener('pointermove', (event) => {
    const col = columnAt(event);
    const row = Math.floor((event.clientY - canvas.getBoundingClientRect().top) / ROW) - 1;
    const stat = state.analysis?.columns[col - 1];
    const seq = state.analysis?.sequences[row];
    if (stat)
      canvas.setAttribute('title', seq
        ? `${sequenceLabel(seq)}: ${state.analysis.rows[row][col - 1]}${state.analysis.positions[row][col - 1] ?? ''} · Column ${col} · ${classNames[stat.col_class]}`
        : `Column ${col} · ${classNames[stat.col_class]}`);
  });
  canvas.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const target = {
      Home: 1,
      End: state.analysis.columns.length,
      ArrowLeft: (state.focus || 1) - 1,
      ArrowRight: (state.focus || 1) + 1,
    }[event.key];
    focusColumn(target, 'keyboard');
  });
  $('msa-jump').addEventListener('change', (event) => focusColumn(event.target.value, 'jump'));
  $('msa-palette').addEventListener('change', () => {
    renderLegend();
    requestPaint();
  });
  $('coord-mode').addEventListener('change', (event) => {
    state.coordinate = event.target.value;
    events.dispatchEvent(new Event('coordinate'));
  });
  $('msa-png').addEventListener('click', () => {
    const output = document.createElement('canvas');
    const width = Math.min(16_000, state.analysis.columns.length * CELL);
    paint(output, width, width === 16_000 ? $('msa-scroll').scrollLeft : 0, 1, true);
    output.toBlob((blob) => {
      if (blob) saveBlob(blob, 'tp53-alignment.png');
    });
  });
  events.addEventListener('focus', ({ detail }) => {
    if (detail.source !== 'msa') goto(detail.column);
    renderColumn();
    requestPaint();
  });
  events.addEventListener('range', () => {
    if (state.range) goto(state.range[0]);
    requestPaint();
  });
  events.addEventListener('triplet', renderLabels);
  for (const event of ['coordinate', 'theme', 'layers']) events.addEventListener(event, requestPaint);
  events.addEventListener('layers', renderColumn);
}
