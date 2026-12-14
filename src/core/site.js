/* =========================================================================
   LOCAÇÃO: medidas da árvore e das estacas informadas no campo
   -------------------------------------------------------------------------
   Ficam no endereço da página (?H=12&tie=8&guia=8&dap=40): a cena 3D é
   montada uma vez ao abrir, então mudar a locação recarrega a página — e o
   link guarda o cenário para compartilhar.
   ========================================================================= */
export const SITE_DEFAULT = { H: 12, tie: 8, guide: 8, dap: null };   // dap null: padrão da espécie
export const SITE_LIMITS = {
  H: [6, 30],                    // altura [m]
  dap: [15, 100],                // diâmetro à altura do peito [cm]
  tieFrac: [0.4, 0.85],          // amarração, fração de H
  guide: [3, 25]                 // distância da estaca guia à base [m]
};
const clamp = (v, [a, b]) => Math.min(b, Math.max(a, v));
const num = (p, k) => { const v = parseFloat(String(p.get(k) ?? '').replace(',', '.')); return Number.isFinite(v) ? v : null; };

/** Lê e limita a locação de uma query string (sem parâmetros: valores padrão). */
export function parseSite(search = '') {
  const p = new URLSearchParams(search);
  const H = clamp(num(p, 'H') ?? SITE_DEFAULT.H, SITE_LIMITS.H);
  const tieIn = num(p, 'tie') ?? (num(p, 'H') !== null ? H * 2 / 3 : SITE_DEFAULT.tie);
  const tie = clamp(tieIn, SITE_LIMITS.tieFrac.map(f => f * H));
  const guide = clamp(num(p, 'guia') ?? tie, SITE_LIMITS.guide);
  const d = num(p, 'dap');
  return { H, tie, guide, dap: d === null ? null : clamp(d, SITE_LIMITS.dap) / 100 };
}

/** Query string da locação (mantém os outros parâmetros, como a espécie). */
export function siteQuery(site, search = '') {
  const p = new URLSearchParams(search);
  const r = v => String(Math.round(v * 100) / 100);
  p.set('H', r(site.H)); p.set('tie', r(site.tie)); p.set('guia', r(site.guide));
  if (site.dap) p.set('dap', r(site.dap * 100)); else p.delete('dap');
  return '?' + p.toString();
}

/** A estaca da corda de tração fica na direção da queda, além da copa. */
export const pullStakeDist = ({ H, tie }) => Math.max(2 * tie, H + 4);

/* Avisos da locação. A distância d da estaca guia não muda a direção da queda (sempre 90°),
   mas a corda guia segura as cargas laterais com o braço ρ = r·d / √(r² + d²) (r = amarração):
   com a estaca perto, ρ é pequeno e a tração na guia sobe; com ela longe, ρ tende a r e o ganho
   é pequeno, enquanto a corda fica longa (estica mais, faz barriga, pede espaço). */
export const GUIDE_NEAR = 0.5;   // d < 0,5 r: tração na guia > 1,58× a de d = r
export const GUIDE_FAR = 1.5;    // d > 1,5 r: ganho de força < 15 %

/** Tração na corda guia relativa à de uma estaca a d = r, para as mesmas cargas laterais. */
export const guideLoadFactor = ({ tie, guide }) => Math.hypot(tie, guide) / (Math.SQRT2 * guide);

/** Avisos sobre a locação: [{ level: 'atencao' | 'info', text }]. */
export function siteWarnings({ tie, guide }) {
  const out = [], f = guideLoadFactor({ tie, guide });
  const n = (v, d = 1) => v.toFixed(d).replace('.', ',');
  if (guide < GUIDE_NEAR * tie) out.push({ level: 'atencao', text:
    `Estaca guia perto da base (${n(guide)} m para amarração a ${n(tie)} m): a corda fica quase em pé e `
    + `a tração nela sai ${n(f)}× a de uma estaca a ${n(tie)} m, puxando a estaca para cima. Afaste a estaca.` });
  else if (guide > GUIDE_FAR * tie) out.push({ level: 'info', text:
    `Estaca guia longe (${n(guide)} m): a tração na guia cai só para ${n(f, 2)}× a de uma estaca a ${n(tie)} m, `
    + `e a corda fica com ${n(Math.hypot(tie, guide))} m (estica mais e faz barriga).` });
  return out;
}

/** Texto da altura de amarração: "2/3 H" quando for o caso, senão a fração em %. */
export const tieText = ({ H, tie }) => Math.abs(tie / H - 2 / 3) < 0.005 ? '2/3 H' : `${Math.round(tie / H * 100)}% de H`;
