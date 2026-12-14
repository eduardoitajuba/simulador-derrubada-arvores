/* =========================================================================
   MASSA DA ÁRVORE A PARTIR DAS MEDIDAS DE CAMPO
   -------------------------------------------------------------------------
   Tronco:  m_t = ρ · f · (π/4) · DAP² · H
            ρ = densidade da madeira verde, f = fator de forma (tronco cônico
            ≈ 0,45; estipe de palmeira, quase cilíndrico ≈ 0,85).
   Copa:    folhosa ≈ 43 % da massa do tronco, CG a 0,79 H;
            palmeira: massa das folhas ≈ fixa, CG logo abaixo do topo.
   Raios do modelo 3D proporcionais ao DAP (a base tem o alargamento do toco).
   São estimativas: a variação real entre árvores passa fácil de ±30 %.
   ========================================================================= */
export const SPECIES = {
  arvore: { name: 'Folhosa (madeira dura)', dap: 0.40, rho: 950, form: 0.45,
            crown: mt => 0.43 * mt, hCrown: H => 0.79 * H, rBase: 0.95, rTop: 0.275 },
  geriva: { name: 'Gerivá (palmeira)', dap: 0.30, rho: 600, form: 0.85,
            crown: () => 230, hCrown: H => H - 0.2, rBase: 0.70, rTop: 0.567 }
};

/** Medidas da árvore: { mTrunk, mCrown, hCrown, rBase, rTop, dap, cg, mass } [kg, m]. */
export function treeFromField(speciesKey, { H, dap = null }) {
  const sp = SPECIES[speciesKey], d = dap ?? sp.dap;
  const mTrunk = sp.rho * sp.form * Math.PI / 4 * d * d * H;
  const mCrown = sp.crown(mTrunk), hCrown = sp.hCrown(H);
  const mass = mTrunk + mCrown;
  return { dap: d, mTrunk, mCrown, hCrown, mass, cg: (mTrunk * H / 2 + mCrown * hCrown) / mass,
           rBase: sp.rBase * d, rTop: sp.rTop * d };
}
