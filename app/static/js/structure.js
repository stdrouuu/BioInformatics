import { serverCopy, copy, joinCopy, setCopy } from './i18n.js';
import { $, api, state, events, el, focusColumn, percent, saveBlob, toast } from './store.js';

const structureData = new Map();
const domainColors = {
  TAD: '#72b5ed',
  DBD: '#aa8cf4',
  'Proline-rich': '#74c9ab',
  NLS: '#e9c878',
  TET: '#ee8cad',
  'C-terminal': '#9eb8d8',
};
let structures = [];
let viewer;
let structure;
let model;
let revision = 0;
let rendering;
let initialView;
let previewIdentity;
const conservationScale = [
  [0.6, [50, 101, 180]],
  [0.8, [123, 205, 226]],
  [0.95, [255, 204, 130]],
  [1, [236, 106, 130]],
];

function residueIdentity(mark) {
  return previewIdentity ? previewIdentity.get(mark.col) : mark.identity;
}

export function updateStructureSelection(sequenceIds) {
  const analysis = state.analysis;
  if (!analysis) return;
  const selected = new Set(sequenceIds);
  const rows = analysis.rows.filter((_, index) => selected.has(analysis.sequences[index].id));
  previewIdentity = null;
  if (rows.length !== selected.size) {
    setCopy($('structure-selection'), copy('Jalankan ulang untuk memasukkan sekuens yang belum ada di alignment.'));
  } else if (!rows.length) {
    setCopy($('structure-selection'), copy('Centang sekuens untuk melihat konservasi pilihan.'));
    previewIdentity = new Map();
  } else if (rows.length === analysis.rows.length) {
    setCopy($('structure-selection'), copy('Konservasi dari {0} sekuens dalam alignment.', rows.length));
  } else {
    previewIdentity = new Map();
    for (const { col } of analysis.columns) {
      const counts = new Map();
      let mostFrequent = 0;
      for (const row of rows) {
        const residue = row[col - 1];
        if (residue === '-') continue;
        const count = (counts.get(residue) ?? 0) + 1;
        counts.set(residue, count);
        mostFrequent = Math.max(mostFrequent, count);
      }
      previewIdentity.set(col, mostFrequent / rows.length);
    }
    setCopy($('structure-selection'), copy('Pratinjau konservasi dari {0} sekuens yang dicentang.', rows.length));
  }
  if (rows.length === selected.size) $('structure-color').value = 'conservation';
  styleStructure();
}

function loadCoordinates(name) {
  if (!structureData.has(name)) {
    structureData.set(
      name,
      api(`/structures/${name}`, { response: 'text' }).catch((error) => {
        structureData.delete(name);
        throw error;
      }),
    );
  }
  return structureData.get(name);
}

export async function initHero() {
  const target = $('hero-model');
  if (!window.$3Dmol || !target) return;
  try {
    const raw = await loadCoordinates('1TUP');
    const hero = window.$3Dmol.createViewer(target, {
      backgroundColor: '#11182b',
      backgroundAlpha: 0,
      antialias: true,
    });
    hero.addModel(raw, 'pdb');
    hero.setStyle({}, {});
    hero.setStyle({ chain: 'B' }, { cartoon: { color: '#a183f5', thickness: 0.4 } });
    hero.zoomTo({ chain: 'B', hetflag: false });
    hero.rotate(23, 'y');
    hero.rotate(-17, 'x');
    hero.zoom(1.12);
    hero.render();
    new ResizeObserver(() => {
      hero.resize();
      hero.render();
    }).observe(target);
  } catch {
    target.setAttribute('data-renderer', 'unavailable');
  }
}

function identityColor(value) {
  if (value == null) return '#8d97aa';
  const score = Math.max(0.6, Math.min(1, value));
  const upper = conservationScale.findIndex(([threshold], i) => i > 0 && score <= threshold);
  const [start, low] = conservationScale[upper - 1];
  const [end, high] = conservationScale[upper];
  const fraction = (score - start) / (end - start);
  const rgb = low.map((channel, i) =>
    Math.round(channel + (high[i] - channel) * fraction)
      .toString(16)
      .padStart(2, '0'),
  );
  return `#${rgb.join('')}`;
}

function description(residue) {
  const mark = state.analysis?.annotations.structure_map[residue];
  const parts = [copy('Residu {0}', residue)];
  if (mark) parts.push(copy('Kolom {0} · Identitas {1}', mark.col, percent(residueIdentity(mark))));
  if (mark?.is_hotspot && state.hotspots) parts.push(copy('Hotspot kanker'));
  if (!model?.selectedAtoms({ chain: structure?.chain, resi: residue, atom: 'CA' }).length) {
    parts.push(copy('Di luar koordinat model'));
  }
  return joinCopy(parts, ' · ');
}

function focusStyle() {
  if (!viewer || !model || !structure || !state.analysis) return;
  viewer.removeAllLabels();
  const mark = state.focus ? state.analysis.columns[state.focus - 1] : null;
  if (mark?.human_pos) {
    setCopy($('structure-info'), description(mark.human_pos));
    const atoms = model.selectedAtoms({ chain: structure.chain, resi: mark.human_pos, atom: 'CA' });
    if (atoms.length)
      viewer.addLabel(`${atoms[0].resn} ${mark.human_pos}`, {
        position: atoms[0],
        backgroundColor: '#efeaff',
        fontColor: '#28223c',
        fontSize: 12,
        inFront: true,
      });
  } else if (state.focus) {
    setCopy($('structure-info'), copy('Kolom {0} · Gap pada acuan manusia', state.focus));
  } else if (state.range) {
    setCopy($('structure-info'), copy('Rentang kolom {0}', state.range.join('–')));
  } else {
    setCopy($('structure-info'), copy(structure.label));
  }
  viewer.render();
}

function styleStructure() {
  if (!structure || !viewer || !model || !state.analysis) return;
  const mode = $('structure-color').value;
  const style = $('structure-style').value;
  const lookup = state.analysis.annotations.structure_map;
  const colorfunc = (atom) => {
    const mark = lookup[atom.resi];
    if (state.range && mark && mark.col >= state.range[0] && mark.col <= state.range[1]) return '#f3c978';
    if (mode === 'domain') return domainColors[mark?.domain] || '#919cb8';
    if (mode === 'plddt')
      return atom.b > 90 ? '#4576e9' : atom.b > 70 ? '#69b4ec' : atom.b > 50 ? '#f6d867' : '#e18b46';
    return identityColor(mark ? residueIdentity(mark) : null);
  };
  viewer.removeAllSurfaces();
  model.setStyle({}, {});
  const protein = { chain: structure.chain, hetflag: false };
  model.setColorByFunction(protein, (atom) => Number.parseInt(colorfunc(atom).slice(1), 16));
  if (style === 'surface') {
    model.setStyle(protein, { cartoon: {} });
    rendering = viewer.addSurface(window.$3Dmol.SurfaceType.VDW, { opacity: 0.78 }, protein);
  } else {
    rendering = null;
    model.setStyle(protein, { [style]: { radius: 0.19 } });
  }
  const dna = $('dna-toggle').checked ? structure.dna_chains : [];
  if (dna.length) model.setStyle({ chain: dna }, { stick: { color: '#b7a8f7', radius: 0.16 } });
  const spots = state.hotspots ? state.analysis.annotations.hotspots.map((spot) => spot.pos) : [];
  if (spots.length)
    model.setStyle(
      { chain: structure.chain, resi: spots, atom: 'CA' },
      { sphere: { color: '#ff587d', radius: 1.42 } },
      true,
    );
  rendering?.catch?.(() => toast(copy('Permukaan struktur tidak dapat digambar.'), true));
  const legend = $('model-legend');
  if (mode === 'conservation') {
    legend.replaceChildren(
      el('div', { class: 'model-scale' }),
      el('div', { class: 'between' }, el('span', {}, copy('≤ 60% identitas')), el('span', {}, '100%')),
    );
  } else {
    const keys =
      mode === 'domain'
        ? domainColors
        : { '≤ 50': '#e18b46', '51–70': '#f6d867', '71–90': '#69b4ec', '> 90': '#4576e9' };
    legend.replaceChildren(
      el(
        'div',
        { class: 'legend' },
        ...Object.entries(keys).map(([key, color]) =>
          el('span', {}, el('i', { class: 'swatch', style: `--swatch:${color}` }), key),
        ),
      ),
    );
  }
  focusStyle();
}

async function loadStructure() {
  if (!state.analysis || !structures.length) return;
  const token = ++revision;
  const selected = structures.find((item) => item.name === $('structure-choice').value) || structures[0];
  setCopy($('structure-message'), copy('Memuat struktur…'));
  try {
    if (!window.$3Dmol) throw new Error('Pustaka visualisasi tidak tersedia.');
    const raw = await loadCoordinates(selected.name);
    if (revision !== token || !state.analysis) return;
    viewer ||= window.$3Dmol.createViewer($('structure-screen'), {
      backgroundColor: '#071219',
      antialias: true,
    });
    if (!viewer) throw new Error('WebGL tidak tersedia di browser ini.');
    viewer.clear();
    structure = selected;
    model = viewer.addModel(raw, structure.format);
    const protein = { chain: structure.chain, hetflag: false };
    model.setClickable(protein, true, (atom) => {
      const mark = state.analysis?.annotations.structure_map[atom.resi];
      if (mark) focusColumn(mark.col, '3d');
      else setCopy($('structure-info'), description(atom.resi));
    });
    model.setHoverable(
      protein,
      true,
      (atom) => {
        setCopy($('structure-info'), description(atom.resi));
      },
      focusStyle,
    );
    $('structure-source').href = structure.citation;
    $('dna-toggle-label').hidden = !structure.dna_chains.length;
    $('structure-color').querySelector('option[value="plddt"]').disabled = structure.kind !== 'alphafold';
    if (structure.kind !== 'alphafold' && $('structure-color').value === 'plddt')
      $('structure-color').value = 'conservation';
    viewer.zoomTo({ chain: [structure.chain, ...structure.dna_chains] });
    if (structure.kind === 'experimental') viewer.zoom(1.14);
    initialView = viewer.getView();
    setCopy($('structure-message'), structure.kind === 'experimental'
        ? copy('Struktur eksperimental · Rantai B dan DNA')
        : copy('Model prediksi · AlphaFold DB'));
    styleStructure();
  } catch (error) {
    setCopy($('structure-message'), copy('Struktur gagal dimuat. {0}', serverCopy(error.message)));
  }
}

export async function renderStructure() {
  previewIdentity = null;
  setCopy($('structure-selection'), copy('Konservasi dari {0} sekuens dalam alignment.', state.analysis.summary.n_seq));
  try {
    if (!structures.length) {
      structures = await api('/structures');
      structures.sort((a, b) => Number(b.kind === 'alphafold') - Number(a.kind === 'alphafold'));
      $('structure-choice').replaceChildren(
        ...structures.map((item) => el('option', { value: item.name }, copy(item.label))),
      );
    }
    if (model && structure?.name === $('structure-choice').value) styleStructure();
    else await loadStructure();
  } catch (error) {
    setCopy($('structure-message'), serverCopy(error.message));
  }
}

export async function structureSnapshot() {
  if (!viewer || !model) throw new Error('Struktur 3D belum siap untuk snapshot.');
  await rendering;
  viewer.render();
  return viewer.pngURI();
}

export function initStructure() {
  $('structure-choice').addEventListener('change', loadStructure);
  for (const id of ['structure-color', 'structure-style', 'dna-toggle'])
    $(id).addEventListener('change', styleStructure);
  for (const name of ['range', 'layers']) events.addEventListener(name, styleStructure);
  events.addEventListener('focus', focusStyle);
  new ResizeObserver(() => {
    if (viewer && model) {
      viewer.resize();
      viewer.render();
    }
  }).observe($('structure-screen'));
  $('structure-reset').addEventListener('click', () => {
    if (viewer && initialView) {
      viewer.setView(initialView);
      viewer.render();
    }
  });
  $('structure-png').addEventListener('click', async () => {
    try {
      saveBlob(await structureSnapshot(), 'tp53-struktur.png');
    } catch (error) {
      toast(serverCopy(error.message), true);
    }
  });
}
