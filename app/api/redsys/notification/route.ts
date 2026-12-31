// @ts-nocheck
import { NextResponse } from 'next/server'
import { adminDb, avisosDePagado } from '@/lib/orderCore'
import { redsysConfigured, verifyRedsysNotification } from '@/lib/redsys'

export const dynamic = 'force-dynamic'
// Al pagarse espera a los avisos (correo, WhatsApp, factura) hasta 8 s: margen para no cortarlos a medias.
export const maxDuration = 20

// POST /api/redsys/notification — notificación server-to-server de Redsys tras el
// pago. Verifica la FIRMA (si no cuadra → 403) y, si el pago está autorizado, marca el
// pedido 'paid', descuenta el stock y manda los avisos UNA sola vez. Idempotente: Redsys
// puede reenviar la misma notificación. El nº de pedido interno llega en
// MerchantData (lo pusimos al crear). INACTIVO hasta configurar REDSYS_*.
export async function POST(req){
  try{
    if(!redsysConfigured()) return NextResponse.json({ ok:false, error:'redsys_no_configurado' }, { status:503 })

    // Redsys envía application/x-www-form-urlencoded
    const form = await req.formData()
    const payload = {
      Ds_SignatureVersion: form.get('Ds_SignatureVersion'),
      Ds_MerchantParameters: form.get('Ds_MerchantParameters'),
      Ds_Signature: form.get('Ds_Signature'),
    }
    if(!payload.Ds_MerchantParameters || !payload.Ds_Signature)
      return NextResponse.json({ ok:false, error:'payload_invalido' }, { status:400 })

    // La firma es la barrera: sin ella, cualquiera podría marcar pedidos pagados.
    const v = verifyRedsysNotification(payload)
    if(!v.ok) return NextResponse.json({ ok:false, error:'firma_invalida' }, { status:403 })

    const orderNumber = v.merchantData
    if(!orderNumber) return NextResponse.json({ ok:false, error:'sin_referencia' }, { status:400 })

    const db = adminDb()
    const { data: order } = await db.from('orders')
      .select('id,status,stock_applied').eq('order_number', orderNumber).maybeSingle()
    if(!order) return NextResponse.json({ ok:false, error:'pedido_no_encontrado' }, { status:404 })

    // Pago NO autorizado (KO): dejamos el pedido 'pending' para que el cliente
    // pueda reintentar. Respondemos 200 igualmente (Redsys sólo espera un 200).
    if(!v.paid) return new NextResponse('OK', { status:200 })

    // Pago autorizado. Redsys puede repetir la notificación, y dos pueden llegar a la vez: cada paso se reclama con un update
    // condicional y lo hace solo quien lo gana. El paso de «pending» a «paid» lleva el correo de «Pedido confirmado», el WhatsApp y la
    // factura (avisosDePagado), una sola vez; un fallo o una espera de esos avisos no cambia el «paid» ni la respuesta a Redsys.
    let pagado = false
    if(order.status === 'pending'){
      const { data: gana } = await db.from('orders').update({ status:'paid' }).eq('id', order.id).eq('status', 'pending').select('id')
      pagado = (gana || []).length === 1
    } else if(order.status !== 'paid') console.error('redsys/notification: pago autorizado de un pedido en estado', order.status, orderNumber)
    // El stock, también una sola vez: se reclama stock_applied antes de descontar y se suelta si falla. Si faltara stock, el pedido
    // queda 'paid' con stock_applied=false: el admin lo ve pendiente de aplicar y lo concilia (una repetición lo vuelve a intentar).
    if((pagado || order.status === 'paid') && !order.stock_applied){
      const { data: toma } = await db.from('orders').update({ stock_applied:true }).eq('id', order.id).not('stock_applied', 'is', true).select('id')
      if((toma || []).length === 1){
        const { data: lines } = await db.from('order_lines')
          .select('product_id,variant_id,quantity').eq('order_id', order.id)
        const { error: stockErr } = await db.rpc('process_order_stock', {
          p_lines: (lines||[]).map(l => ({ product_id:l.product_id, variant_id:l.variant_id, qty:l.quantity })),
        })
        if(stockErr) await db.from('orders').update({ stock_applied:false }).eq('id', order.id)
      }
    }
    if(pagado){
      try { await avisosDePagado(db, order.id) } catch(e){ console.error('redsys/notification avisos:', e) }
    }

    return new NextResponse('OK', { status:200 })
  }catch(e){
    console.error('redsys/notification error:', e)
    // 200 para que Redsys no reintente en bucle por un fallo transitorio nuestro;
    // el pedido queda 'pending' y se puede conciliar a mano.
    return new NextResponse('OK', { status:200 })
  }
}
