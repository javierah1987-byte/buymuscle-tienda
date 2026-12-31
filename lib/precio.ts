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

// El precio de UNA unidad, con la cuenta entera de la caja: el de venta (con el modificador de la variante y la oferta de la semana) o,
// si es menor, el de distribuidor, que va sobre la base. La usan quoteOrder (lo que se cobra) y la ficha (lo que se ve y va al carrito),
// así que los dos dan lo mismo también con una variante que cambia el precio. Devuelve { lista, base, precio, unidad }.
export function precioUnidad(p, { offerPct = 0, modifier = 0, distPct = 0 } = {}){
  const v = precioDeVenta(p, { offerPct, modifier })
  return { ...v, unidad: round2(distPct > 0 ? Math.min(v.precio, round2(v.base * (1 - distPct / 100))) : v.precio) }
}

// El envío: gratis desde 50 € de lo que queda tras el cupón; si no, 4,90 €.
export const ENVIO_GRATIS_DESDE = 50, ENVIO = 4.9

// La cuenta del pedido, con la aritmética de quoteOrder: cada línea redondeada, el cupón (un % del subtotal, o un importe que no pasa
// del subtotal) y el envío sobre lo que queda tras el cupón. lineas: [{ unidad, qty }]; cupon: { type, value } ya validado, o null.
// La usa el carrito, para que el total que enseña (y el del botón de pagar) sea el que cobra la caja.
export function cuentaDelPedido(lineas, cupon = null){
  const subtotal = round2(lineas.reduce((s, l) => s + round2(Number(l.unidad) * Number(l.qty)), 0))
  const pct = cupon && (cupon.type === 'percent' || cupon.type === 'percentage')
  const descuento = !cupon ? 0 : round2(pct ? subtotal * (Number(cupon.value) / 100) : Math.min(Number(cupon.value), subtotal))
  const trasCupon = Math.max(0, round2(subtotal - descuento))
  const envio = !lineas.length || trasCupon >= ENVIO_GRATIS_DESDE ? 0 : ENVIO
  return { subtotal, descuento, trasCupon, envio, total: round2(trasCupon + envio) }
}
