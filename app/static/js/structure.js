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
  const low = [128, 184, 237];
  const high = [238, 98, 132];
  const rgb = low.map((channel, i) =>
    Math.round(channel + (high[i] - channel) * value)
      .toString(16)
      .padStart(2, '0'),
  );
  return `#${rgb.join('')}`;
}

function description(residue) {
  const mark = state.analysis?.annotations.structure_map[residue];
  const hotspot = mark?.is_hotspot && state.hotspots ? ' · Hotspot kanker' : '';
  const modelled = model?.selectedAtoms({ chain: structure?.chain, resi: residue, atom: 'CA' }).length;
  return `Residu ${residue}${mark ? ` · Kolom ${mark.col} · Identitas ${percent(mark.identity)}${hotspot}` : ''}${modelled ? '' : ' · Di luar koordinat model'}`;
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
    $('structure-info').textContent = `Kolom ${state.focus} · Gap pada acuan manusia`;
  } else if (state.range) {
    $('structure-info').textContent = `Rentang kolom ${state.range.join('–')}`;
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
    return identityColor(mark?.identity);
  };
  viewer.removeAllSurfaces();
  model.setStyle({}, {});
  const protein = { chain: structure.chain, hetflag: false };
  if (style === 'surface') {
    model.setStyle(protein, { cartoon: { colorfunc } });
    rendering = viewer.addSurface(window.$3Dmol.SurfaceType.VDW, { opacity: 0.78, colorfunc }, protein);
  } else {
    rendering = null;
    model.setStyle(protein, { [style]: { colorfunc, radius: 0.19 } });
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
  rendering?.catch?.(() => toast('Permukaan struktur tidak dapat digambar.', true));
  const legend = $('model-legend');
  if (mode === 'conservation') {
    legend.replaceChildren(
      el('div', { class: 'model-scale' }),
      el('div', { class: 'between' }, el('span', {}, '0% identitas'), el('span', {}, '100%')),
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
  $('structure-message').textContent = 'Memuat struktur…';
  try {
    if (!window.$3Dmol) throw new Error('Pustaka visualisasi tidak tersedia.');
    const raw = await loadCoordinates(selected.name);
    if (revision !== token || !state.analysis) return;
    viewer ||= window.$3Dmol.createViewer($('structure-screen'), {
      backgroundColor: '#141b31',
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
    $('structure-message').textContent =
      structure.kind === 'experimental'
        ? 'Struktur eksperimental · Rantai B dan DNA'
        : 'Model prediksi · AlphaFold DB';
    styleStructure();
  } catch (error) {
    $('structure-message').textContent = `Struktur gagal dimuat. ${error.message}`;
  }
}

export async function renderStructure() {
  try {
    if (!structures.length) {
      structures = await api('/structures');
      structures.sort((a, b) => Number(a.kind === 'alphafold') - Number(b.kind === 'alphafold'));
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
      toast(error.message, true);
    }
  });
}
