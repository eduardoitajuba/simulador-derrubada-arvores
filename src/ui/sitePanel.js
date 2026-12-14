/* Painel "Árvore e locação": medidas de campo (altura, DAP, amarração, estaca guia).
   Aplicar recarrega a página com a locação no endereço (a cena é montada uma vez). */
import { DEG } from '../core/constants.js';
import { fmt } from '../core/math.js';
import { SITE_LIMITS, parseSite, siteQuery, siteWarnings, tieText } from '../core/site.js';
import { el, section } from './panels.js';

/**
 * site: locação atual (core/site.js); L: corda guia [m]; pullStake: distância da estaca de tração [m];
 * extra(): outros parâmetros do endereço a gravar ao aplicar (ex.: a espécie atual).
 * O painel devolvido tem refresh({ tree, K_I, speciesDap }) — tree: treeFromField(...),
 * K_I: g·Σ m·h [N·m], speciesDap: DAP padrão da espécie [m] (campo em branco).
 */
export function buildSitePanel({ site, L, pullStake, extra = () => ({}) }) {
  const p = section('sitePanel', 'Árvore e locação', false);
  const changed = /[?&](H|tie|guia|dap)=/.test(location.search);
  const [hMin, hMax] = SITE_LIMITS.H, [dMin, dMax] = SITE_LIMITS.dap, [gMin, gMax] = SITE_LIMITS.guide;
  const field = (id, label, value, min, max, step, unit, hint = '') =>
    `<label class="siteIn" title="${hint}"><span>${label}</span><input id="${id}" type="number" min="${min}" max="${max}" step="${step}" value="${value}"><i>${unit}</i></label>`;
  const form = el('div', { className: 'siteForm' },
    field('inH', 'Altura H', fmt(site.H, 1).replace(',', '.'), hMin, hMax, 0.5, 'm', 'Altura total da árvore')
    + field('inDap', 'DAP', site.dap ? Math.round(site.dap * 100) : '', dMin, dMax, 1, 'cm', 'Diâmetro à altura do peito (1,30 m). Em branco: o padrão da espécie')
    + field('inTie', 'Amarração', fmt(site.tie, 1).replace(',', '.'), 1, 30, 0.5, 'm', 'Altura da amarração das cordas no tronco (40–85 % de H)')
    + field('inGuide', 'Estaca guia', fmt(site.guide, 1).replace(',', '.'), gMin, gMax, 0.5, 'm', 'Distância da estaca da corda guia à base, a 90° da direção de queda'));
  // Enquanto não forem editadas, amarração (2/3 H) e estaca guia (= amarração) acompanham a altura
  const inH = form.querySelector('#inH'), inTie = form.querySelector('#inTie'), inGuide = form.querySelector('#inGuide');
  const touched = { tie: false, guide: false };
  inTie.addEventListener('input', () => { touched.tie = true; });
  inGuide.addEventListener('input', () => { touched.guide = true; });
  inH.addEventListener('input', () => {
    const H = parseFloat(inH.value); if (!Number.isFinite(H)) return;
    const half = v => String(Math.round(v * 2) / 2);
    if (!touched.tie) inTie.value = half(H * 2 / 3);
    if (!touched.guide) inGuide.value = half(Math.min(gMax, Math.max(gMin, parseFloat(inTie.value))));
  });
  // Avisos da locação, recalculados enquanto se digita (com os mesmos limites do Aplicar)
  const warn = el('div', { className: 'siteWarn' });
  const typed = () => {
    const v = id => parseFloat(form.querySelector(id).value);
    const H = v('#inH'), tie = v('#inTie'), guide = v('#inGuide');
    return parseSite(siteQuery({ H: Number.isFinite(H) ? H : site.H, tie: tie || site.tie,
                                 guide: guide || site.guide, dap: null }));
  };
  const showWarnings = () => {
    warn.innerHTML = siteWarnings(typed())
      .map(w => `<p class="${w.level === 'atencao' ? 'st-atencao' : 'siteInfo'}">${w.level === 'atencao' ? '⚠ ' : ''}${w.text}</p>`).join('');
  };
  form.addEventListener('input', showWarnings);
  showWarnings();
  const btns = el('div', { className: 'siteBtns' });
  const apply = el('button', { type: 'button', textContent: 'Aplicar' });
  const reset = el('button', { type: 'button', textContent: 'Padrão (12 m)' });
  btns.append(apply, reset);
  const go = q => {
    const u = new URLSearchParams(q); for (const [k, v] of Object.entries(extra())) u.set(k, v);
    location.search = '?' + u.toString();
  };
  apply.addEventListener('click', () => {
    const dap = parseFloat(form.querySelector('#inDap').value);
    go(siteQuery({ ...typed(), dap: Number.isFinite(dap) ? dap / 100 : null }, location.search));
  });
  reset.addEventListener('click', () => {
    const q = new URLSearchParams(location.search); ['H', 'tie', 'guia', 'dap'].forEach(k => q.delete(k));
    go('?' + q.toString());
  });
  const kv = el('table', { className: 'kv' });
  p.refresh = ({ tree, K_I, speciesDap }) => {
    p.querySelector('.sum').textContent = `${fmt(site.H, 1)} m · DAP ${fmt(tree.dap * 100, 0)} cm${changed ? '' : ' (padrão)'}`;
    form.querySelector('#inDap').placeholder = String(Math.round(speciesDap * 100));
    kv.innerHTML = [
      ['Massa: tronco + copa', `${fmt(tree.mTrunk, 0)} + ${fmt(tree.mCrown, 0)} kg`],
      ['Centro de gravidade', `${fmt(tree.cg, 1)} m`],
      ['Peso contra a queda, por grau de θ₀', `${fmt(K_I * Math.sin(DEG) / 1000, 2)} kN·m`],
      ['Amarração', `${fmt(site.tie, 1)} m (${tieText(site)})`],
      ['Corda guia L', `${fmt(L, 2)} m`],
      ['Estaca de tração', `${fmt(pullStake, 1)} m na direção da queda`]
    ].map(([k, x]) => `<tr><td>${k}</td><td>${x}</td></tr>`).join('');
  };
  p.append(form, warn, btns, kv, el('div', { className: 'note' },
    'Massa estimada pelo DAP (densidade da madeira verde e fator de forma da espécie): a variação real passa fácil de ±30 %. '
    + 'Aplicar recarrega a página; o endereço guarda a locação para compartilhar.'));
  return p;
}
