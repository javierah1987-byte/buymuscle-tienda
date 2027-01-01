// @ts-nocheck
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getAdminUser } from '@/lib/adminAuth'
import { esc, plazoDeEntrega, correoCabecera, correoHola, correoPlazo, correoDireccion, correoDudasYBoton, correoPie } from '@/lib/orderCore'

export const dynamic = 'force-dynamic'

const svc = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
)

// POST { id, status } — cambia el estado de un pedido. Al pasar a 'paid' por
// primera vez (stock_applied=false) descuenta el stock de forma atómica una
// sola vez. Guardado por admin. Devuelve { ok } o { ok:false, error }.
export async function POST(req: Request) {
  const admin = await getAdminUser()
  if (!admin) return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 401 })

  let body: any
  try { body = await req.json() } catch { return NextResponse.json({ ok: false, error: 'JSON invalido' }, { status: 400 }) }

  const id = body?.id
  const status = body?.status
  if (!id || !status) return NextResponse.json({ ok: false, error: 'id y status obligatorios' }, { status: 400 })

  const db = svc()

  // Sin tracking_number: la tabla orders no tiene columna de seguimiento, y pedirla hacía fallar esta consulta (500 sin cambiar nada).
  // La dirección y el código postal, para el correo de «en camino»: la dirección de entrega y el plazo.
  const { data: order, error: oe } = await db.from('orders')
    .select('id,status,stock_applied,customer_email,customer_name,order_number,total,shipping_address,shipping_city,shipping_postal_code').eq('id', id).maybeSingle()
  if (oe) return NextResponse.json({ ok: false, error: oe.message }, { status: 500 })
  if (!order) return NextResponse.json({ ok: false, error: 'pedido_no_encontrado' }, { status: 404 })

  const update: any = { status }

  // Transición a 'paid' sin stock aún aplicado → descontar una sola vez.
  if (status === 'paid' && !order.stock_applied) {
    const { data: lines } = await db.from('order_lines')
      .select('product_id,variant_id,quantity').eq('order_id', id)
    const { error: stockErr } = await db.rpc('process_order_stock', {
      p_lines: (lines || []).map((l: any) => ({ product_id: l.product_id, variant_id: l.variant_id, qty: l.quantity })),
    })
    if (stockErr) {
      const msg = String(stockErr.message || stockErr)
      // No cambiamos el estado si no hay stock para servir el pedido.
      if (msg.includes('INSUFFICIENT_STOCK'))
        return NextResponse.json({ ok: false, error: 'sin_stock' }, { status: 409 })
      return NextResponse.json({ ok: false, error: msg }, { status: 500 })
    }
    update.stock_applied = true
  }

  const { error: ue } = await db.from('orders').update(update).eq('id', id)
  if (ue) return NextResponse.json({ ok: false, error: ue.message }, { status: 500 })

  // Aviso de envío al cliente (best-effort: nunca rompe el cambio de estado).
  if (status === 'shipped' && order.status !== 'shipped') {
    try { await sendShippedEmail(order) } catch (e) { console.error('shipped email error:', e) }
  }

  return NextResponse.json({ ok: true, stock_applied: update.stock_applied ?? order.stock_applied })
}

// Correo de «en camino», vía Resend. Se arma con los trozos del correo del pedido (lib/orderCore.ts), para que los dos se vean
// iguales: la cabecera, el saludo con el nombre de pila, el plazo por el código postal, la dirección, «Dudas» con el botón y el pie.
// Lo que sale del pedido va escapado. Sin bloque legal: ese va en la confirmación. Best-effort: si falta la key o falla la
// petición, no pasa nada.
async function sendShippedEmail(order: any) {
  const key = process.env.RESEND_API_KEY
  if (!key || !order?.customer_email) return
  const html = '<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;color:#333;max-width:600px;margin:0 auto">' + correoCabecera() + '<div style="padding:32px"><h2>🚚 ¡Tu pedido está en camino!</h2><p>' + correoHola(order) + ', ya hemos enviado tu pedido.</p><div style="background:#f8f8f8;padding:16px;margin:20px 0"><p style="margin:0;font-size:18px;font-weight:700">Número: <span style="color:#ff1e41">' + esc(order.order_number) + '</span></p>' + (order.total != null ? '<p style="margin:8px 0 0;font-size:14px;color:#666">Total: <strong>' + Number(order.total).toFixed(2) + ' €</strong></p>' : '') + '</div>' + correoPlazo(plazoDeEntrega(order.shipping_postal_code)) + correoDireccion(order) + correoDudasYBoton() + '</div>' + correoPie() + '</body></html>'
  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: 'BUYMUSCLE <pedidos@buymuscle.es>',
      to: order.customer_email,
      // Sale de pedidos@buymuscle.es, pero quien contesta escribe a tienda@buymuscle.es, como en el correo del pedido.
      reply_to: 'tienda@buymuscle.es',
      subject: 'En camino: tu pedido ' + order.order_number + ' ya ha salido',
      html,
    }),
  }).catch(console.error)
}
