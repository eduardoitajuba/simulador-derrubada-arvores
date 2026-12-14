/* Coluna lateral, previsão da tração, gráfico e segurança das cordas (compartilhado pelos dois modos). */
import { DEG } from '../core/constants.js';
import { fmt } from '../core/math.js';
import { ROPES, safety, FS_GOOD, FS_MIN } from '../core/ropes.js';

const el = (tag, attrs = {}, html = '') => { const e = document.createElement(tag); Object.assign(e, attrs); if (html) e.innerHTML = html; return e; };
const STATUS_TXT = { ok: '✓ folga boa', atencao: '⚠ atenção', perigo: '✗ insuficiente', 'sem-carga': '—' };

/**
 * Mede a barra de controles e publica --ctrlH: a coluna lateral e o título terminam acima dela.
 * Também lembra quais painéis recolhíveis o usuário deixou abertos.
 */
export function initLayout() {
  const c = document.getElementById('controls');
  const set = () => document.documentElement.style.setProperty('--ctrlH', `${Math.ceil(c.getBoundingClientRect().height) + 24}px`);
  new ResizeObserver(set).observe(c);
  set();
  document.querySelectorAll('details.panel[id]').forEach(d => {
    const key = `painel:${d.id}`, saved = localStorage.getItem(key);
    if (saved !== null) d.open = saved === '1';
    d.addEventListener('toggle', () => localStorage.setItem(key, d.open ? '1' : '0'));
  });
}

/** Painel recolhível com título e um resumo de uma linha no cabeçalho. */
function section(id, title, open) {
  const d = el('details', { id, className: 'panel', open });
  d.append(el('summary', {}, `<span>${title}</span><span class="sum"></span>`));
  return d;
}

/**
 * Monta a coluna lateral dentro do #hud: [leituras] [previsão da tração] [gráfico] [cordas] [teoria].
 * readout/theory: painéis existentes (<details>) que passam para a coluna.
 */
export function buildSidebar({ readout, theory = null, onRope }) {
  const side = el('div', { id: 'side' });
  readout.parentNode.insertBefore(side, readout);
  const pull = section('pullPanel', 'Previsão do arranque', true);
  const chart = section('chartPanel', 'Tração ao longo da queda', true);
  const rope = section('ropePanel', 'Segurança das cordas', false);
  side.append(readout, pull, chart, rope);
  if (theory) side.append(theory);

  pull.append(el('table', { className: 'kv' }), el('div', { className: 'verdict' }));

  const sel = el('select');
  for (const k of Object.keys(ROPES)) sel.append(el('option', { value: k, textContent: `Ø ${k} mm` }));
  sel.value = '12';
  sel.addEventListener('change', () => onRope(ROPES[sel.value]));
  const lbl = el('label', { className: 'ropeSel' }, 'Cordas de poliéster trançado ');
  lbl.append(sel);
  rope.append(lbl,
    el('table', { className: 'kv' }, '<tr><th></th><th>agora</th><th>pico</th><th>FS</th></tr>'
      + '<tr data-r="pull"><td>Tração</td><td>—</td><td>—</td><td>—</td></tr>'
      + '<tr data-r="guide"><td>Guia</td><td>—</td><td>—</td><td>—</td></tr>'),
    el('div', { className: 'note' }));
  return { side, pull, chart: createPullChart(chart), rope, ropeSelect: sel };
}

/**
 * Painel "Previsão do arranque": tração (pv de pullPreview, ou null se desligada) e/ou cunha.
 * fall: resultado da queda simulada com tudo junto { stuck, theta: [...] }; theta0: inclinação inicial.
 * wedge: { e, d, lift, force } ou null. Devolve o veredito curto para a barra.
 */
export function renderStartPanel(panel, { pv, F, alphaDeg, wedge, fall, theta0 }) {
  const tbl = panel.querySelector('table'), v = panel.querySelector('.verdict'), sum = panel.querySelector('.sum');
  panel.style.display = pv || wedge ? '' : 'none';
  if (!pv && !wedge) return null;
  const rows = [];
  if (pv) {
    const start = pv.start
      ? (pv.start.F <= F ? `F ≈ ${Math.round(pv.start.F)} N · T ≈ ${fmt(pv.start.T / 1000)} kN` : `exige F ≈ ${pv.start.F < 1e5 ? Math.round(pv.start.F) + ' N' : '—'}`)
      : 'sem inclinação para trás';
    rows.push(['Tração com a força toda', `≤ ${fmt(pv.T / 1000)} kN (×${fmt(pv.gain, 1)})`],
      ['α sem carga → puxando', `${fmt(alphaDeg, 1)}° → ${fmt(pv.alpha / DEG, 1)}°`],
      ['α na vertical', `${fmt(pv.alphaV / DEG, 1)}°`],
      ['Tração: começa a andar com', start],
      ['Torque no início: tração / peso', `${fmt(pv.tau / 1000, 1)} / ${fmt(pv.tauBack / 1000, 1)} kN·m`],
      ['Maior θ₀ que só a tração vence', `${fmt(pv.maxLean, 1)}°`]);
  }
  if (wedge) rows.push(
    ['Cunha: espessura · distância ao eixo', `${fmt(wedge.e * 100, 1)} cm · ${fmt(wedge.d, 2)} m`],
    ['Giro que a cunha dá', `${fmt(wedge.lift / DEG, 1)}°`],
    ['Força para cravar (início)', wedge.force > 1 ? `≈ ${fmt(wedge.force / 1000, 1)} kN` : '≈ 0'],
    ['Maior θ₀ que só a cunha vence', `${fmt(wedge.lift / DEG, 1)}°`]);
  tbl.innerHTML = rows.map(([k, x]) => `<tr><td>${k}</td><td>${x}</td></tr>`).join('');
  const end = fall.theta[fall.theta.length - 1];
  let cls = 'st-perigo', txt, short;
  if (!fall.stuck) { cls = 'st-ok'; short = '✓ tomba'; txt = '✓ Passa da vertical: a gravidade assume e a árvore tomba para +Z.'; }
  else if (end > theta0 + 0.05 * DEG) {
    short = `✗ para em ${fmt(end / DEG, 1)}°`;
    const why = [];
    if (pv) why.push('a tração perde força porque α cresce');
    if (wedge) why.push(`a cunha só levanta ${fmt(wedge.lift / DEG, 1)}°`);
    txt = `✗ Avança, mas para em θ ≈ ${fmt(end / DEG, 1)}° (${why.join(' e ')}). Não termine o corte: a árvore pode voltar para trás.`;
  } else { short = '✗ não arranca'; txt = '✗ Não sai do lugar: o arranque não vence o peso da inclinação para trás.'; }
  v.className = `verdict ${cls}`; v.textContent = txt;
  sum.textContent = short; sum.className = `sum ${cls}`;
  return { short, cls };
}

/** Painel "Segurança das cordas". loads: { pull: {now, peak}, guide: {now, peak} } [N]. */
export function renderRopePanel(panel, rope, loads, { guideSlack = false } = {}) {
  const sum = panel.querySelector('.sum');
  let worst = null;
  for (const key of ['pull', 'guide']) {
    const row = panel.querySelector(`tr[data-r="${key}"]`), L = loads[key];
    if (!L) { row.style.display = 'none'; continue; }
    row.style.display = '';
    const s = safety(L.peak, rope), td = row.children;
    td[1].textContent = L.now > 1 ? `${fmt(L.now / 1000)} kN` : (key === 'guide' && guideSlack ? 'frouxa' : '0');
    td[2].textContent = L.peak > 1 ? `${fmt(L.peak / 1000)} kN` : '0';
    td[3].textContent = s.status === 'sem-carga' ? '—' : `${s.fs >= 100 ? '>100' : fmt(s.fs, 0)} ${s.status === 'ok' ? '✓' : s.status === 'atencao' ? '⚠' : '✗'}`;
    td[3].className = `st-${s.status}`;
    if (s.status !== 'sem-carga' && (!worst || s.fs < worst.fs)) worst = s;
  }
  sum.textContent = worst ? `FS ${worst.fs >= 100 ? '>100' : fmt(worst.fs, 0)} ${STATUS_TXT[worst.status].split(' ')[0]}` : 'sem carga';
  sum.className = `sum ${worst ? 'st-' + worst.status : ''}`;
  panel.querySelector('.note').textContent =
    `Ruptura ≈ ${fmt(rope.MBS / 1000, 0)} kN (valor típico — confira a etiqueta). FS = ruptura ÷ pico de carga: `
    + `≥ ${FS_GOOD} folga boa, ${FS_MIN}–${FS_GOOD} atenção, < ${FS_MIN} não use. Cargas estáticas: trancos e nós reduzem a resistência real.`;
}

/* ---------------- Gráfico: três pequenos múltiplos com o mesmo eixo θ ----------------
   Torque (tração × peso para trás), tração T e desvio α, com a força toda e a corda montada
   em θ₀. Linha vertical = θ atual; passar o mouse mostra os valores. Há uma visão em tabela. */
export function createPullChart(panel) {
  panel.insertAdjacentHTML('beforeend',
    '<div class="chartLegend"><span><i style="background:var(--viz-pull)"></i>tração</span>'
    + '<span><i style="background:var(--viz-weight)"></i>peso contra a queda</span></div>'
    + '<div class="chartWrap"><canvas></canvas><div class="chartTip" hidden></div></div>'
    + '<div class="chartFoot"><span class="note" style="margin:0">curvas com a força toda · linha: θ atual</span><button type="button">tabela</button></div>'
    + '<table class="chartTable" hidden></table>');
  const cv = panel.querySelector('canvas'), tip = panel.querySelector('.chartTip');
  const tblBtn = panel.querySelector('.chartFoot button'), tbl = panel.querySelector('table.chartTable');
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  let rows = [], cursor = null, hoverI = null, stop = null, W = 0, Hc = 0;
  const PAD = { l: 34, r: 8, t: 2, b: 18 }, GAP = 8, HEAD = 15;   // HEAD: faixa do título de cada gráfico
  const panels = [
    { title: 'Torque na dobradiça (kN·m)', series: [['tau', '--viz-pull'], ['tauBack', '--viz-weight']], k: 1e-3 },
    { title: 'Tração T (kN)', series: [['T', '--viz-pull']], k: 1e-3 },
    { title: 'Desvio α (°)', series: [['alpha', '--viz-pull']], k: 1 / DEG }
  ];
  const x = th => PAD.l + (th - rows[0].theta) / (rows.at(-1).theta - rows[0].theta) * (W - PAD.l - PAD.r);
  const band = i => {
    const h = (Hc - PAD.t - PAD.b - GAP * 2 - HEAD * 3) / 3;
    return { head: PAD.t + i * (h + GAP + HEAD), top: PAD.t + i * (h + GAP + HEAD) + HEAD, h };
  };

  function niceMax(v) { if (!(v > 0)) return 1; const p = 10 ** Math.floor(Math.log10(v)), m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }

  function draw() {
    const dpr = devicePixelRatio || 1;
    W = cv.clientWidth; Hc = cv.clientHeight;
    if (!W || !rows.length) return;
    cv.width = W * dpr; cv.height = Hc * dpr;
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, Hc);
    g.font = '10px Consolas, Menlo, monospace'; g.textBaseline = 'middle';
    const grid = css('--viz-grid'), axis = css('--viz-axis'), muted = css('--viz-muted'), text = css('--viz-text');
    panels.forEach((p, i) => {
      const { head, top, h } = band(i);
      const vmax = niceMax(Math.max(...p.series.flatMap(([key]) => rows.map(r => r[key] * p.k))));
      const y = v => top + h - (v * p.k) / vmax * h;
      p.y = y;
      // eixos recessivos: base, topo e a vertical (θ = 0)
      g.strokeStyle = grid; g.lineWidth = 1;
      g.beginPath(); g.moveTo(PAD.l, top + h + .5); g.lineTo(W - PAD.r, top + h + .5); g.moveTo(PAD.l, top + .5); g.lineTo(W - PAD.r, top + .5); g.stroke();
      if (rows[0].theta < 0) { g.setLineDash([3, 3]); g.strokeStyle = axis; g.beginPath(); g.moveTo(Math.round(x(0)) + .5, top); g.lineTo(Math.round(x(0)) + .5, top + h); g.stroke(); g.setLineDash([]); }
      g.fillStyle = muted; g.textAlign = 'right';
      g.fillText(fmt(vmax, vmax < 10 ? 1 : 0), PAD.l - 4, top + 3); g.fillText('0', PAD.l - 4, top + h - 2);
      g.textAlign = 'left'; g.fillStyle = text; g.font = '10.5px "Segoe UI", Roboto, sans-serif';
      g.fillText(p.title, PAD.l, head + HEAD / 2); g.font = '10px Consolas, Menlo, monospace';
      for (const [key, color] of p.series) {
        g.strokeStyle = css(color); g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath();
        rows.forEach((r, j) => { const px = x(r.theta), py = y(r[key]); j ? g.lineTo(px, py) : g.moveTo(px, py); });
        g.stroke();
      }
    });
    // eixo θ (embaixo)
    g.fillStyle = muted; g.textAlign = 'center';
    const th0 = rows[0].theta / DEG, th1 = rows.at(-1).theta / DEG;
    const ticks = [th0, ...[0, 5, 10, 15, 20, 30, 45, 60, 90].filter(v => v > th0 + 2 && v < th1 - 2), th1];
    for (const v of ticks) g.fillText(`${fmt(v, Number.isInteger(v) ? 0 : 1)}°`, x(v * DEG), Hc - 7);
    // onde trava (tração = peso)
    if (stop !== null) {
      const { top } = band(0), px = Math.round(x(stop)) + .5;
      g.strokeStyle = css('--st-bad'); g.lineWidth = 1;
      for (let i = 0; i < 3; i++) { const b = band(i); g.beginPath(); g.moveTo(px, b.top); g.lineTo(px, b.top + b.h); g.stroke(); }
      g.fillStyle = text; g.textAlign = px > W / 2 ? 'right' : 'left'; g.fillText(' trava ', px, top + 10);
    }
    // θ atual: só a linha (as curvas são com a força toda; o valor real do instante está nas leituras).
    // Hover: linha + pontos nas curvas + dica com os valores.
    const mark = (th, dots) => {
      if (th === null || th < rows[0].theta || th > rows.at(-1).theta) return;
      const px = Math.round(x(th)) + .5;
      g.strokeStyle = dots ? text : muted; g.lineWidth = 1;
      for (let i = 0; i < 3; i++) { const b = band(i); g.beginPath(); g.moveTo(px, b.top); g.lineTo(px, b.top + b.h); g.stroke(); }
      if (!dots) return;
      const r = interp(th);
      panels.forEach(p => p.series.forEach(([key, color]) => {
        g.beginPath(); g.arc(px, p.y(r[key]), 4, 0, 7);
        g.fillStyle = css(color); g.fill(); g.lineWidth = 2; g.strokeStyle = '#12161e'; g.stroke();
      }));
    };
    mark(cursor, false);
    if (hoverI !== null) mark(rows[hoverI].theta, true);
  }
  function interp(th) {
    const t = (th - rows[0].theta) / (rows.at(-1).theta - rows[0].theta) * (rows.length - 1);
    const i = Math.max(0, Math.min(rows.length - 2, Math.floor(t))), u = t - i, a = rows[i], b = rows[i + 1];
    const o = {}; for (const k in a) o[k] = a[k] + (b[k] - a[k]) * u; return o;
  }
  function showTip(i, mx) {
    const r = rows[i];
    tip.innerHTML = `θ = ${fmt(r.theta / DEG, 1)}°<br><i style="background:var(--viz-pull)"></i>τ tração ${fmt(r.tau / 1000, 1)} kN·m`
      + `<br><i style="background:var(--viz-weight)"></i>τ peso ${fmt(r.tauBack / 1000, 1)} kN·m`
      + `<br>T ${fmt(r.T / 1000)} kN · α ${fmt(r.alpha / DEG, 1)}°`;
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.min(Math.max(0, mx + 12), W - w)}px`; tip.style.top = '24px';
  }
  cv.addEventListener('pointermove', e => {
    if (!rows.length) return;
    const mx = e.offsetX, th = rows[0].theta + (mx - PAD.l) / (W - PAD.l - PAD.r) * (rows.at(-1).theta - rows[0].theta);
    hoverI = Math.max(0, Math.min(rows.length - 1, Math.round((th - rows[0].theta) / (rows.at(-1).theta - rows[0].theta) * (rows.length - 1))));
    showTip(hoverI, mx); draw();
  });
  cv.addEventListener('pointerleave', () => { hoverI = null; tip.hidden = true; draw(); });
  tblBtn.addEventListener('click', () => {
    tbl.hidden = !tbl.hidden; tblBtn.textContent = tbl.hidden ? 'tabela' : 'gráfico';
    panel.querySelector('.chartWrap').hidden = !tbl.hidden; panel.querySelector('.chartLegend').hidden = !tbl.hidden;
  });
  new ResizeObserver(draw).observe(cv);

  return {
    /** rows de pullCurve; stopTheta: onde trava (rad) ou null. */
    setData(newRows, stopTheta = null) {
      rows = newRows; stop = stopTheta; hoverI = null; tip.hidden = true;
      const step = Math.max(1, Math.round(rows.length / 12));
      tbl.innerHTML = '<tr><th>θ</th><th>τ tração</th><th>τ peso</th><th>T</th><th>α</th></tr>'
        + rows.filter((_, i) => i % step === 0 || i === rows.length - 1).map(r =>
          `<tr><td>${fmt(r.theta / DEG, 1)}°</td><td>${fmt(r.tau / 1000, 1)}</td><td>${fmt(r.tauBack / 1000, 1)}</td><td>${fmt(r.T / 1000)}</td><td>${fmt(r.alpha / DEG, 1)}°</td></tr>`).join('')
        + '<tr><td colspan="5" style="text-align:left;color:var(--viz-muted)">τ em kN·m · T em kN</td></tr>';
      draw();
    },
    /** θ atual da animação (rad). Só redesenha quando muda o bastante. */
    setCursor(theta) {
      if (cursor !== null && theta !== null && Math.abs(theta - cursor) < 0.05 * DEG) return;
      cursor = theta; if (hoverI === null) draw();
    }
  };
}
