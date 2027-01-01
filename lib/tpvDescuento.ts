// El tope del descuento manual de la caja, el mismo en la pantalla (app/tpv/page.tsx) y en el servidor
// (/api/tpv-order): evita tickets a 0 € por error o abuso. Ajustable si hacen falta promociones más agresivas.
export const TOPE_DESCUENTO_TPV = 60

// Un porcentaje de descuento entre 0 y el tope; lo que no es un número, 0.
export function topeDescuento(pct: unknown): number {
  return Math.min(TOPE_DESCUENTO_TPV, Math.max(0, Number(pct) || 0))
}
