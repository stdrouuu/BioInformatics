import { serverCopy, copy, translate, languageEvents } from './i18n.js';
import {
  $,
  api,
  state,
  events,
  el,
  table,
  percent,
  sequenceLabel,
  focusColumn,
  selectRange,
  coordinatePositions,
  toast,
} from './store.js';

let data;
let revision = 0;
let plotInitialized = false;
let plotted;

const colors = { line: '#7760f4', gap: '#e48932', spot: '#db4163', DBD: '#a999f63d', other: '#75a8e626' };

function theme(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function metricCard(title, number) {
  return el('div', { class: 'metric' }, el('span', {}, title), el('strong', {}, number));
}

function renderHotspots() {
  const analysis = state.analysis;
  if (!analysis) return;
  const { hotspots } = analysis.annotations;
  const target = $('hotspots');
  if (!hotspots.length) {
    target.replaceChildren(
      el('p', { class: 'muted' }, copy('Referensi P04637 diperlukan untuk memetakan hotspot.')),
    );
    return;
  }
  const rows = hotspots.map((spot) => {
    const button = el('button', { type: 'button', class: 'text-button hotspot' }, `${spot.ref}${spot.pos}`);
    button.addEventListener('click', () => focusColumn(spot.col, 'hotspot'));
    return [
      button,
      spot.common.join(' / '),
      copy(spot.type),
      spot.col,
      ...spot.residues.map((residue) => (residue.annotated ? `${residue.letter}${residue.pos ?? ''}` : '—')),
      spot.identical ? copy('Identik') : copy('Bervariasi'),
    ];
  });
  target.replaceChildren(
    table(
      [
        'Hotspot',
        copy('Varian manusia'),
        copy('Kategori'),
        copy('Kolom'),
        ...analysis.sequences.map(sequenceLabel),
        'Status',
      ],
      rows,
    ),
  );
}

function rangePositions(positions, lower, upper) {
  const selected = [];
  positions.forEach((value, i) => {
    if (value != null && value >= lower - 0.49 && value <= upper + 0.49) selected.push(i + 1);
  });
  if (selected.length === positions.filter((value) => value != null).length) return null;
  return selected.length ? [selected[0], selected.at(-1)] : null;
}

function currentAxisRange(positions) {
  if (state.range) {
    const span = positions.slice(state.range[0] - 1, state.range[1]).filter((value) => value != null);
    if (span.length) return [span[0] - 0.45, span.at(-1) + 0.45];
  }
  return null;
}

function domainShapes(positions) {
  const shapes = [];
  const annotations = [];
  for (const domain of state.analysis.annotations.domains) {
    if (domain.name !== 'DBD' && !$('other-domains').checked) continue;
    const span = positions.slice(domain.col_start - 1, domain.col_end).filter((value) => value != null);
    if (!span.length) continue;
    shapes.push({
      type: 'rect',
      layer: 'below',
      xref: 'x',
      yref: 'paper',
      x0: span[0] - 0.4,
      x1: span.at(-1) + 0.4,
      y0: 0,
      y1: 1,
      line: { width: 0 },
      fillcolor: colors[domain.name] || colors.other,
    });
    annotations.push({
      x: (span[0] + span.at(-1)) / 2,
      y: 0.82,
      xref: 'x',
      yref: 'paper',
      text: domain.name,
      showarrow: false,
      font: { color: theme('--accent-text'), size: 11 },
      captureevents: false,
    });
  }
  if (state.focus && positions[state.focus - 1] != null) {
    const coordinate = positions[state.focus - 1];
    shapes.push({
      type: 'line',
      xref: 'x',
      yref: 'paper',
      x0: coordinate,
      x1: coordinate,
      y0: 0,
      y1: 1,
      line: { color: theme('--accent-text'), width: 1.3, dash: 'dot' },
    });
  }
  return { shapes, annotations };
}

async function plot() {
  if (!state.analysis || !window.Plotly || !data) return;
  const analysisId = state.analysis.analysis.id;
  const chart = $('chart');
  const positions = coordinatePositions();
  const indices = positions.map((position, i) => (position == null ? null : i)).filter((i) => i !== null);
  const x = indices.map((i) => positions[i]);
  const metric = $('metric').selectedOptions[0].textContent;
  const columnLabel = translate(copy('Kolom'));
  const windowSize = Number($('smoothing').value);
  const threshold = Number($('threshold').value) / 100;
  const points = indices.map((i) => i + 1);
  const conservation = indices.map((i) => (data[i] >= threshold ? data[i] * 100 : null));
  const traces = [
    {
      x,
      y: conservation,
      customdata: points,
      mode: 'lines',
      name: metric,
      type: 'scatter',
      line: { color: colors.line, width: 2 },
      hovertemplate: `${metric} %{y:.1f}%<br>${columnLabel} %{customdata}<extra></extra>`,
    },
    {
      x,
      y: indices.map((i) => state.analysis.columns[i].gap_fraction * 100),
      customdata: points,
      mode: 'lines',
      name: translate(copy('Fraksi gap')),
      type: 'scatter',
      line: { color: colors.gap, width: 1.3 },
      hovertemplate: `Gap %{y:.1f}%<br>${columnLabel} %{customdata}<extra></extra>`,
    },
  ];
  const spots = state.analysis.annotations.hotspots.filter((spot) => positions[spot.col - 1] != null);
  if (state.hotspots && spots.length)
    traces.push({
      x: spots.map((spot) => positions[spot.col - 1]),
      y: spots.map((spot) => data[spot.col - 1] * 100),
      customdata: spots.map((spot) => spot.col),
      text: spots.map((spot) => `${spot.common.join(' / ')} · ${translate(copy(spot.type))}`),
      name: translate(copy('Hotspot kanker')),
      mode: 'markers',
      type: 'scatter',
      marker: { size: 8, color: colors.spot, line: { width: 1.2, color: 'white' } },
      hovertemplate: `%{text}<br>${columnLabel} %{customdata}<extra></extra>`,
    });
  const axis = {
    title: { text: translate(copy(state.coordinate === 'column' ? 'Kolom alignment' : 'Nomor residu')), standoff: 6 },
    linecolor: theme('--chart-grid'),
    gridcolor: theme('--chart-grid'),
    rangeslider: {
      visible: true,
      thickness: 0.08,
      bgcolor: theme('--soft'),
      bordercolor: theme('--chart-grid'),
    },
  };
  const range = currentAxisRange(positions);
  if (range) axis.range = range;
  else axis.autorange = true;
  const layout = {
    xaxis: axis,
    yaxis: {
      range: [-5, 107],
      fixedrange: true,
      ticksuffix: '%',
      gridcolor: theme('--chart-grid'),
      zerolinecolor: theme('--chart-grid'),
    },
    uirevision: `${analysisId}/${state.coordinate}`,
    datarevision: `${windowSize}/${threshold}/${state.hotspots}`,
    paper_bgcolor: 'transparent',
    plot_bgcolor: theme('--surface'),
    dragmode: 'zoom',
    hovermode: 'closest',
    margin: { t: 34, r: 16, b: 52, l: 45 },
    font: { family: 'Inter, sans-serif', size: 11, color: theme('--muted') },
    legend: { orientation: 'h', x: 0, y: 1.12, font: { size: 10 } },
    ...domainShapes(positions),
  };
  plotted = window.Plotly.react(chart, traces, layout, {
    responsive: true,
    displaylogo: false,
    modeBarButtonsToRemove: ['pan2d', 'autoScale2d', 'zoomIn2d', 'zoomOut2d', 'select2d', 'lasso2d'],
  });
  await plotted;
  if (plotInitialized) return;
  plotInitialized = true;
  chart.on('plotly_click', ({ points }) => focusColumn(points[0]?.customdata, 'chart'));
  chart.on('plotly_relayout', (change) => {
    if (change['xaxis.autorange']) return selectRange(null);
    const span = change['xaxis.range'] || [change['xaxis.range[0]'], change['xaxis.range[1]']];
    if (span.every(Number.isFinite)) selectRange(rangePositions(coordinatePositions(), ...span));
  });
}

function drawChart() {
  plot().catch((error) => toast(copy('Grafik tidak dapat digambar. {0}', serverCopy(error.message)), true));
}

async function loadMetric() {
  if (!state.analysis) return;
  const version = ++revision;
  const { id } = state.analysis.analysis;
  const metric = $('metric').value;
  const windowSize = $('smoothing').value;
  try {
    const result = await api(`/analyses/${id}/conservation?window=${windowSize}&metric=${metric}`);
    if (revision !== version || state.analysis?.analysis.id !== id) return;
    data = result.values;
    drawChart();
  } catch (error) {
    toast(serverCopy(error.message), true);
  }
}

export function renderConservation() {
  const summary = state.analysis.summary;
  $('conservation-stats').replaceChildren(
    metricCard(copy('Kolom identik'), `${summary.fully_identical_columns} / ${summary.aln_length}`),
    metricCard(copy('Identitas di DBD'), percent(summary.mean_identity_dbd)),
    metricCard(copy('Identitas di luar DBD'), percent(summary.mean_identity_other)),
  );
  renderHotspots();
  loadMetric();
}

export function initConservation() {
  languageEvents.addEventListener('change', drawChart);
  $('metric').addEventListener('change', loadMetric);
  $('smoothing').addEventListener('change', loadMetric);
  $('threshold').addEventListener('input', (event) => {
    $('threshold-value').value = `${event.target.value}%`;
    drawChart();
  });
  $('other-domains').addEventListener('change', drawChart);
  $('hotspot-toggle').addEventListener('change', (event) => {
    state.hotspots = event.target.checked;
    events.dispatchEvent(new Event('layers'));
  });
  $('chart-reset').addEventListener('click', () => {
    selectRange(null);
    if (plotInitialized) window.Plotly.relayout($('chart'), { 'xaxis.autorange': true });
  });
  for (const name of ['coordinate', 'theme', 'layers']) events.addEventListener(name, drawChart);
  events.addEventListener('focus', () => {
    if (plotted)
      plotted
        .then(() => {
          if (state.analysis && plotInitialized)
            return window.Plotly.relayout($('chart'), domainShapes(coordinatePositions()));
        })
        .catch((error) => toast(serverCopy(error.message), true));
  });
}
