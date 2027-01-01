// @ts-nocheck
// Núcleo de creación de pedidos compartido por /api/create-order (checkout web)
// y /api/paypal/capture (pago verificado). Centraliza precios autoritativos,
// desglose de IGIC, descuento de stock atómico, cupones, CRM y notificaciones.
import { createClient } from '@supabase/supabase-js'
import crypto from 'crypto'
import { SITE_URL } from './site'
import { activeOfferPctByProduct } from './weeklyOffers'
import { precioUnidad, round2, ENVIO_GRATIS_DESDE, ENVIO } from './precio'
import { normEmail } from './misPedidosOtp'

export const IGIC = 0.07           // Canarias: IGIC general 7%
export const SHIP_FREE_FROM = ENVIO_GRATIS_DESDE   // 50 €, de lib/precio.ts: el carrito usa los mismos
export const SHIP_COST = ENVIO                    // 4,90 €

// Canales VÁLIDOS de un pedido. No es una convención: es la restricción
// `orders_channel_check` de la tabla, y un valor fuera de esta lista hace FALLAR el
// INSERT del pedido entero. (Era el caso de 'web' y 'distributor', que usaba el
// checkout: ningún pedido web podía nacer — en PayPal, además, el fallo llegaba
// DESPUÉS de cobrar y disparaba el reembolso.)
// El canal lo decide siempre el SERVIDOR: si se aceptara del cliente, un pedido web
// podría declararse 'tpv_retail' y contaminar el arqueo de caja (tpv-caja y
// tpv-stats suman las ventas del turno filtrando por canal).
export const CANALES = ['online_retail', 'online_distributor', 'tpv_retail', 'tpv_distributor']

// El order_number actúa como token de capacidad (se consulta el pedido por él
// en /api/order-lookup), así que debe ser IMPREDECIBLE. Math.random no sirve:
// 10 bytes aleatorios criptográficos en base32 → inenumerable.
export function genId(prefix = 'BM'){
  return prefix + '-' + crypto.randomBytes(10).toString('hex').toUpperCase()
}
export { round2 }

export function adminDb(){
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth:{ autoRefreshToken:false, persistSession:false } }
  )
}

// ── EMAIL (Resend) ───────────────────────────────────────
// Para el HTML del correo: lo que llega del cliente (el nombre, la dirección, la variante que va en el nombre de la línea) va escapado,
// para que nadie meta etiquetas ni enlaces en un correo que sale de pedidos@buymuscle.es. También lo usa el correo de «en camino».
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])
// La forma social de ENDORFINATE, tal como consta hoy en el Registro Mercantil; la usan el bloque legal y el pie del correo del pedido,
// y el pie del correo de «en camino», el que sale cuando el admin pasa un pedido a «enviado»: los dos pies salen de correoPie.
// No es el único sitio: las páginas del aviso legal (app/aviso-legal/page.tsx) y de la política de privacidad
// (app/politica-privacidad/page.tsx) la llevan escrita en su texto. Si cambia, se cambia aquí y en esas dos páginas.
export const FORMA_SOCIAL = 'S.L.U.'
const eur = (n) => round2(n).toFixed(2) + ' €'
// El plazo de entrega, por el código postal: 24-48 h en la provincia de Las Palmas (35); en la de Santa Cruz de Tenerife (38) y en
// cualquier otro caso, 24-72 h, para no prometer nunca menos. El mismo valor va en la línea del plazo y en el bloque legal.
export const plazoDeEntrega = (cp) => String(cp ?? '').trim().startsWith('35') ? '24-48 h' : '24-72 h'
// Los trozos que comparten el correo del pedido (sendEmail) y el de «en camino», con el mismo HTML, para que los dos se vean iguales
// y no se separen: la cabecera, el saludo, el plazo, la dirección, «Dudas» con el botón y su línea, y el pie.
export const correoCabecera = () => '<div style="background:#ff1e41;padding:24px 32px;text-align:center"><h1 style="color:white;margin:0;font-size:28px;font-weight:900;font-style:italic">BUYMUSCLE</h1></div>'
// El nombre de pila (la primera palabra, como en /pedido-confirmado), escapado y en negrita; sin nombre, solo «Hola».
export function correoHola(order){
  const nombre = String(order.customer_name ?? '').trim().split(/\s+/)[0]
  return 'Hola' + (nombre ? ' <strong>'+esc(nombre)+'</strong>' : '')
}
export const correoPlazo = (plazo) => '<p style="margin:16px 0 0;font-size:13px;color:#666">Plazo de entrega: '+plazo+' laborables desde el pago.</p>'
export const correoDireccion = (order) => '<div style="margin:24px 0;padding:16px;background:#f8f8f8"><p style="margin:0;font-size:13px;color:#666">📍 <strong>Dirección de entrega:</strong> '+esc(order.shipping_address||'')+', '+esc(order.shipping_city||'')+' '+esc(order.shipping_postal_code||'')+'</p></div>'
export const correoDudasYBoton = () => '<p style="color:#666;font-size:13px">Dudas: <strong>+34 828 048 310</strong> o <a href="mailto:tienda@buymuscle.es" style="color:#ff1e41">tienda@buymuscle.es</a></p><a href="'+SITE_URL+'/mi-cuenta" style="display:inline-block;margin-top:16px;background:#ff1e41;color:white;padding:12px 24px;text-decoration:none;font-weight:700">Ver mis pedidos</a><p style="margin:8px 0 0;font-size:12px;color:#888">Entra con este correo: te mandamos un código y no necesitas contraseña.</p>'
export const correoPie = () => '<div style="background:#111;padding:16px 32px;text-align:center"><p style="color:#666;font-size:12px;margin:0">BUYMUSCLE · ENDORFINATE, '+FORMA_SOCIAL+' · NIF B76251594 · Alcalde Manuel Amador Rodríguez 23, 35200 Telde (Las Palmas)</p></div>'
// La información de la compra que debe llevar la confirmación, entre el botón y el pie. Al distribuidor, solo el vendedor y el total.
function bloqueLegal(order, envio, plazo){
  const vinetas = [
    'Vendedor: ENDORFINATE, ' + FORMA_SOCIAL + ' (BUYMUSCLE) · NIF B76251594 · Alcalde Manuel Amador Rodríguez 23, 35200 Telde (Las Palmas) · tienda@buymuscle.es · 828 048 310.',
    'Total: ' + eur(order.total) + ' con el IGIC incluido; envío: ' + envio + '.',
  ]
  if(!String(order.channel || '').includes('distributor')) vinetas.push(
    'Entrega: solo en Canarias, en ' + plazo + ' laborables desde que se confirma el pago y, en cualquier caso, en 30 días naturales como máximo.',
    'Desistimiento: tienes 14 días naturales desde que recibes el pedido para desistir sin dar explicaciones, escribiendo a tienda@buymuscle.es. Te devolvemos todo lo que pagaste, incluido el envío; el coste directo de devolver los productos lo pagas tú. Los suplementos y alimentos con el precinto abierto no se pueden devolver, por razones de salud e higiene.',
    'Garantía: todos los productos tienen la garantía legal de 3 años desde la entrega.',
    'Reclamaciones: tienda@buymuscle.es, 828 048 310 o en la tienda. Te contestamos en 15 días como máximo.',
  )
  return '<div style="margin-top:24px;padding-top:16px;border-top:1px solid #eee;font-size:11px;color:#888;line-height:1.5">'
    + '<p style="margin:0 0 6px;font-weight:700;color:#666">Información importante sobre tu compra</p>'
    + '<ul style="margin:0;padding-left:16px">' + vinetas.map(v => '<li>' + v + '</li>').join('') + '</ul></div>'
}
async function sendEmail(order, lines){
  const key = process.env.RESEND_API_KEY
  if(!key || !order.customer_email) return
  // Cada fila con su importe (unidad × cantidad) y, debajo, el envío y, si lo hay, el descuento: así las filas suman el total.
  const celda = 'padding:8px 12px;border-bottom:1px solid #f0f0f0'
  const importe = (l) => round2(Number(l.unit_price) * Number(l.qty || 1))
  const fila = (a, cant, b) => '<tr><td style="'+celda+'">'+a+'</td><td style="'+celda+';text-align:center">'+cant+'</td><td style="'+celda+';text-align:right">'+b+'</td></tr>'
  const rows = lines.map(l => fila(esc(l.product_name||'Producto'), l.qty||1, eur(importe(l)))).join('')
  const envioNum = round2(Number(order.shipping_cost) || 0)
  const envio = envioNum > 0 ? eur(envioNum) : 'Gratis'
  // El pedido no guarda el descuento en euros (con un cupón de importe fijo, discount_pct queda en 0): es lo que falta para el total.
  const descuento = round2(lines.reduce((s, l) => s + importe(l), 0) + envioNum - Number(order.total))
  const extra = fila('Envío', '', envio) + (descuento > 0 ? fila('Descuento', '', '−' + eur(descuento)) : '')
  const plazo = plazoDeEntrega(order.shipping_postal_code)
  // Los pedidos 'pending' (transferencia/efectivo) aún no están pagados:
  // el email no debe decir "confirmado" hasta que el pago se verifique.
  const paid = order.status === 'paid'
  const subject = paid
    ? 'Pago recibido: tu pedido '+order.order_number+' está confirmado'
    : 'Pedido '+order.order_number+' recibido — pendiente de pago'
  const heading = paid ? 'Pedido confirmado ✔️' : 'Pedido recibido — pendiente de pago'
  const intro = paid
    ? 'hemos recibido el pago. Gracias por tu compra: ahora preparamos tu pedido y te lo enviamos.'
    : 'hemos recibido tu pedido. Está <strong>pendiente de pago</strong>: en breve recibirás las instrucciones para completar la transferencia.'
  // El saludo, con el nombre de pila (correoHola); sin nombre, «Hola,».
  const saludo = correoHola(order) + ', ' + intro
  const html = '<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;color:#333;max-width:600px;margin:0 auto">'+correoCabecera()+'<div style="padding:32px"><h2>'+heading+'</h2><p>'+saludo+'</p><div style="background:#f8f8f8;padding:16px;margin:20px 0"><p style="margin:0;font-size:18px;font-weight:700">Número: <span style="color:#ff1e41">'+esc(order.order_number)+'</span></p></div><table style="width:100%;border-collapse:collapse;margin:16px 0"><thead><tr style="background:#f0f0f0"><th style="padding:10px 12px;text-align:left">Producto</th><th style="padding:10px 12px;text-align:center">Cant.</th><th style="padding:10px 12px;text-align:right">Importe</th></tr></thead><tbody>'+rows+extra+'</tbody></table><div style="border-top:2px solid #ff1e41;padding-top:16px;text-align:right"><p style="margin:4px 0;font-size:18px;font-weight:700">Total: '+round2(order.total).toFixed(2)+' €</p><p style="margin:4px 0;color:#888;font-size:13px">IGIC incluido</p></div>'+correoPlazo(plazo)+correoDireccion(order)+correoDudasYBoton()+bloqueLegal(order, envio, plazo)+'</div>'+correoPie()+'</body></html>'
  // Sale de pedidos@buymuscle.es, pero quien contesta escribe a tienda@buymuscle.es, el correo que se lee (y el del bloque legal).
  await fetch('https://api.resend.com/emails',{method:'POST',headers:{'Authorization':'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({from:'BUYMUSCLE <pedidos@buymuscle.es>',to:order.customer_email,reply_to:'tienda@buymuscle.es',subject,html})}).catch(console.error)
}

// ── WHATSAPP (360dialog) ─────────────────────────────────
async function notifyWhatsApp(order){
  const phone = process.env.WHATSAPP_ADMIN_PHONE
  const wkey = process.env.WHATSAPP_360DIALOG_KEY
  if(!phone || !wkey) return
  const NL = String.fromCharCode(10)
  const msg = '*Nuevo pedido BuyMuscle*'+NL+'*Nº:* '+order.order_number+NL+'*Cliente:* '+(order.customer_name||'-')+NL+'*Total:* '+round2(order.total).toFixed(2)+' €'+NL+'*Canal:* '+(order.channel||'web')
  await fetch('https://waba.360dialog.io/v1/messages',{method:'POST',headers:{'D360-API-KEY':wkey,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:phone,type:'text',text:{body:msg}})}).catch(console.error)
}

// ── HOLDED (factura, IGIC 7%) ────────────────────────────
async function createHoldedInvoice(order, lines){
  // 🔒 Seguridad Holded: SOLO producción factura al Holded real. En preview/dev/local
  // (VERCEL_ENV != 'production') se salta con gracia — el pedido se crea igual.
  if (process.env.VERCEL_ENV !== 'production') return null
  const key = process.env.HOLDED_API_KEY
  if(!key) return null
  try{
    const isDistrib = (order.channel||'').includes('distributor')
    const serie = isDistrib ? process.env.HOLDED_SERIE_DIST_ID : process.env.HOLDED_SERIE_T_ID
    const cRes = await fetch('https://api.holded.com/api/invoicing/v1/contacts?email='+encodeURIComponent(order.customer_email||''),{headers:{key}})
    const contacts = await cRes.json()
    let contactId = contacts?.[0]?.id
    if(!contactId){
      const nc = await fetch('https://api.holded.com/api/invoicing/v1/contacts',{method:'POST',headers:{key,'Content-Type':'application/json'},body:JSON.stringify({name:order.customer_name||order.customer_email,email:order.customer_email,type:'client'})}).then(r=>r.json())
      contactId = nc?.id
    }
    const inv = {
      contactId,
      date: Math.floor(Date.now()/1000),
      notes: 'Pedido '+order.order_number,
      // Holded espera precio SIN impuesto; nuestros precios llevan IGIC incluido → desglosamos
      items: [
        ...lines.map(l => ({ name: l.product_name||'Producto', units: l.qty||1, subtotal: round2(Number(l.unit_price)/(1+IGIC)), tax: 7 })),
        // Línea de envío: sin ella la factura quedaba por debajo de lo cobrado.
        ...(Number(order.shipping_cost) > 0
          ? [{ name: 'Gastos de envío', units: 1, subtotal: round2(Number(order.shipping_cost)/(1+IGIC)), tax: 7 }]
          : []),
      ],
      ...(serie && { numSerieId: serie })
    }
    const invRes = await fetch('https://api.holded.com/api/invoicing/v1/documents/invoice',{method:'POST',headers:{key,'Content-Type':'application/json'},body:JSON.stringify(inv)}).then(r=>r.json())
    return invRes?.id || null
  }catch(e){ console.error('holded error:', e); return null }
}

// Calcula líneas y totales autoritativos a partir del carrito del cliente.
// No persiste nada: sirve también para crear la orden de PayPal por el importe correcto.
// Devuelve { ok:false, error } o { ok:true, lines, totals, couponRow, discountPct }.
export async function quoteOrder(db, { items = [], discount_code = '', distributorDiscountPct = 0, distributorLevelId = null }){
  if(!Array.isArray(items) || items.length === 0)
    return { ok:false, error:'empty_cart', status:400 }

  const productIds = [...new Set(items.map(i => Number(i.product_id ?? i.id)).filter(Boolean))]
  const { data: prods } = await db.from('products')
    .select('id,name,price_incl_tax,sale_price,on_sale,active,hide_from_distributors').in('id', productIds)
  const prodMap = new Map((prods||[]).map(p => [p.id, p]))

  // OFERTA de la semana/día (weekly_offers): % activo por producto, derivado en SERVIDOR de
  // la MISMA tabla que muestran home/OfertaDia/email → lo cobrado NO puede divergir de lo
  // anunciado. Autoritativo: el cliente no puede manipularlo. Sin oferta → mapa vacío.
  const offerMap = await activeOfferPctByProduct(db, productIds)

  // Override de % por producto para el grupo del distribuidor (manda sobre el % general).
  let distOverride = new Map()
  if(distributorLevelId && productIds.length){
    const { data: ov } = await db.from('distributor_product_discounts')
      .select('product_id,discount_pct').eq('level_id', distributorLevelId).in('product_id', productIds)
    distOverride = new Map((ov||[]).map(o => [Number(o.product_id), Number(o.discount_pct)]))
  }

  const variantIds = [...new Set(items.map(i => Number(i.variant_id)).filter(Boolean))]
  let varMap = new Map()
  if(variantIds.length){
    const { data: vars } = await db.from('product_variants')
      .select('id,product_id,price_modifier,active,attribute_values(value)').in('id', variantIds)
    varMap = new Map((vars||[]).map(v => [v.id, v]))
  }

  const lines = []
  for(const it of items){
    const pid = Number(it.product_id ?? it.id)
    const p = prodMap.get(pid)
    if(!p || p.active === false)
      return { ok:false, error:'product_unavailable:'+pid, status:400 }
    // Un distribuidor no puede comprar un producto oculto para distribución
    // (monodosis suelta, otras marcas…), aunque intente forzar el pedido por API.
    if(distributorLevelId && p.hide_from_distributors)
      return { ok:false, error:'no_disponible_distribuidor:'+pid, status:400 }
    // La cantidad, leída con Number como en la forma de create-order: un entero de 1 a 999, o 400 antes de escribir nada. Con parseInt,
    // «999000e-3» pasaba la forma como 999 y aquí contaba 999000.
    const qty = Number(it.qty ?? it.quantity ?? 1)
    if(!Number.isInteger(qty) || qty < 1 || qty > 999)
      return { ok:false, error:'forma:qty', status:400 }
    const vid = Number(it.variant_id) || null
    // La variante tiene que existir, ser de este producto y estar activa: si no, se rechaza antes de escribir nada (una de otro
    // producto cambiaría el precio con su price_modifier, y una inactiva ya no se vende). Activa = active true, lo mismo que piden la
    // ficha y el TPV para enseñarla (active=eq.true; la columna admite nulos).
    const v = vid ? varMap.get(vid) : null
    if(vid && (!v || Number(v.product_id) !== pid || v.active !== true))
      return { ok:false, error:'variant_unavailable:'+pid+':'+vid, status:400 }
    const modifier = v ? Number(v.price_modifier || 0) : 0
    // Precio retail con la regla única de lib/precio.ts (la que usan también la ficha, la marca, el buscador y comparar): la BASE
    // respeta sale_price solo si on_sale, y con la OFERTA de la semana/día (% sobre el PVP, igual que home/OfertaDia/email) se
    // queda el menor. Se COBRA el MENOR de los precios aplicables → el cliente nunca paga más que lo anunciado en ninguna
    // superficie, y los descuentos NO se apilan multiplicativos.
    const opct = offerMap.get(pid) || 0
    // Precio de DISTRIBUIDOR (override por producto > % de grupo), en SERVIDOR, sobre la base. La cuenta de la unidad, en
    // precioUnidad (lib/precio.ts): la misma con la que la ficha enseña el precio y lo mete en el carrito, modificador incluido.
    const dpct = distOverride.has(pid) ? distOverride.get(pid) : distributorDiscountPct
    const unit = precioUnidad(p, { offerPct: opct, modifier, distPct: dpct }).unidad
    lines.push({
      product_id: pid,
      variant_id: vid,
      // El nombre de la variante, de la base (la que se ha validado arriba), no el texto libre del cuerpo: de aquí va al correo, a
      // order_lines y a la línea de Holded. Sin variante, solo el producto.
      product_name: p.name + (v?.attribute_values?.value ? ' – ' + v.attribute_values.value : ''),
      qty,
      unit_price: unit,
      line_total: round2(unit * qty),
    })
  }

  const subtotalGross = round2(lines.reduce((s, l) => s + l.line_total, 0))

  let discountPct = 0, discountAmt = 0, couponRow = null
  if(discount_code){
    const { data: dc } = await db.from('discount_codes')
      .select('*').eq('code', discount_code).eq('active', true).maybeSingle()
    if(dc){
      const notExpired = !dc.expires_at || new Date(dc.expires_at) > new Date()
      const underMax = !dc.max_uses || (dc.uses || 0) < dc.max_uses
      const meetsMin = !dc.min_order || subtotalGross >= Number(dc.min_order)
      if(notExpired && underMax && meetsMin){
        couponRow = dc
        if(dc.type === 'percent' || dc.type === 'percentage'){
          discountPct = Number(dc.value)
          discountAmt = round2(subtotalGross * (discountPct / 100))
        } else {
          discountAmt = round2(Math.min(Number(dc.value), subtotalGross))
        }
      }
    }
  }

  const afterDiscount = Math.max(0, round2(subtotalGross - discountAmt))
  const shipping = afterDiscount >= SHIP_FREE_FROM ? 0 : SHIP_COST
  const totalGross = round2(afterDiscount + shipping)
  const base = round2(totalGross / (1 + IGIC))
  const taxAmount = round2(totalGross - base)

  return {
    ok:true, lines, couponRow, discountPct,
    totals: { subtotalGross, discountAmt, shipping, totalGross, base, taxAmount },
  }
}

// Comprobación de stock BEST-EFFORT previa a cobrar (líneas de quoteOrder).
// Espeja la semántica de process_order_stock (variant-aware: líneas con variante
// consumen product_variants.stock; sin variante, products.stock) para fallar ANTES
// de capturar en el caso común (qty>stock, agotado). NO es atómica con la captura
// posterior (una carrera puede colarse) → el refund post-captura es la red final.
// Devuelve { ok:true } o { ok:false, error:'sin_stock', status:409, detail }.
export async function checkStock(db, lines){
  const byProduct = new Map()  // product_id -> qty requerida (líneas SIN variante)
  const byVariant = new Map()  // variant_id -> qty requerida
  for(const l of (lines || [])){
    const qty = Number(l.qty) || 0
    if(qty <= 0) continue
    if(l.variant_id) byVariant.set(l.variant_id, (byVariant.get(l.variant_id) || 0) + qty)
    else byProduct.set(l.product_id, (byProduct.get(l.product_id) || 0) + qty)
  }

  if(byProduct.size){
    const ids = [...byProduct.keys()]
    const { data: prods } = await db.from('products').select('id,name,stock').in('id', ids)
    const pmap = new Map((prods || []).map(p => [p.id, p]))
    for(const [pid, need] of byProduct){
      const have = Number(pmap.get(pid)?.stock ?? 0)
      if(have < need)
        return { ok:false, error:'sin_stock', status:409, detail:{ product_id:pid, name:pmap.get(pid)?.name, need, have } }
    }
  }

  if(byVariant.size){
    const ids = [...byVariant.keys()]
    const { data: vars } = await db.from('product_variants').select('id,stock,product_id').in('id', ids)
    const vmap = new Map((vars || []).map(v => [v.id, v]))
    for(const [vid, need] of byVariant){
      const have = Number(vmap.get(vid)?.stock ?? 0)
      if(have < need)
        return { ok:false, error:'sin_stock', status:409, detail:{ variant_id:vid, need, have } }
    }
  }

  return { ok:true }
}

// Persiste el pedido (orders + order_lines), descuenta stock atómicamente,
// actualiza cupón/CRM y dispara notificaciones. Devuelve { ok, order_number, total }
// o { ok:false, error, status }.
// opts: { status='pending', payment_method, paypal_capture_id, channel, customer, avisosAlPagar, guardaTotal }
export async function persistOrder(db, body, opts = {}){
  // Idempotencia: si el cliente reenvía el mismo checkout (red móvil, doble
  // clic), la clave única evita un segundo pedido. Respaldada por índice
  // único parcial orders_idempotency_key_uniq.
  const idemKey = typeof body.idempotency_key === 'string' && body.idempotency_key.length >= 8
    ? body.idempotency_key.slice(0, 64) : null
  if(idemKey){
    const { data: existing } = await db.from('orders')
      .select('order_number,total').eq('idempotency_key', idemKey).maybeSingle()
    if(existing) return { ok:true, order_number: existing.order_number, total: Number(existing.total), idempotent:true }
  }

  const quote = await quoteOrder(db, { ...body, distributorDiscountPct: opts.distributorDiscountPct || 0, distributorLevelId: opts.distributorLevelId || null })
  if(!quote.ok) return quote

  const { lines, couponRow, discountPct, totals } = quote
  // El precio de cada línea, como lo cobra la caja: va en la respuesta, para que el carrito se ponga a él si no coincide.
  const lineas = lines.map(l => ({ product_id: l.product_id, variant_id: l.variant_id, unit_price: l.unit_price }))
  // La guarda del total (opts.guardaTotal, la piden las rutas del carrito). body.total_visto es el total que enseña el carrito, con el
  // envío y el cupón. Si falta, si no es un número o si la caja cobraría otro (con medio céntimo de margen, como la guarda de la tarjeta
  // en el carrito), no se escribe nada: 409 con el total, el descuento y las líneas de la caja. La repetición de un pedido ya hecho (su
  // misma clave) ha salido antes, sin comparar.
  if(opts.guardaTotal){
    const visto = body.total_visto
    if(typeof visto !== 'number' || !Number.isFinite(visto) || Math.abs(visto - totals.totalGross) >= 0.005)
      return { ok:false, error:'total_cambiado', status:409, total: totals.totalGross, descuento: totals.discountAmt, lineas }
  }
  const customer = opts.customer || body.customer || {}
  // El correo, como lo busca «Mis pedidos» (normEmail: sin espacios y en minúsculas): guardado con una mayúscula, el código no llegaba.
  const email = normEmail(customer.email) || null
  const status = opts.status || 'pending'
  const payment_method = opts.payment_method || body.payment_method || 'card'
  // Ver CANALES arriba: valor no permitido → INSERT rechazado; y nunca del cliente.
  const channel = CANALES.includes(opts.channel) ? opts.channel : 'online_retail'

  const order_number = genId()
  const { data: orderRow, error: orderErr } = await db.from('orders').insert({
    order_number,
    idempotency_key: idemKey,
    channel,
    customer_name: customer.name || null,
    customer_email: email,
    customer_phone: customer.phone || null,
    customer_nif: customer.nif || null,
    shipping_address: customer.address || null,
    shipping_city: customer.city || null,
    shipping_postal_code: customer.postal_code || null,
    shipping_province: customer.province || null,
    subtotal: totals.base,
    tax_amount: totals.taxAmount,
    shipping_cost: totals.shipping,
    total: totals.totalGross,
    discount_pct: opts.distributorDiscountPct || discountPct || 0,
    payment_method,
    status,
    paypal_capture_id: opts.paypal_capture_id || null,
    // El stock solo se descuenta cuando el pedido está pagado. Los pendientes
    // (tarjeta/transferencia/efectivo) NO reservan stock hasta confirmarse el
    // pago (se descuenta al marcarlos 'paid' en admin), para que no se pueda
    // agotar inventario sin pagar.
    stock_applied: status === 'paid',
    notes: customer.notes || null,
  }).select().single()
  if(orderErr){
    // Carrera idempotente: dos envíos simultáneos con la misma clave; el índice
    // único frena al segundo → devolvemos el pedido que sí se creó.
    if(idemKey && String(orderErr.code) === '23505' && String(orderErr.message||'').includes('idempotency')){
      const { data: existing } = await db.from('orders')
        .select('order_number,total').eq('idempotency_key', idemKey).maybeSingle()
      if(existing) return { ok:true, order_number: existing.order_number, total: Number(existing.total), idempotent:true }
    }
    throw orderErr
  }
  const orderId = orderRow.id

  const { error: linesErr } = await db.from('order_lines').insert(
    lines.map(l => ({
      order_id: orderId,
      product_id: l.product_id,
      variant_id: l.variant_id || null,
      product_name: l.product_name,
      quantity: l.qty,
      unit_price: l.unit_price,
      tax_rate: 7,
      line_total: l.line_total,
    }))
  )
  if(linesErr){
    await db.from('orders').delete().eq('id', orderId)
    throw linesErr
  }

  // Solo descontar stock si el pedido nace pagado (p. ej. PayPal capturado).
  const stockErr = status === 'paid' ? (await db.rpc('process_order_stock', {
    p_lines: lines.map(l => ({ product_id: l.product_id, variant_id: l.variant_id, qty: l.qty })),
  })).error : null
  if(stockErr){
    await db.from('order_lines').delete().eq('order_id', orderId)
    await db.from('orders').delete().eq('id', orderId)
    const msg = String(stockErr.message || stockErr)
    if(msg.includes('INSUFFICIENT_STOCK'))
      return { ok:false, error:'sin_stock', status:409 }
    throw stockErr
  }

  // NOTA best-effort: el query builder de supabase-js (v2) es "thenable" pero NO
  // implementa .catch() → `builder.catch(()=>{})` lanzaba "catch is not a function"
  // DESPUÉS de insertar el pedido, así que el checkout devolvía 500 y se saltaba
  // email de confirmación + Holded, y ni el customer ni el abandoned_cart se
  // tocaban (la query nunca llegaba a await). Fix: await dentro de try/catch.
  if(couponRow){
    // Incremento atómico (uses = uses + 1) vía RPC: un update leído-y-escrito
    // permitía superar max_uses con pedidos simultáneos.
    try { await db.rpc('increment_coupon_uses', { p_id: couponRow.id }) } catch {}
  }

  if(email){
    try {
      await db.from('customers').upsert({
        email,
        name: customer.name || '',
        phone: customer.phone || '',
        last_order_date: new Date().toISOString(),
      }, { onConflict: 'email' })
    } catch {}
    // Si dejó un carrito abandonado registrado, marcarlo recuperado para que
    // el cron no le mande el email de "olvidaste tu carrito" tras comprar.
    try {
      await db.from('abandoned_carts')
        .update({ recovered: true })
        .eq('email', email)
        .eq('recovered', false)
    } catch {}
  }

  const orderObj = { ...orderRow }
  const linesForNotif = lines
  // Tarjeta y Bizum (Redsys, avisosAlPagar) nacen «pending» y aún no se han cobrado: ni correo, ni WhatsApp, ni factura al crearlos.
  // Van con la notificación de Redsys, una sola vez, al pasar a «paid» (avisosDePagado). Transferencia, efectivo y PayPal: aquí, y se
  // esperan (como mucho esperaAvisosMs) para que la factura guarde su id antes de contestar: sin el await, Vercel puede parar la función
  // al contestar, y el update de la factura (perezoso, como todo el constructor de supabase-js) no llegaba a ejecutarse.
  if(!opts.avisosAlPagar) await avisos(db, orderObj, linesForNotif, orderId, opts.esperaAvisosMs ?? 6000)

  // lineas: el precio de cada línea, para que el carrito se ponga al de la caja si no coinciden (la guarda de /api/redsys/create).
  return { ok:true, order_number, total: totals.totalGross, descuento: totals.discountAmt, lineas }
}

// ── AVISOS DE UN PEDIDO QUE SE ACABA DE PAGAR (tarjeta y Bizum) ──────
// Los llama la notificación de Redsys solo cuando gana el paso de «pending» a «paid», así que salen una vez aunque Redsys repita la
// notificación: el correo de «Pedido confirmado», el WhatsApp y la factura de Holded (que sigue sin facturar fuera de producción).
// Cada uno por su lado: si uno falla o tarda, los demás siguen; y no se espera más de esperaMs, para contestar a Redsys a tiempo.
export async function avisosDePagado(db, orderId, esperaMs = 8000){
  const { data: order } = await db.from('orders').select('*').eq('id', orderId).single()
  if(!order) return 'sin_pedido'
  const { data: ol } = await db.from('order_lines').select('product_name,quantity,unit_price').eq('order_id', orderId).order('id')
  const lines = (ol || []).map(l => ({ product_name: l.product_name, qty: l.quantity, unit_price: l.unit_price }))
  return avisos(db, order, lines, orderId, esperaMs)
}

// Los avisos de un pedido: el correo, el WhatsApp y la factura de Holded, que guarda su id en el pedido. Cada uno por su lado (si uno
// falla o tarda, los demás siguen), y sin esperar más de esperaMs. Devuelve lo de Promise.allSettled, o 'tope'.
async function avisos(db, order, lines, orderId, esperaMs){
  const factura = createHoldedInvoice(order, lines).then(async hid => {
    if(hid) await db.from('orders').update({ holded_invoice_id: hid, holded_synced_at: new Date().toISOString() }).eq('id', orderId)
    return hid
  })
  return conTope(Promise.allSettled([sendEmail(order, lines), notifyWhatsApp(order), factura]), esperaMs)
}

// Espera una promesa, pero no más de ms: lo que llegue antes, ella o 'tope'. La usan los avisos y el TPV.
export async function conTope(promesa, ms){
  let reloj
  const tope = new Promise(r => { reloj = setTimeout(() => r('tope'), ms) })
  try { return await Promise.race([promesa, tope]) }
  finally { clearTimeout(reloj) }
}
