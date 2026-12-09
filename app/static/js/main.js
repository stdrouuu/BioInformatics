import { serverCopy, copy, copyNode, currentLanguage, formatCopy, joinCopy, setLanguage, registerStaticCopy, setCopy, setCopyAttribute, translate } from './i18n.js';
import {
  $,
  api,
  state,
  events,
  el,
  icon,
  refreshIcons,
  table,
  percent,
  message,
  toast,
  saveBlob,
  focusColumn,
  selectRange,
  classNames,
  methodNames,
  sequenceLabel,
  workspace,
  setWorkspaceId,
} from './store.js';
import { initAlignment, renderAlignment, speciesLabel, speciesName } from './alignment.js?v=3';
import { drawChart as drawConservationChart, initConservation, renderConservation } from './conservation.js?v=2';
import { initHero, initStructure, renderStructure, structureSnapshot, updateStructureSelection } from './structure.js?v=3';

let presets = [];
let uploads = [];
let selectedSequenceIds = new Set();
let demoMode = false;
let busy = false;
let requestVersion = 0;
let tripletVersion = 0;
const projectsKey = 'bio53-projects';
const defaultProjectName = 'Studi komparatif TP53';
const demoProjectName = 'Studi Demo TP53';
const activeProjectKey = 'bio53-active-project';
let projects = (() => {
  try {
    const stored = JSON.parse(localStorage.getItem(projectsKey) || '[]');
    if (!Array.isArray(stored)) return [];
    const valid = stored.filter((project) => project?.id && project?.name);
    // Older workspaces stored the built-in name without a flag.
    return valid.map((project, index) => ({
      ...project,
      workspaceId: setWorkspaceId(project.workspaceId),
      defaultName: project.defaultName ?? (index === 0 && project.name === defaultProjectName),
    }));
  } catch {
    return [];
  }
})();
if (!localStorage.getItem(projectsKey)) {
  projects = [{ id: crypto.randomUUID(), name: defaultProjectName, defaultName: true, workspaceId: workspace, createdAt: new Date().toISOString() }];
  localStorage.setItem(projectsKey, JSON.stringify(projects));
}
let activeProjectId = localStorage.getItem(activeProjectKey);
if (!projects.some((project) => project.id === activeProjectId)) activeProjectId = projects[0]?.id || null;
setWorkspaceId(projects.find((project) => project.id === activeProjectId)?.workspaceId || workspace);
let editingProjectId = null;

const categoryColors = {
  identical_all: '#69b995',
  pair_identical: '#efc55b',
  all_different: '#e47d8e',
  gap: '#a6aec0',
};
const categoryNames = {
  identical_all: copy('Identik bertiga'),
  pair_identical: copy('Dua identik'),
  all_different: copy('Semua berbeda'),
  gap: 'Gap',
};
const displayCount = (value) => formatCopy((locale) => value.toLocaleString(locale));
const pageCopy = {
  start: ['Mulai dari sini', 'Mulai analisis protein p53 atau kelola data Anda.'],
  projects: ['Proyek', 'Setiap proyek menyimpan dataset dan analisis secara terpisah.'],
  data: ['Data', 'Kelola data penelitian, jalankan analisis, dan simpan temuan dalam satu proyek.'],
  analysis: ['Analisis', 'Bandingkan protein p53: alignment, BLAST, konservasi, struktur, dan triplet.'],
  report: ['Laporan', 'Ringkasan temuan dan ekspor hasil analisis yang dipilih.'],
};

function activeProject() {
  return projects.find((project) => project.id === activeProjectId) || null;
}

function projectName(project) {
  if (project.demoStudy) return copy(demoProjectName);
  return project.defaultName ? copy(defaultProjectName) : project.name;
}

function setDemoMode(enabled) {
  demoMode = enabled;
  $('page-data').classList.toggle('demo-mode', enabled);
  $('data-upload-panel').hidden = enabled;
  $('dataset-panel').hidden = false;
  $('demo-analysis-controls').hidden = !enabled;
  syncProjectNavigation();
}

async function activateDemoProject() {
  // Projects marked by the old demo flow may actually be user projects whose
  // names were overwritten. Keep them as regular projects and create a clean demo workspace.
  projects.forEach((project) => {
    if (project.demoStudy && !project.demoProject) project.demoStudy = false;
  });
  let project = projects.find((item) => item.demoProject);
  if (!project) {
    project = {
      id: crypto.randomUUID(),
      name: demoProjectName,
      defaultName: false,
      demoStudy: true,
      demoProject: true,
      workspaceId: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    projects.push(project);
    saveProjects();
  }
  await activateProject(project.id);
}

function displayDate(value) {
  return formatCopy((locale) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)),
  );
}

function saveProjects() {
  localStorage.setItem(projectsKey, JSON.stringify(projects));
  localStorage.setItem(activeProjectKey, activeProjectId || '');
}

function renderProjects() {
  const list = $('project-list');
  if (!list) return;
  syncProjectNavigation();
  if (!projects.length) {
    list.replaceChildren(
      el('div', { class: 'project-empty' },
        el('span', { class: 'project-empty-icon' }, icon('folder')),
        el('div', {}, el('h3', {}, copy('Belum ada proyek')), el('p', {}, copy('Buat proyek baru untuk mulai mengelola dataset dan analisis.'))),
      ),
    );
    refreshIcons(list);
    return;
  }
  list.replaceChildren(...projects.map((project) => {
    const open = el(
      'button',
      { type: 'button', class: 'project-open' },
      el('span', { class: 'project-folder' }, icon('folder')),
      el('span', { class: 'project-info' },
        el('span', { class: 'project-title-line' },
          el('strong', {}, projectName(project)),
          ...(project.demoStudy ? [el('span', { class: 'demo-study-label' }, copy('Studi demo'))] : []),
        ),
        el('small', {}, copy('Dibuat {0}', displayDate(project.createdAt || Date.now()))),
      ),
      icon('chevron-right'),
    );
    open.addEventListener('click', () => void activateProject(project.id));
    const remove = el('button', {
      type: 'button',
      class: 'btn danger project-delete',
      'aria-label': copy('Hapus proyek {0}', projectName(project)),
      title: copy('Hapus proyek {0}', projectName(project)),
    }, icon('trash-2'));
    remove.addEventListener('click', () => void deleteProject(project.id));
    const row = el('div', { class: 'project-row' }, open, remove);
    return row;
  }));
  refreshIcons(list);
}

async function deleteProject(projectId) {
  const project = projects.find((item) => item.id === projectId);
  if (!project) return;
  if (!window.confirm(translate(copy('Hapus proyek “{0}” beserta data dan analisisnya?', projectName(project))))) return;
  const wasActive = activeProjectId === project.id;
  const previousWorkspace = activeProject()?.workspaceId;
  setWorkspaceId(project.workspaceId);
  try {
    await api('/workspace', { method: 'DELETE' });
    projects = projects.filter((item) => item.id !== projectId);
    if (wasActive) activeProjectId = projects[0]?.id || null;
    saveProjects();
    if (wasActive && activeProject()) {
      await activateProject(activeProjectId);
      openPage('projects');
    } else if (wasActive) {
      activeProjectId = null;
      setWorkspaceId(workspace);
      uploads = [];
      selectedSequenceIds = new Set();
      resetAnalysis();
      saveProjects();
      renderProjects();
      openPage('projects');
    } else {
      if (previousWorkspace) setWorkspaceId(previousWorkspace);
      renderProjects();
    }
  } catch (error) {
    if (previousWorkspace) setWorkspaceId(previousWorkspace);
    toast(serverCopy(error.message), true);
  }
}

async function deleteAllProjects() {
  if (!projects.length) return;
  if (!window.confirm(translate(copy('Hapus semua {0} proyek beserta data dan analisisnya? Tindakan ini tidak dapat dibatalkan.', projects.length)))) return;
  const remaining = [...projects];
  const previousWorkspace = activeProject()?.workspaceId;
  const demoWorkspaceId = workspace;
  try {
    for (const project of remaining) {
      setWorkspaceId(project.workspaceId);
      await api('/workspace', { method: 'DELETE' });
      projects = projects.filter((item) => item.id !== project.id);
      if (activeProjectId === project.id) activeProjectId = null;
      saveProjects();
    }
    activeProjectId = null;
    setWorkspaceId(demoWorkspaceId);
    uploads = [];
    selectedSequenceIds = new Set();
    setDemoMode(false);
    const demoProject = projects.find((project) => project.demoStudy);
    if (demoProject) demoProject.demoStudy = false;
    resetAnalysis();
    renderUploads();
    renderSequenceOptions();
    renderDataset();
    renderProjects();
  } catch (error) {
    if (activeProject()) setWorkspaceId(activeProject().workspaceId);
    else setWorkspaceId(previousWorkspace || demoWorkspaceId);
    renderProjects();
    toast(copy('Sebagian proyek mungkin sudah terhapus. {0}', serverCopy(error.message)), true);
  }
}

function openProjectDialog(project = null) {
  editingProjectId = project?.id || null;
  setCopy($('project-dialog-title'), project ? copy('Ubah nama proyek') : copy('Buat proyek baru'));
  setCopy($('project-dialog-copy'), project
    ? copy('Perbarui nama proyek Anda.')
    : copy('Beri nama proyek, lalu tambahkan dataset Anda di halaman Data.'));
  const submit = $('project-submit');
  submit.replaceChildren(...(project ? [] : [icon('plus'), ' ']), copyNode(copy(project ? 'Simpan perubahan' : 'Buat proyek')));
  refreshIcons($('project-submit'));
  $('project-name').value = project ? translate(projectName(project)) : '';
  $('project-dialog-error').hidden = true;
  $('project-dialog').showModal();
  requestAnimationFrame(() => $('project-name').focus());
}

async function activateProject(projectId) {
  const project = projects.find((item) => item.id === projectId);
  if (!project) return;
  activeProjectId = project.id;
  setDemoMode(Boolean(project.demoStudy));
  saveProjects();
  setWorkspaceId(project.workspaceId);
  uploads = [];
  selectedSequenceIds = new Set(presets.map((sequence) => sequence.id));
  resetAnalysis();
  renderProjects();
  openPage('data');
  try {
    uploads = await api('/datasets/uploads');
    if (!demoMode) uploads.forEach((sequence) => selectedSequenceIds.add(sequence.id));
    renderUploads();
    renderSequenceOptions();
    renderDataset();
    renderProjects();
  } catch (error) {
    toast(serverCopy(error.message), true);
  }
}

/* ============================== NAVIGASI ============================== */

function syncProjectNavigation() {
  const canOpenProjectPages = Boolean(activeProject() || demoMode);
  document.querySelectorAll('.rail-btn[data-page="data"], .rail-btn[data-page="analysis"], .rail-btn[data-page="report"]').forEach((button) => {
    button.disabled = !canOpenProjectPages;
    button.setAttribute('aria-disabled', String(!canOpenProjectPages));
  });
}

function openPage(name) {
  let page = pageCopy[name] ? name : 'start';
  if (['data', 'analysis', 'report'].includes(page) && !activeProject() && !demoMode) page = 'start';
  document.querySelectorAll('.page').forEach((section) => {
    section.hidden = section.id !== `page-${page}`;
  });
  document.querySelectorAll('.rail-btn[data-page]').forEach((button) => {
    const active = button.dataset.page === page;
    button.classList.toggle('on', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  const [heading, subtitle] = pageCopy[page];
  setCopy($('page-heading'), copy(heading));
  const titledProject = ['analysis', 'data'].includes(page) ? activeProject() : null;
  $('analysis-project-name').hidden = !titledProject;
  setCopy($('analysis-project-name'), titledProject ? copy('— Proyek: {0}', projectName(titledProject)) : '');
  setCopy($('page-subtitle'), copy(subtitle));
  setCopy($('breadcrumb-page'), copy(heading));
  if (page === 'analysis') {
    const has = Boolean(state.analysis);
    $('analysis-empty').hidden = has;
    $('analysis-results').hidden = !has;
  }
  if (page === 'report') {
    const has = Boolean(state.analysis);
    $('report-empty').hidden = has;
    $('report-content').hidden = !has;
  }
  $('new-analysis').hidden = !(state.analysis && page === 'analysis');
  $('open-report-btn').hidden = !(state.analysis && page === 'analysis');
  $('edit-project').hidden = page !== 'data' || demoMode || activeProject()?.demoStudy;
  $('projects-new').hidden = page !== 'projects';
  $('projects-delete-all').hidden = page !== 'projects' || !projects.length;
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
  if (name === 'conservation') drawConservationChart();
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
  projects: 'projects',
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
  if (['start', 'projects'].includes(target)) {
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
  $('data-upload-panel').hidden = demoMode;
  window.history.replaceState(null, '', '#app');
  openPage(page);
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}

function showLanding() {
  setDemoMode(false);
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

function applyLanguage(language) {
  setLanguage(language);
  document.querySelectorAll('.lang-option').forEach((option) => {
    const selected = option.dataset.language === currentLanguage;
    option.classList.toggle('on', selected);
    option.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });
  document.querySelectorAll('.lang-menu').forEach((menu) => { menu.hidden = true; });
  document.querySelectorAll('.lang-trigger').forEach((button) => button.setAttribute('aria-expanded', 'false'));
}

function setupLanguageControls() {
  document.querySelectorAll('.lang-switch').forEach((switcher) => {
    const trigger = switcher.querySelector('.lang-trigger');
    const menu = switcher.querySelector('.lang-menu');
    trigger?.addEventListener('click', () => {
      const open = menu.hidden;
      menu.hidden = !open;
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    switcher.querySelectorAll('.lang-option').forEach((option) => {
      option.addEventListener('click', () => applyLanguage(option.dataset.language));
    });
  });
  document.addEventListener('click', (event) => {
    if (event.target.closest('.lang-switch')) return;
    document.querySelectorAll('.lang-menu').forEach((menu) => { menu.hidden = true; });
    document.querySelectorAll('.lang-trigger').forEach((button) => button.setAttribute('aria-expanded', 'false'));
  });
  registerStaticCopy();
  applyLanguage(currentLanguage);
}

function setupLanding() {
  const demo = async () => {
    await activateDemoProject();
    showApp('data');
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
    setCopyAttribute($('rail-toggle'), 'aria-label', copy(expanded ? 'Ringkas sidebar' : 'Perluas sidebar'));
    $('rail-toggle').replaceChildren(icon(expanded ? 'panel-left-close' : 'panel-left-open'));
    refreshIcons($('rail-toggle'));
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
  const demo = async () => {
    await activateDemoProject();
    showApp('data');
  };
  $('start-demo')?.addEventListener('click', demo);
  $('data-load-demo')?.addEventListener('click', run);
  $('start-new')?.addEventListener('click', () => openProjectDialog());
  $('edit-project')?.addEventListener('click', () => openProjectDialog(activeProject()));
  $('project-cancel')?.addEventListener('click', () => $('project-dialog').close());
  $('project-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = $('project-name').value.trim();
    if (!name) {
      setCopy($('project-dialog-error'), copy('Masukkan nama proyek.'));
      $('project-dialog-error').hidden = false;
      return;
    }
    if (editingProjectId) {
      const project = projects.find((item) => item.id === editingProjectId);
      if (project && name !== translate(projectName(project))) {
        project.name = name;
        project.defaultName = false;
        project.demoStudy = false;
      }
      if (project?.demoStudy) setDemoMode(true);
      saveProjects();
      renderProjects();
      $('project-dialog').close();
      openPage('data');
      return;
    }
    const project = {
      id: crypto.randomUUID(),
      name,
      defaultName: false,
      workspaceId: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    projects.push(project);
    activeProjectId = project.id;
    saveProjects();
    $('project-dialog').close();
    await activateProject(project.id);
  });
  $('projects-new')?.addEventListener('click', () => openProjectDialog());
  $('projects-delete-all')?.addEventListener('click', deleteAllProjects);
  $('new-analysis')?.addEventListener('click', () => {
    resetAnalysis();
    openPage('analysis');
    openTab('summary');
  });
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
  setCopy($('run-message'), text);
  $('fasta-drop').setAttribute('aria-disabled', value ? 'true' : 'false');
  document.querySelectorAll('.demo-button').forEach((button) => {
    button.disabled = value;
  });
  $('msa-upload').disabled = value;
  $('blast-upload').disabled = value || !state.analysis;
  $('fasta-text-submit').disabled = value;
  if ($('data-load-demo')) $('data-load-demo').disabled = value;
  syncRunButton();
}

function syncRunButton() {
  const selectedCount = selectedAvailableIds().length;
  const availableCount = demoMode ? presets.length : presets.length + uploads.length;
  document.querySelectorAll('#run-analysis, #run-analysis-on-page').forEach((button) => {
    button.disabled = busy;
  });
  if ($('selection-count')) setCopy($('selection-count'), copy('{0} dari {1} dipilih', selectedCount, availableCount));
  if ($('analysis-selection-count')) setCopy($('analysis-selection-count'), copy('{0} dari {1} dipilih', selectedCount, availableCount));
  if ($('selection-summary')) setCopy($('selection-summary'), copy('{0} dari {1} sekuens dipilih', selectedCount, availableCount));
}

function updateSequenceSelection(sequence, checked) {
  if (checked) selectedSequenceIds.add(sequence.id);
  else selectedSequenceIds.delete(sequence.id);
  document.querySelectorAll('[data-sequence-id]').forEach((label) => {
    if (label.dataset.sequenceId !== String(sequence.id)) return;
    const checkbox = label.querySelector('input[type="checkbox"]');
    if (checkbox) checkbox.checked = checked;
    label.classList.toggle('on', checked);
  });
  syncRunButton();
  updateStructureSelection(selectedAvailableIds());
}

function selectedAvailableIds() {
  const available = demoMode ? presets : [...presets, ...uploads];
  return available.filter((sequence) => selectedSequenceIds.has(sequence.id)).map((sequence) => sequence.id);
}

function renderSequenceOptions() {
  if (!$('sequence-options')) return;
  $('sequence-source-legend').hidden = demoMode || uploads.length === 0;
  const sequences = demoMode ? presets : [...presets, ...uploads];
  $('sequence-options').replaceChildren(
    ...sequences.map((sequence) => {
      const checked = selectedSequenceIds.has(sequence.id);
      const checkbox = el('input', { type: 'checkbox', checked: checked ? '' : null });
      const label = el(
        'label',
        {
          class: `sequence-option-${sequence.source === 'upload' ? 'upload' : 'preset'}${checked ? ' on' : ''}`,
          title: sequence.source === 'upload' ? copy('Diunggah dari halaman Data') : 'Dataset TP53',
          'data-sequence-id': sequence.id,
        },
        checkbox,
        el('span', { class: 'sequence-option-name' }, sequence.source === 'upload' ? speciesLabel(sequence) : sequenceLabel(sequence)),
        el('small', { class: 'sequence-option-id' }, sequence.accession),
      );
      checkbox.addEventListener('change', () => updateSequenceSelection(sequence, checkbox.checked));
      return label;
    }),
  );
}

/* ============================== DATASET ============================== */

function sequenceInfo(item) {
  const mass = item.mass == null
    ? copy('Massa tidak tersedia (residu ambigu)')
    : copy('Massa {0} kDa', formatCopy((locale) => (item.mass / 1000).toLocaleString(locale, { maximumFractionDigits: 2 })));
  const composition = Object.entries(item.composition).map(([aa, count]) => aa + ' ' + count).join(', ');
  const gc = item.gc == null ? [] : [copy('GC {0}', percent(item.gc))];
  return joinCopy([mass, ...gc, composition], ' · ');
}

function accessionUrl(accession) {
  if (/^(?:NP|XP|YP|WP)_/i.test(accession)) return `https://www.ncbi.nlm.nih.gov/protein/${encodeURIComponent(accession)}`;
  if (/^(?:[OPQ]\d[A-Z0-9]{3}\d|[A-NR-Z]\d[A-Z][A-Z0-9]{2}\d)$/i.test(accession)) {
    return `https://www.uniprot.org/uniprotkb/${encodeURIComponent(accession)}/entry`;
  }
  return null;
}

function renderDataset() {
  const shown = demoMode ? presets : [...presets, ...uploads];
  const rows = shown.map((seq) => {
    const isDemoSequence = seq.source === 'preset';
    const species = speciesName(seq);
    species.querySelector('.dot')?.remove();
    species.classList.add('dataset-species');
    const speciesText = species.querySelector('.species-text');
    const commonName = speciesText.querySelector('strong');
    const organism = speciesText.querySelector('em');
    const sourceLabel = el('span', { class: `demo-study-label${isDemoSequence ? '' : ' upload-source-label'}` }, copy(isDemoSequence ? 'Studi demo' : 'Unggahan'));
    speciesText.replaceChildren(
      el('span', { class: 'dataset-species-name' }, commonName), organism,
    );
    const sourceUrl = seq.url || accessionUrl(seq.accession);
    const origin = sourceUrl
      ? el('a', { href: sourceUrl, target: '_blank', rel: 'noreferrer', class: 'mono accession-link', 'aria-label': `${seq.accession} (membuka situs eksternal)` }, seq.accession, el('i', { 'data-lucide': 'arrow-up-right', 'aria-hidden': 'true' }))
      : el('span', { class: 'mono' }, seq.accession);
    const summary = el(
      'details',
      { class: 'record-inspect' },
      el('summary', {}, seq.molecule === 'dna' ? copy('GC & komposisi') : copy('Komposisi & massa'), el('i', { 'data-lucide': 'chevron-down', 'aria-hidden': 'true' })),
      el('div', {}, sequenceInfo(seq)),
    );
    return [
      species,
      el('span', { class: 'dataset-source-label' }, sourceLabel),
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
      ? table([copy('Spesies / sekuens'), copy('Sumber'), 'Accession', copy('Panjang'), copy('Ringkasan')], rows)
      : el('p', { class: 'muted padded' }, copy('Dataset tidak tersedia.')),
  );
  setCopy($('dataset-title'), copy('Sekuens tersedia'));
  syncRunButton();
}

function renderUploads() {
  $('uploads').replaceChildren(
    ...(demoMode ? [] : uploads).map((seq) => {
      const remove = el(
        'button',
        { type: 'button', class: 'icon-button', 'aria-label': copy('Hapus {0}', seq.label) },
        icon('close'),
      );
      remove.addEventListener('click', async () => {
        try {
          await api(`/sequences/${seq.id}`, { method: 'DELETE' });
          uploads = uploads.filter((item) => item.id !== seq.id);
          selectedSequenceIds.delete(seq.id);
          renderUploads();
          renderSequenceOptions();
          renderDataset();
        } catch (error) {
          message('data-upload-message', serverCopy(error.message), true);
        }
      });
      return el(
        'li',
        {},
        el(
          'span',
          { title: sequenceInfo(seq) },
          `${translate(speciesLabel(seq))} · ${seq.accession} · ${seq.length} ${seq.molecule === 'dna' ? 'nt' : 'aa'}`,
        ),
        remove,
      );
    }),
  );
  refreshIcons($('uploads'));
  $('uploads').hidden = demoMode || !uploads.length;
  syncRunButton();
}

async function uploadFasta(file, aligned = false, fromText = false) {
  if (!file || busy) return;
  if (demoMode && !aligned) {
    message('data-upload-message', copy('Mode demo hanya memakai lima sekuens TP53 bawaan.'), true);
    return;
  }
  const slot = aligned ? 'msa-message' : 'data-upload-message';
  message(slot, copy('Membaca {0}…', file.name));
  setBusy(true, 1, copy('Memvalidasi FASTA…'));
  try {
    if (aligned && state.analysis) {
      const meta = await api(`/analyses/${state.analysis.analysis.id}/msa/upload`, {
        method: 'POST',
        body: uploadBody(file),
      });
      await openAnalysis(meta.id);
      message(slot, copy('MSA {0} dimuat.', file.name));
      openSection('msa');
    } else {
      if (aligned) {
        const response = await api('/alignments/upload', { method: 'POST', body: uploadBody(file) });
        await openAnalysis(response.id);
        openSection('msa');
        message(slot, copy('MSA {0} dimuat.', file.name));
      } else {
        const result = await api('/datasets/upload', {
          method: 'POST',
          body: uploadBody(file, { molecule: $('molecule').value }),
        });
        const next = new Map(uploads.map((sequence) => [sequence.id, sequence]));
        result.sequences.forEach((sequence) => next.set(sequence.id, sequence));
        uploads = [...next.values()];
        result.sequences.forEach((sequence) => selectedSequenceIds.add(sequence.id));
        if (fromText) $('fasta-text').value = '';
        message(slot, copy('{0} sekuens dibaca dari {1}.', result.sequences.length, file.name));
        renderUploads();
        renderSequenceOptions();
        renderDataset();
      }
    }
  } catch (error) {
    message(slot, serverCopy(error.message), true);
    toast(serverCopy(error.message), true);
  } finally {
    setBusy(false);
  }
}

async function run() {
  if (busy) return;
  const onAnalysisPage = !$('page-analysis').hidden;
  const selectedTab = onAnalysisPage
    ? $('analysis-tabs').querySelector('[aria-selected="true"]')?.dataset.tab
    : null;
  const statusId = onAnalysisPage ? 'upload-message' : 'data-upload-message';
  const showInlineStatus = !demoMode || statusId === 'upload-message';
  try {
    const sequence_ids = selectedAvailableIds();
    if (sequence_ids.length < 3) throw new Error('MIN_SEQUENCES');
    const presetIds = new Set(presets.map((sequence) => sequence.id));
    const mode = sequence_ids.every((id) => presetIds.has(id)) ? 'preset' : 'upload_query';
    setBusy(true, 1, copy('Memeriksa sekuens…'));
    if (showInlineStatus) message(statusId);
    setBusy(true, 2, copy('Menyiapkan alignment dan konservasi…'));
    let meta = await api('/analyses', { method: 'POST', body: { mode, sequence_ids } });
    while (['pending', 'running'].includes(meta.status)) {
      await new Promise((resolve) => setTimeout(resolve, 450));
      meta = await api(`/analyses/${meta.id}`);
    }
    if (meta.status === 'error') throw new Error(meta.error?.message || 'Analisis gagal.');
    setBusy(true, 3, copy('Membuka hasil dan visualisasi…'));
    await openAnalysis(meta.id);
    toast(copy('Analisis selesai.'));
    openSection(selectedTab ?? 'summary');
  } catch (error) {
    const errorText = error.message === 'MIN_SEQUENCES'
      ? copy('Pilih minimal tiga sekuens untuk menjalankan alignment multisekuens.')
      : serverCopy(error.message);
    if (showInlineStatus) message(statusId, errorText, true);
    toast(errorText, true);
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
    el('summary', {}, `${hit.accession} · ${hit.hsps.length} HSP`, icon('chevron-down')),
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
        {},
        el(
          'summary',
          {},
          `HSP ${index + 1} · Query ${hsp.query_from}–${hsp.query_to} · Hit ${hsp.hit_from}–${hsp.hit_to}`,
          icon('chevron-down'),
        ),
        el(
          'p',
          { class: 'muted' },
          copy('Kolom gap HSP pada query {0} · pada hit {1}', hsp.query_gap_columns.join(', ') || '—', hsp.hit_gap_columns.join(', ') || '—'),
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
    setCopy($('blast-meta'), '');
    box.replaceChildren(
      el('div', { class: 'blast-empty-state' },
        el('strong', {}, copy('Belum ada hasil BLAST untuk analisis ini.')),
        el('p', { class: 'muted' }, copy('BLAST memerlukan hasil blastp XML. Unggah XML untuk melihat homolog.')),
        el('p', { class: 'muted' }, copy('Contoh hasil BLAST tersedia untuk lima sekuens TP53 demo bawaan.')),
      ),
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
  setCopy($('blast-meta'), copy('{0} · {1} · {2} dari {3} hit', blast.version || blast.program, blast.sample ? copy('Contoh terhadap lima sekuens TP53') : blast.filename, hits.length, query.hits.length));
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
        table([copy('Aksesi'), copy('Organisme'), copy('Identitas HSP'), copy('Cakupan'), 'E-value', 'Bit score', 'Gap'], rows),
      )
    : el('p', { class: 'muted' }, copy('Tidak ada hit yang cocok.'));
  const drill = el('label', { class: 'field', style: 'margin-top:9px;max-width:360px' }, copy('Detail HSP'));
  const select = el(
    'select',
    { 'aria-label': copy('Pilih hit untuk detail HSP') },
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
      ? [el('p', { class: 'muted' }, copy('250 hit ditampilkan. Gunakan pencarian untuk mempersempit hasil.'))]
      : []),
    ...(hits.length ? [drill, detail] : []),
  );
}

async function uploadBlast(file) {
  if (!file || !state.analysis) return;
  const id = state.analysis.analysis.id;
  message('blast-message', copy('Membaca BLAST XML…'));
  try {
    const blast = await api(`/analyses/${id}/blast`, { method: 'POST', body: uploadBody(file) });
    if (state.analysis?.analysis.id !== id) return;
    state.analysis.blast = blast;
    message('blast-message', copy('{0} tersimpan dalam analisis.', file.name));
    renderBlast(true);
    openTab('blast');
  } catch (error) {
    message('blast-message', serverCopy(error.message), true);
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
  const label = (index) => result.sequences[index] ? sequenceLabel(result.sequences[index]) : copy('Sekuens {0}', index + 1);
  const top = pairs[0];
  if (!top) {
    $('summary-pairs').replaceChildren();
    return;
  }
  const openBtn = el(
    'button',
    { type: 'button', class: 'btn-link', style: 'justify-self:start;background:none;border:0;padding:4px 0;color:var(--accent);font:600 .86rem/1.2 inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px' },
    copy('Buka alignment →'),
  );
  openBtn.addEventListener('click', () => openTab('alignment'));
  $('summary-pairs').replaceChildren(
    el(
      'div',
      { class: 'pair-summary' },
      el('div', { class: 'pair-head' }, el('span', {}, copy('{0} ↔ {1}', label(top.a), label(top.b)))),
      el('b', { style: 'font-size:1.35rem;color:var(--accent);line-height:1.1' }, percent(top.identity)),
      el('div', { class: 'pair-track', style: 'height:7px' }, el('i', { class: 'pair-fill', style: `width:${(top.identity ?? 0) * 100}%` })),
      el('small', {}, copy('Identitas sepanjang pasangan {0}', percent(top.alignment))),
    ),
    openBtn,
  );
}

function renderSummaryDonut(result) {
  const groups = [
    { key: 'identik', label: copy('Identik'), color: '#55b88b', count: 0 },
    { key: 'variabel', label: copy('Bervariasi'), color: '#9fb6c9', count: 0 },
    { key: 'gap', label: copy('Gap dominan'), color: '#e9b32f', count: 0 },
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
    el('b', {}, el('strong', {}, String(result.columns.length)), copy('kolom')),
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
    target.replaceChildren(el('p', { class: 'muted' }, copy('Tidak ada wilayah yang melampaui ambang ini.')));
    return;
  }
  target.replaceChildren(
    ...runs.slice(0, 8).map(([from, to]) => {
      const chip = el('button', { type: 'button', class: 'chip neutral' }, copy('Kolom {0}–{1}', from, to));
      chip.addEventListener('click', () => {
        selectRange([from, to]);
        focusColumn(from, 'summary');
        openTab('conservation');
      });
      return chip;
    }),
    ...(runs.length > 8
      ? [el('span', { class: 'muted' }, copy('+{0} wilayah lain', runs.length - 8))]
      : []),
  );
}

function renderSummaryMatrix(result) {
  $('summary-matrix').replaceChildren(
    table(
      [copy('Sekuens'), ...result.sequences.map(sequenceLabel)],
      result.identity_matrix.map((values, row) => [
        sequenceLabel(result.sequences[row]),
        ...values.map((pair) =>
          el(
            'span',
            {
              class: `heat${pair.identity > 0.94 ? ' dark-text' : ''}`,
              style: `--strength:${225 - pair.identity * 180}%`,
              title: copy('Identitas seluruh kolom pasangan {0} · Kemiripan {1}', percent(pair.identity_alignment), percent(pair.similarity)),
            },
            percent(pair.identity),
          ),
        ),
      ]),
      'matrix',
    ),
    el('div', { class: 'matrix-legend' }, copy('Rendah'), el('span', { class: 'matrix-gradient', 'aria-hidden': 'true' }), copy('Tinggi')),
  );
}

function renderSummary() {
  const result = state.analysis;
  if (!result) return;
  const { summary, columns } = result;
  const identicalShare = summary.aln_length ? summary.fully_identical_columns / summary.aln_length : 0;
  $('summary-metrics').replaceChildren(
    metricCard(copy('Sekuens'), String(summary.n_seq), methodNames[summary.method] || copy('Alignment lokal'), 'layers'),
    metricCard(copy('Panjang alignment'), copy('{0} kolom', summary.aln_length), copy('{0} sel', displayCount(summary.n_seq * summary.aln_length)), 'grid'),
    metricCard(copy('Kolom identik'), percent(identicalShare), copy('{0} kolom penuh', summary.fully_identical_columns), 'chart'),
    metricCard(copy('Identitas DBD'), percent(summary.mean_identity_dbd), copy('Domain pengikat DNA'), 'activity'),
  );
  refreshIcons($('summary-metrics'));
  renderSummaryPairs(result);
  renderSummaryDonut(result);
  renderSummaryWindows(Number(document.querySelector('[data-summary-threshold][aria-pressed="true"]')?.dataset.summaryThreshold || 0.8));
  renderSummaryMatrix(result);
  $('summary-insights').replaceChildren(
    ...result.insights.map((text) => el('p', { class: 'muted' }, serverCopy(text))),
  );
}

/* ============================== REPORT ============================== */

function renderReportFacts() {
  const result = state.analysis;
  if (!result) return;
  const created = displayDate(result.analysis.created_at);
  $('report-facts').replaceChildren(
    el('div', {}, el('span', {}, copy('Metode')), el('b', {}, methodNames[result.summary.method] || result.summary.method)),
    el('div', {}, el('span', {}, copy('Sekuens')), el('b', {}, String(result.summary.n_seq))),
    el('div', {}, el('span', {}, copy('Kolom alignment')), el('b', {}, String(result.summary.aln_length))),
    el('div', {}, el('span', {}, copy('Dibuat')), el('b', {}, created)),
    el('div', {}, el('span', {}, 'BLAST'), el('b', {}, result.blast ? copy('{0} query', result.blast.queries.length) : copy('Belum diunggah'))),
  );
}

function applyAnalysisState() {
  const has = Boolean(state.analysis);
  $('analysis-empty').hidden = has;
  $('analysis-results').hidden = !has;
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
        sequenceLabel(seq),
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
      copy('{0} kombinasi · Skor = rerata identitas pasangan dan fraksi kolom identik bertiga.', displayCount(ranks.length)),
    ),
    el(
      'div',
      { class: 'table-wrap bounded' },
      table(
        [copy('Peringkat'), copy('Spesies / sekuens'), copy('Identik bertiga'), copy('Identitas pasangan'), copy('Skor')],
        ranks.map((item, index) => {
          const use = el(
            'button',
            { type: 'button', class: 'text-button ranking-button' },
            joinCopy(item.indices.map((i) => sequenceLabel(sequences[i])), ' · '),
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
  const labels = trio.indices.map((i) => sequenceLabel(sequences[i]));
  const closest = trio.closest.map(
    (pair) => copy('{0} ({1})', joinCopy(pair.indices.map((i) => sequenceLabel(sequences[i])), '–'), percent(pair.identity)),
  );
  const map = el('div', {
    class: 'trio-map',
    'aria-label': copy('Peta kesamaan triplet. Pilih segmen untuk melompat ke MSA.'),
  });
  for (let i = 0; i < trio.categories.length; ) {
    const category = trio.categories[i];
    let end = i + 1;
    while (trio.categories[end] === category) end++;
    const label = copy('{0} · Kolom triplet {1}–{2}', categoryNames[category], i + 1, end);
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
    joinCopy(pair.indices.map((i) => sequenceLabel(sequences[i])), '–'),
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
      el('summary', {}, copy('{0} ({1})', title, rows.length), icon('chevron-down')),
      rows.length
        ? el('div', { class: 'table-wrap' }, table(headers, rows))
        : el('p', { class: 'muted' }, copy('Tidak ada posisi untuk kategori ini.')),
    );
  $('triplet-body').replaceChildren(
    el(
      'div',
      { class: 'trio-text' },
      el(
        'strong',
        {},
        copy('{0} / {1} kolom identik ({2})', trio.identical_all, trio.length, percent(trio.identical_fraction)),
      ),
      el(
        'div',
        {},
        copy('Pasangan terdekat: {0} · Identitas rata-rata terendah: {1}.', joinCopy(closest, ', '), joinCopy(trio.outliers.map((i) => sequenceLabel(sequences[i])), ', ')),
      ),
      el(
        'div',
        {},
        copy('{0} kolom gap bersama · {1}', trio.shared_gaps.length, trio.realigned ? copy('Alignment khusus triplet') : copy('Subset alignment global')),
      ),
    ),
    map,
    legend,
    el(
      'div',
      { class: 'table-wrap space-top' },
      table(
        [
          copy('Pasangan'),
          copy('Identitas non-gap'),
          copy('Identitas sepanjang pasangan'),
          copy('Kemiripan BLOSUM62'),
          copy('Identik khusus pasangan'),
        ],
        pairs,
      ),
    ),
    details(copy('Rentang identik bertiga'), [copy('Kolom triplet'), ...labels], ranges),
    details(copy('Segmen gap'), [copy('Sekuens'), copy('Kolom triplet'), copy('Panjang'), copy('Setelah residu'), copy('Letak')], gapRows),
    details(copy('Posisi berbeda'), [copy('Kolom MSA global'), ...labels, 'Status', copy('Wilayah')], differences),
  );
}

async function loadTriplet() {
  const token = ++tripletVersion;
  const analysis = state.analysis;
  state.trio = null;
  $('triplet-body').replaceChildren();
  if (state.selected.length !== 3) {
    message('triplet-message', copy('{0} dari 3 sekuens dipilih.', state.selected.length));
    return;
  }
  message('triplet-message', copy('Menghitung perbandingan…'));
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
    if (token === tripletVersion) message('triplet-message', serverCopy(error.message), true);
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
  $('insights').replaceChildren(...result.insights.map((text) => el('p', {}, serverCopy(text))));
  $('analysis-warnings').replaceChildren(
    ...(result.warnings.length
      ? [el('ul', { class: 'warning-list' }, ...result.warnings.map((text) => el('li', {}, serverCopy(text))))]
      : []),
  );
  setCopy($('report-meta'), copy('{0} · Analisis #{1}', copy(result.analysis.name), id));
}

function resetAnalysis() {
  requestVersion++;
  tripletVersion++;
  state.analysis = null;
  state.selected = [];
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
  setupFileDrop('fasta-drop', 'fasta-file', uploadFasta);
  $('fasta-drop').addEventListener('click', () => {
    if (!busy) $('fasta-file').click();
  });
  $('fasta-drop').addEventListener('keydown', (event) => {
    if (!busy && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      $('fasta-file').click();
    }
  });
  $('fasta-text-submit').addEventListener('click', () => {
    const text = $('fasta-text').value.trim();
    if (!text) {
      message('data-upload-message', copy('Tempel teks FASTA terlebih dahulu.'), true);
      return;
    }
    uploadFasta(new File([text], 'sekuens-tempel.fasta', { type: 'text/plain' }), false, true);
  });
  setupFileDrop('blast-drop', 'blast-file', uploadBlast);
  $('msa-upload').addEventListener('click', () => $('msa-file').click());
  $('msa-file').addEventListener('change', (event) => {
    uploadFasta(event.target.files[0], true);
    event.target.value = '';
  });
  $('run-analysis')?.addEventListener('click', run);
  $('run-analysis-on-page')?.addEventListener('click', run);
  $('blast-upload').addEventListener('click', () => $('blast-file').click());
  for (const id of ['blast-query', 'blast-sort', 'blast-filter'])
    $(id).addEventListener('input', () => renderBlast());
  $('triplet-realign').addEventListener('change', loadTriplet);
  for (const button of document.querySelectorAll('[data-export]'))
    button.addEventListener('click', async () => {
      if (!state.analysis) return;
      const { id } = state.analysis.analysis;
      const format = button.dataset.export;
      try {
        saveBlob(
          await api(`/analyses/${id}/export?format=${format}`, { response: 'blob' }),
          (currentLanguage === 'en' ? 'tp53-analysis-' : 'tp53-analisis-') + id + '.' + format,
        );
      } catch (error) {
        message('report-message', serverCopy(error.message), true);
      }
    });
  $('report-pdf').addEventListener('click', async () => {
    if (!state.analysis) return;
    const { id } = state.analysis.analysis;
    const button = $('report-pdf');
    button.disabled = true;
    message('report-message', copy('Menyusun PDF…'));
    try {
      const payload = { realign: Boolean(state.trio?.realigned) };
      if (state.trio)
        payload.sequence_ids = state.trio.indices.map((index) => state.analysis.sequences[index].id);
      if ($('include-snapshot').checked) payload.snapshot = await structureSnapshot();
      saveBlob(
        await api(`/analyses/${id}/report`, { method: 'POST', body: payload, response: 'blob' }),
        (currentLanguage === 'en' ? 'tp53-analysis-' : 'tp53-analisis-') + id + '.pdf',
      );
      message('report-message', copy('Laporan PDF siap.'));
    } catch (error) {
      message('report-message', serverCopy(error.message), true);
    } finally {
      button.disabled = false;
    }
  });
}

async function boot() {
  refreshIcons();
  setupLanguageControls();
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
    $('data-upload-panel').hidden = demoMode;
    $('dataset-panel').hidden = false;
    $('demo-analysis-controls').hidden = !demoMode;
    $('page-data').classList.toggle('demo-mode', demoMode);
    selectedSequenceIds = new Set([...presets, ...uploads].map((sequence) => sequence.id));
    renderSequenceOptions();
    renderDataset();
    renderUploads();
  } catch (error) {
    toast(serverCopy(error.message), true);
  }
  renderProjects();
}

boot().catch((error) => toast(serverCopy(error.message), true));
