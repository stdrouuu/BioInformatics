export const $ = (id) => document.getElementById(id);
export const percent = (value, digits = 1) =>
  value == null ? '—' : `${(value * 100).toLocaleString('id-ID', { maximumFractionDigits: digits })}%`;
export const classNames = {
  identical: 'Identik di semua sekuens',
  identical_except_gap: 'Identik, dengan gap',
  conserved_class: 'Substitusi konservatif',
  variable: 'Substitusi non-konservatif',
  gap_dominant: 'Didominasi gap',
  gap: 'Gap',
};
export const methodNames = {
  preset: 'FAMSA (prakomputasi)',
  mafft: 'MAFFT',
  center_star: 'Center-star · BLOSUM62',
  uploaded: 'MSA unggahan',
};

export let workspace = localStorage.getItem('tp53-workspace');
if (!workspace) {
  workspace = crypto.randomUUID();
  localStorage.setItem('tp53-workspace', workspace);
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
    if (value != null) node.setAttribute(key, String(value));
  }
  node.append(...contents.filter((content) => content != null));
  return node;
}

export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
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

export function saveBlob(data, filename) {
  const url = data instanceof Blob ? URL.createObjectURL(data) : data;
  const link = el('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  if (data instanceof Blob) setTimeout(() => URL.revokeObjectURL(url), 500);
}
