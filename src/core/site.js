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

/** Texto da altura de amarração: "2/3 H" quando for o caso, senão a fração em %. */
export const tieText = ({ H, tie }) => Math.abs(tie / H - 2 / 3) < 0.005 ? '2/3 H' : `${Math.round(tie / H * 100)}% de H`;
