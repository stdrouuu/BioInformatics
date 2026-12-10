export const $ = (id) => document.getElementById(id);
export const percent = (value, digits = 1) =>
  value == null ? '—' : value.toLocaleString('en-US', { style: 'percent', maximumFractionDigits: digits });

export function organismCommonName(organism) {
  const commonNames = {
    'Homo sapiens': 'Manusia',
    'Mus musculus': 'Mencit',
    'Rattus norvegicus': 'Tikus',
    'Bos taurus': 'Sapi',
    'Pan troglodytes': 'Simpanse',
    'Canis lupus familiaris': 'Anjing',
    'Macaca mulatta': 'Monyet rhesus',
    'Sus scrofa': 'Babi',
  };
  return Object.hasOwn(commonNames, organism) ? commonNames[organism] : undefined;
}

export function sequenceLabel(sequence) {
  const organism = sequence.organism || sequence.description?.match(/\[([^\]]+)\]/)?.[1];
  return organismCommonName(organism) || sequence.label;
}
export const classNames = {
  identical: 'Identical across all sequences',
  identical_except_gap: 'Identical with gaps',
  conserved_class: 'Conservative substitution',
  variable: 'Non-conservative substitution',
  gap_dominant: 'Gap-dominated',
  gap: 'Gap',
};
export const methodNames = {
  preset: 'Center-star (precomputed)',
  mafft: 'MAFFT',
  center_star: 'Center-star · BLOSUM62',
  uploaded: 'Uploaded MSA',
};

function validWorkspaceId(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export let workspace = validWorkspaceId(localStorage.getItem('tp53-workspace'))
  ? localStorage.getItem('tp53-workspace')
  : crypto.randomUUID();
localStorage.setItem('tp53-workspace', workspace);

export function setWorkspaceId(id) {
  workspace = validWorkspaceId(id) ? id : crypto.randomUUID();
  localStorage.setItem('tp53-workspace', workspace);
  return workspace;
}

export const state = {
  analysis: null,
  focus: null,
  range: null,
  coordinate: 'column',
  hotspots: true,
  selected: [],
  trio: null,
};
export const events = new EventTarget();

export function focusColumn(column, source = '') {
  const length = state.analysis?.columns.length;
  if (!length || !Number.isFinite(Number(column)) || column == null) return;
  const value = Math.min(length, Math.max(1, Math.round(Number(column))));
  state.focus = value;
  events.dispatchEvent(new CustomEvent('focus', { detail: { source, column: value } }));
}

export function selectRange(range) {
  if (String(state.range) === String(range)) return;
  state.range = range;
  events.dispatchEvent(new Event('range'));
}

export function coordinatePositions() {
  const { analysis, coordinate } = state;
  if (coordinate === 'column') return analysis.columns.map((column) => column.col);
  return analysis.positions[Number(coordinate)];
}

export function el(tag, props = {}, ...contents) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value != null) node.setAttribute(key, value);
  }
  node.append(...contents.filter((content) => content != null));
  return node;
}

export function icon(name) {
  const aliases = { close: 'x', trash: 'trash-2', sparkle: 'sparkles', chart: 'chart-no-axes-combined', grid: 'grid-2x2' };
  const node = document.createElement('i');
  node.setAttribute('data-lucide', aliases[name] || name);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

export function refreshIcons(root = document) {
  window.lucide?.createIcons({ root });
}

export function table(headers, rows, className) {
  return el(
    'table',
    { class: className },
    el('thead', {}, el('tr', {}, ...headers.map((item) => el('th', { scope: 'col' }, item)))),
    el(
      'tbody',
      {},
      ...rows.map((row) =>
        el('tr', {}, ...row.map((cell) => el('td', {}, typeof cell === 'number' ? String(cell) : cell))),
      ),
    ),
  );
}

export function message(id, text = '', isError = false) {
  const node = $(id);
  node.hidden = !text;
  node.textContent = text;
  node.classList.toggle('error', isError);
}

let toastTimer;
export function toast(text, isError = false) {
  message('toast', text, isError);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => message('toast'), 4600);
}

export async function api(path, { method = 'GET', body, response = 'json' } = {}) {
  const headers = { 'X-Workspace-Id': workspace };
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const result = await fetch(`/api${path}`, { method, headers, body });
  if (!result.ok) {
    const payload = await result.json().catch(() => null);
    throw new Error(payload?.error?.message || `Permintaan gagal (${result.status}).`);
  }
  return result.status === 204 ? null : result[response]();
}
