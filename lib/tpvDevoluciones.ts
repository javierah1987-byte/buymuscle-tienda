// Por dónde sale de la caja el dinero de una devolución, para el cierre Z (/api/tpv-caja) y las ventas del turno (/api/tpv-stats),
// que tienen que contarlas igual. Solo se restan las que devuelven el dinero desde la caja:
// - en efectivo, del efectivo; con tarjeta o con Bizum, de su parte;
// - una venta mixta se devuelve en efectivo (es lo que propone la pantalla), así que una devolución «mixto» cuenta como efectivo;
// - las de los pedidos de la web (redsys, transferencia, PayPal…) no pasan por la caja, y tampoco un «vale» (no hay vales): null.
export type CajaDeLaDevolucion = 'efectivo' | 'tarjeta' | 'bizum' | null

export function cajaDeLaDevolucion(method: unknown): CajaDeLaDevolucion {
  const m = typeof method === 'string' ? method : ''
  if (m === 'efectivo' || m === 'mixto') return 'efectivo'
  if (m === 'tarjeta' || m === 'bizum') return m
  return null
}

// La forma con la que se devuelve una venta de la caja: la de la venta, como hace el panel de devoluciones, y la de un mixto, en efectivo.
// Así una venta con tarjeta no se devuelve en efectivo (ni al revés).
export function formaDeDevolverLaVenta(paymentMethod: unknown): string {
  return paymentMethod === 'mixto' ? 'efectivo' : (typeof paymentMethod === 'string' ? paymentMethod : '')
}
