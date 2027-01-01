// @ts-nocheck
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { tpvAuthorized } from '@/lib/tpvAuth'
import { getAdminUser } from '@/lib/adminAuth'
import { cajaDeLaDevolucion, formaDeDevolverLaVenta } from '@/lib/tpvDevoluciones'
import { CANALES_DE_LA_CAJA } from '@/lib/tpvCanales'

export const dynamic = 'force-dynamic'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

// Autorizado si hay PIN de TPV (cookie) O sesión de admin (allowlist),
// mismo patrón dual que /api/tpv-caja.
async function authorized(){
  return (await tpvAuthorized()) || !!(await getAdminUser())
}

// La caja no llama a Holded: la rectificativa de la devolución no se pide desde aquí.

// POST /api/tpv-return → procesa una devolución (registra + repone stock)
// body: { order_number, items:[{line_id,qty_dev}], method, motivo }
//
// TODO el trabajo con integridad (tope de lo ya devuelto, importes autoritativos,
// registro y reposición de stock) ocurre dentro de la función process_return, en UNA
// transacción y con la fila del pedido bloqueada. Antes se hacía en 4 pasos sueltos
// desde aquí: el stock se reponía leyendo-y-escribiendo (dos devoluciones a la vez
// perdían una reposición) y el tope se comprobaba fuera de transacción (dos a la vez
// devolvían dos veces lo mismo = doble reembolso). Ver la migración
// supabase/migrations/20260724_process_return_atomic.sql.
// Lo que el cliente manda de `items` solo se usa como SELECCIÓN (qué línea, cuánto);
// el precio y el máximo devolvible los pone la BD desde order_lines.
export async function POST(req){
  try{
    if(!(await authorized())) return NextResponse.json({ ok:false, error:'no_autorizado' }, { status:401 })
    if(!SERVICE_KEY) return NextResponse.json({ ok:false, error:'server_misconfigured' }, { status:500 })
    const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth:{ autoRefreshToken:false, persistSession:false } })

    const body = await req.json()
    const { order_number = '', items = [], method = 'efectivo', motivo = '' } = body
    if(!order_number || !Array.isArray(items) || items.length === 0)
      return NextResponse.json({ ok:false, error:'invalid_request' }, { status:400 })

    // Solo para localizar el pedido, su forma de pago y su canal.
    // Las reglas de negocio (estado reembolsable, tope por línea) las decide la función.
    const { data: order } = await db.from('orders')
      .select('id,order_number,status,payment_method,channel').eq('order_number', String(order_number).toUpperCase()).maybeSingle()
    if(!order) return NextResponse.json({ ok:false, error:'order_not_found' }, { status:404 })

    // La forma de devolver. Una venta de la caja (lib/tpvCanales.ts), solo con la suya, como el panel: una venta con tarjeta no se
    // devuelve en efectivo; la de un mixto, en efectivo (lib/tpvDevoluciones.ts). Un pedido de la web: en efectivo, con tarjeta o por
    // Bizum (desde la caja), o con su propia forma (el panel). «vale» no: no hay vales. Lo demás, 400 sin escribir nada.
    const forma = typeof method === 'string' ? method : ''
    const valida = CANALES_DE_LA_CAJA.includes(order.channel)
      ? forma === formaDeDevolverLaVenta(order.payment_method)
      : ['efectivo', 'tarjeta', 'bizum'].includes(forma) || forma === order.payment_method
    if(!forma || !valida)
      return NextResponse.json({ ok:false, error:'forma_de_devolucion_no_valida' }, { status:400 })

    // La devolución que resta el cierre Z (la que devuelve el dinero desde la caja, lib/tpvDevoluciones.ts) necesita una caja abierta,
    // venga de la caja o del panel, como la venta: con la caja cerrada no entraría en ningún Z. La de un pedido de la web con su forma
    // (redsys, transferencia, PayPal), desde el panel, no pasa por la caja y no la necesita. Sin caja abierta, 409 sin escribir nada.
    if(cajaDeLaDevolucion(forma)){
      const { data: caja, error: cajaErr } = await db.from('caja_sessions').select('id').is('closed_at', null).limit(1).maybeSingle()
      if(cajaErr) throw cajaErr
      if(!caja) return NextResponse.json({ ok:false, error:'caja_cerrada' }, { status:409 })
    }

    const { data: dev, error: devErr } = await db.rpc('process_return', {
      p_order_id: order.id,
      p_items: items.map(i => ({ line_id: i.line_id, qty_dev: parseInt(i.qty_dev) || 0 })),
      p_method: forma,
      p_motivo: motivo,
      p_operator: 'TPV',
    })
    if(devErr){
      const msg = String(devErr.message || devErr)
      if(msg.includes('ORDER_NOT_FOUND'))      return NextResponse.json({ ok:false, error:'order_not_found' }, { status:404 })
      if(msg.includes('ORDER_NOT_REFUNDABLE')) return NextResponse.json({ ok:false, error:'pedido_no_reembolsable' }, { status:400 })
      // NO_ITEMS: nada devolvible (ya se devolvió todo, cantidades a 0 o líneas de otro pedido).
      if(msg.includes('NO_ITEMS'))             return NextResponse.json({ ok:false, error:'no_items' }, { status:400 })
      throw devErr
    }

    const itemsDev = dev?.items || []
    const totalDev = Number(dev?.total || 0)

    return NextResponse.json({ ok:true, total: totalDev, method: forma, items: itemsDev })
  }catch(e){
    // Solo el código: el error entero puede llevar datos del cliente o importes.
    console.error('tpv-return error:', e?.code || e?.name || 'sin_codigo')
    return NextResponse.json({ ok:false, error:String(e?.message || e) }, { status:500 })
  }
}
