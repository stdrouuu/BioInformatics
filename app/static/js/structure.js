import { $, api, state, events, el, focusColumn, percent, saveBlob, toast } from './store.js?v=2';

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
    $('structure-selection').textContent = 'Rerun the analysis to include sequences outside the current alignment.';
  } else if (!rows.length) {
    $('structure-selection').textContent = 'Select sequences to preview their conservation.';
    previewIdentity = new Map();
  } else if (rows.length === analysis.rows.length) {
    $('structure-selection').textContent = `Conservation from ${rows.length} aligned sequences.`;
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
    $('structure-selection').textContent = `Conservation preview for ${rows.length} selected sequences.`;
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
  const parts = [`Residue ${residue}`];
  if (mark) parts.push(`Column ${mark.col} · Identity ${percent(residueIdentity(mark))}`);
  if (mark?.is_hotspot && state.hotspots) parts.push('Cancer hotspot');
  if (!model?.selectedAtoms({ chain: structure?.chain, resi: residue, atom: 'CA' }).length) {
    parts.push('Outside model coordinates');
  }
  return parts.join(' · ');
}

function focusStyle() {
  if (!viewer || !model || !structure || !state.analysis) return;
  viewer.removeAllLabels();
  const mark = state.focus ? state.analysis.columns[state.focus - 1] : null;
  if (mark?.human_pos) {
    $('structure-info').textContent = description(mark.human_pos);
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
    $('structure-info').textContent = `Column ${state.focus} · Gap in the human reference`;
  } else if (state.range) {
    $('structure-info').textContent = `Column range ${state.range.join('–')}`;
  } else {
    $('structure-info').textContent = structure.label;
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
  rendering?.catch?.(() => toast('Unable to draw the structure surface.', true));
  const legend = $('model-legend');
  if (mode === 'conservation') {
    legend.replaceChildren(
      el('div', { class: 'model-scale' }),
      el('div', { class: 'between' }, el('span', {}, '≤ 60% identity'), el('span', {}, '100%')),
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
  $('structure-message').textContent = 'Loading structure…';
  try {
    if (!window.$3Dmol) throw new Error('The visualization library is unavailable.');
    const raw = await loadCoordinates(selected.name);
    if (revision !== token || !state.analysis) return;
    viewer ||= window.$3Dmol.createViewer($('structure-screen'), {
      backgroundColor: '#071219',
      antialias: true,
    });
    if (!viewer) throw new Error('WebGL is unavailable in this browser.');
    viewer.clear();
    structure = selected;
    model = viewer.addModel(raw, structure.format);
    const protein = { chain: structure.chain, hetflag: false };
    model.setClickable(protein, true, (atom) => {
      const mark = state.analysis?.annotations.structure_map[atom.resi];
      if (mark) focusColumn(mark.col, '3d');
      else $('structure-info').textContent = description(atom.resi);
    });
    model.setHoverable(
      protein,
      true,
      (atom) => {
        $('structure-info').textContent = description(atom.resi);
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
    $('structure-message').textContent = structure.kind === 'experimental'
      ? 'Experimental structure · Chain B and DNA'
      : 'Predicted model · AlphaFold DB';
    styleStructure();
  } catch (error) {
    $('structure-message').textContent = `Unable to load the structure. ${error.message}`;
  }
}

export async function renderStructure() {
  previewIdentity = null;
  $('structure-selection').textContent = `Conservation from ${state.analysis.summary.n_seq} aligned sequences.`;
  try {
    if (!structures.length) {
      structures = await api('/structures');
      structures.sort((a, b) => Number(b.kind === 'alphafold') - Number(a.kind === 'alphafold'));
      $('structure-choice').replaceChildren(
        ...structures.map((item) => el('option', { value: item.name }, item.label)),
      );
    }
    if (model && structure?.name === $('structure-choice').value) styleStructure();
    else await loadStructure();
  } catch (error) {
    $('structure-message').textContent = error.message;
  }
}

export async function structureSnapshot() {
  if (!viewer || !model) throw new Error('The 3D structure is not ready for a snapshot.');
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
      saveBlob(await structureSnapshot(), 'tp53-structure.png');
    } catch (error) {
      toast(error.message, true);
    }
  });
}
