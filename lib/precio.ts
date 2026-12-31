// @ts-nocheck
// Precio de un producto, con la MISMA regla con la que cobra la caja (quoteOrder, lib/orderCore.ts), para que lo que se enseña en
// cualquier sitio sea lo que se cobra. La oferta de sale_price solo cuenta si on_sale es verdadero. La oferta de la semana (offerPct,
// sobre el PVP) no se apila: se queda el menor. El modificador de la variante se suma a los dos.
// Devuelve { lista, base, precio }:
// - lista: el PVP (con el modificador);
// - base: lo que se cobra sin la oferta de la semana (sobre ella va el % de distribuidor, en quoteOrder);
// - precio: lo que se enseña y se cobra a un particular.
export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100

export function precioDeVenta(p, { offerPct = 0, modifier = 0 } = {}){
  const lista = round2(Number(p.price_incl_tax) + modifier)
  const base = round2((p.on_sale && p.sale_price ? Number(p.sale_price) : Number(p.price_incl_tax)) + modifier)
  const precio = offerPct > 0 ? Math.min(base, round2(lista * (1 - offerPct / 100))) : base
  return { lista, base, precio }
}
