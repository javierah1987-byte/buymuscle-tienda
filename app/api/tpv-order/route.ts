// @ts-nocheck
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { tpvAuthorized } from '@/lib/tpvAuth'
import { normEmail } from '@/lib/misPedidosOtp'
import { TOPE_DESCUENTO_TPV, topeDescuento } from '@/lib/tpvDescuento'
import { CANALES_DE_LA_CAJA } from '@/lib/tpvCanales'
import crypto from 'crypto'

export const dynamic = 'force-dynamic'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

const IGIC = 0.07           // Canarias: IGIC general 7%
const FORMAS_DE_PAGO = ['efectivo', 'tarjeta', 'bizum', 'mixto']   // las de la pantalla de la caja

// Aleatorio criptográfico: 'BM-TPV-'+Date.now() era enumerable (cualquiera
// adivinaba números de ticket cercanos y los consultaba en /api/order-lookup).
function genId(){ return 'BM-TPV-' + crypto.randomBytes(8).toString('hex').toUpperCase() }
function round2(n){ return Math.round((Number(n) + Number.EPSILON) * 100) / 100 }

// La caja no llama a Holded: la factura de la venta no se pide desde aquí.

// ── POST /api/tpv-order ──────────────────────────────────
export async function POST(req){
  try{
    if(!(await tpvAuthorized())) return NextResponse.json({ ok:false, error:'no_autorizado' }, { status:401 })
    if(!SERVICE_KEY) return NextResponse.json({ ok:false, error:'server_misconfigured' }, { status:500 })
    const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth:{ autoRefreshToken:false, persistSession:false } })

    const body = await req.json()
    const {
      items = [],
      discount_pct = 0,
      payment_method = 'efectivo',
      payment_breakdown = null,   // compra mixta: { tarjeta, bizum } (el efectivo es el resto)
      customer = {},
      channel = 'tpv_retail',
    } = body

    if(!Array.isArray(items) || items.length === 0)
      return NextResponse.json({ ok:false, error:'empty_cart' }, { status:400 })

    // Solo las cuatro formas de pago de la caja. Otra (un «vale», una de la web) no cuadraría en el cierre Z, que la sumaría a la tarjeta.
    if(!FORMAS_DE_PAGO.includes(payment_method))
      return NextResponse.json({ ok:false, error:'forma_de_pago_no_valida' }, { status:400 })

    // Solo los dos canales de la caja (lib/tpvCanales.ts), los que cuenta el cierre Z. Con otro (el de la web…), la venta quedaría pagada
    // y bajaría el stock, pero ningún Z la contaría. Lo demás, 400 sin escribir nada.
    if(!CANALES_DE_LA_CAJA.includes(channel))
      return NextResponse.json({ ok:false, error:'canal_no_valido' }, { status:400 })

    // Un descuento por encima del tope se rechaza, no se topa en silencio. La pantalla nunca lo manda (ya lo topa), así que solo llega de
    // una pantalla vieja o de una llamada a mano; toparlo aquí dejaría el total de esa pantalla distinto del que se cobra.
    const descuentosPedidos = [discount_pct, ...items.map(i => i?.discount_pct)].filter(d => d != null && d !== '')
    if(descuentosPedidos.some(d => Number(d) > TOPE_DESCUENTO_TPV))
      return NextResponse.json({ ok:false, error:'descuento_sobre_el_tope' }, { status:400 })

    // Sin una caja abierta no se vende: el cierre Z cuenta desde la apertura, así que esa venta no entraría en ningún Z.
    const { data: caja, error: cajaErr } = await db.from('caja_sessions').select('id').is('closed_at', null).limit(1).maybeSingle()
    if(cajaErr) throw cajaErr
    if(!caja) return NextResponse.json({ ok:false, error:'caja_cerrada' }, { status:409 })

    // Tope del descuento manual del TPV (lib/tpvDescuento.ts), el mismo que aplica la pantalla.
    const disc = topeDescuento(discount_pct)

    // 1. Precios autoritativos desde BD (evita manipulación del cliente)
    const productIds = [...new Set(items.map(i => Number(i.product_id ?? i.id)).filter(Boolean))]
    const { data: prods } = await db.from('products')
      .select('id,name,price_incl_tax,sale_price,on_sale,active').in('id', productIds)
    const prodMap = new Map((prods||[]).map(p => [p.id, p]))

    const variantIds = [...new Set(items.map(i => Number(i.variant_id)).filter(Boolean))]
    let varMap = new Map()
    if(variantIds.length){
      const { data: vars } = await db.from('product_variants')
        .select('id,product_id,price_modifier,active,attribute_values(value)').in('id', variantIds)
      varMap = new Map((vars||[]).map(v => [v.id, v]))
    }

    // 2. Construir líneas autoritativas (descuento aplicado en servidor)
    const lines = []
    for(const it of items){
      const pid = Number(it.product_id ?? it.id)
      const p = prodMap.get(pid)
      if(!p || p.active === false)
        return NextResponse.json({ ok:false, error:'product_unavailable:'+pid }, { status:400 })
      // Las unidades, con la regla de la web (lib/orderCore.ts): un entero de 1 a 999, o 400 antes de escribir nada. Con «abc»,
      // Math.max(1, parseInt(…)) daba NaN, y el total salía NaN.
      const qty = Number(it.qty ?? it.quantity ?? 1)
      if(!Number.isInteger(qty) || qty < 1 || qty > 999)
        return NextResponse.json({ ok:false, error:'forma:qty' }, { status:400 })
      let unit = (p.on_sale && p.sale_price) ? Number(p.sale_price) : Number(p.price_incl_tax)
      const vid = Number(it.variant_id) || null
      // La variante, como en la web (lib/orderCore.ts): que exista, sea de este producto y esté activa; si no, no se escribe nada.
      const v = vid ? varMap.get(vid) : null
      if(vid && (!v || Number(v.product_id) !== pid || v.active !== true))
        return NextResponse.json({ ok:false, error:'variant_unavailable:'+pid+':'+vid }, { status:400 })
      if(v) unit += Number(v.price_modifier || 0)
      // Descuento por LÍNEA si viene (sobreescribe el global); clampado igual que el global.
      const lineDiscPct = it.discount_pct != null ? topeDescuento(it.discount_pct) : disc
      unit = round2(unit * (1 - lineDiscPct / 100))
      // Validación: si el cliente envió un precio y no coincide con el autoritativo, log (posible manipulación)
      const clientUnit = Number(it.unit_price ?? it.price)
      if(!isNaN(clientUnit) && Math.abs(round2(clientUnit) - unit) > 0.01)
        console.warn('[tpv-order] precio cliente != autoritativo', { product_id: pid })   // sin importes en el registro
      lines.push({
        product_id: pid,
        variant_id: vid,
        // El nombre de la variante, de la base, como en la web (lib/orderCore.ts); el que manda el navegador no se usa.
        product_name: p.name + (v?.attribute_values?.value ? ' – ' + v.attribute_values.value : ''),
        qty,
        unit_price: unit,
        line_total: round2(unit * qty),
      })
    }

    // 3. Totales (precios con IGIC incluido → desglose hacia dentro, sin envío)
    const totalGross = round2(lines.reduce((s, l) => s + l.line_total, 0))
    const base = round2(totalGross / (1 + IGIC))
    const taxAmount = round2(totalGross - base)

    // 3-bis. Pago MIXTO (compra mixta TPV): el cliente manda cuánto va por tarjeta/bizum;
    // el EFECTIVO es el RESTO, calculado sobre el total AUTORITATIVO del servidor (no se
    // confía en el importe de efectivo del cliente). Se guarda el desglose para que el
    // arqueo cuente la parte de efectivo correctamente. Sin mixto → breakdown = null.
    let breakdown = null
    if(payment_method === 'mixto'){
      const bTarjeta = round2(Math.max(0, Number(payment_breakdown?.tarjeta) || 0))
      const bBizum   = round2(Math.max(0, Number(payment_breakdown?.bizum) || 0))
      if(bTarjeta + bBizum > totalGross + 0.01)
        return NextResponse.json({ ok:false, error:'mixto_supera_total' }, { status:400 })
      const bEfectivo = round2(totalGross - bTarjeta - bBizum)
      breakdown = { efectivo: bEfectivo, tarjeta: bTarjeta, bizum: bBizum }
    }

    // 4. Crear pedido (status 'paid' = venta presencial cobrada)
    // El correo, como lo busca «Mis pedidos» (normEmail: sin espacios y en minúsculas).
    const correo = normEmail(customer.email)
    const order_number = genId()
    const { data: orderRow, error: orderErr } = await db.from('orders').insert({
      order_number,
      channel,
      customer_name: customer.name || 'Venta directa',
      customer_email: correo || 'tpv@buymuscle.es',
      customer_nif: customer.nif || null,
      subtotal: base,
      tax_amount: taxAmount,
      shipping_cost: 0,
      total: totalGross,
      discount_pct: disc,
      payment_method,
      payment_breakdown: breakdown,
      status: 'paid',
      // Venta presencial ya cobrada: el stock se descuenta aquí mismo (paso 6),
      // así que se marca aplicado para que un cambio de estado posterior en
      // admin no lo vuelva a descontar.
      stock_applied: true,
      notes: 'TPV · ' + payment_method + (customer.name ? ' · ' + customer.name : ''),
    }).select().single()
    if(orderErr) throw orderErr
    const orderId = orderRow.id

    // 5. Líneas del pedido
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

    // 6. Descontar stock de forma atómica (revierte el pedido si falta stock)
    const { error: stockErr } = await db.rpc('process_order_stock', {
      p_lines: lines.map(l => ({ product_id: l.product_id, variant_id: l.variant_id, qty: l.qty })),
    })
    if(stockErr){
      await db.from('order_lines').delete().eq('order_id', orderId)
      await db.from('orders').delete().eq('id', orderId)
      const msg = String(stockErr.message || stockErr)
      if(msg.includes('INSUFFICIENT_STOCK'))
        return NextResponse.json({ ok:false, error:'sin_stock' }, { status:409 })
      throw stockErr
    }

    // 7. CRM: upsert cliente si dio email/NIF (best-effort). En try/catch: el constructor de supabase-js no tiene .catch(), y un
    // .catch() aquí lanzaba con la venta ya guardada (el TPV recibía un 500 y la factura no se pedía).
    if(correo && correo !== 'tpv@buymuscle.es'){
      try {
        await db.from('customers').upsert({
          email: correo,
          name: customer.name || '',
          last_order_date: new Date().toISOString(),
        }, { onConflict: 'email' })
      } catch {}
    }

    return NextResponse.json({
      ok:true,
      order_number,
      created_at: orderRow.created_at,   // la fecha y la hora de la venta, para el ticket
      total: totalGross,
      subtotal: base,
      igic: taxAmount,
      lines: lines.map(l => ({ name: l.product_name, qty: l.qty, unit_price: l.unit_price, subtotal: l.line_total })),
    })
  }catch(e){
    // Solo el código: el error entero puede llevar datos del cliente o importes.
    console.error('tpv-order error:', e?.code || e?.name || 'sin_codigo')
    return NextResponse.json({ ok:false, error:String(e?.message || e) }, { status:500 })
  }
}
