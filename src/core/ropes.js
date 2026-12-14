/* =========================================================================
   CORDAS: rigidez e carga de ruptura por diâmetro
   -------------------------------------------------------------------------
   Valores típicos de corda de poliéster trançada (dupla trança) usada em
   arborismo. Rigidez axial EA e carga mínima de ruptura (MBS) crescem com a
   área da seção (∝ d²). CONFIRA A ETIQUETA DA SUA CORDA: fabricantes variam.
   Fator de segurança FS = MBS / carga. Em trabalho com cordas de arborismo
   costuma-se exigir FS ≥ 10 para cargas estáticas como estas (os choques
   dinâmicos, que este modelo não calcula, consomem parte dessa folga).
   ========================================================================= */

export const ROPES = {
  10: { d: 10, EA: 104e3, MBS: 21e3 },
  12: { d: 12, EA: 150e3, MBS: 30e3 },
  16: { d: 16, EA: 267e3, MBS: 53e3 }
};
export const DEFAULT_ROPE = 12;

export const FS_GOOD = 10;                          // folga confortável
export const FS_MIN = 5;                            // abaixo disso: não use

/** Fator de segurança e situação ('ok' | 'atencao' | 'perigo' | 'sem-carga'). */
export function safety(load, rope) {
  if (!(load > 1)) return { fs: Infinity, status: 'sem-carga' };
  const fs = rope.MBS / load;
  return { fs, status: fs >= FS_GOOD ? 'ok' : fs >= FS_MIN ? 'atencao' : 'perigo' };
}
