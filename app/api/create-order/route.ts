// @ts-nocheck
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { adminDb, persistOrder } from '@/lib/orderCore'

export const dynamic = 'force-dynamic'
// Espera a los avisos (correo, WhatsApp, factura) hasta 6 s antes de contestar: margen para no cortarlos a medias.
export const maxDuration = 20

// Resuelve el descuento de distribuidor a partir del token de sesión Supabase
// que el checkout adjunta en la cabecera Authorization. El % NUNCA se acepta del
// cliente: se valida el token contra Supabase Auth, se obtiene el usuario y se
// lee su grupo con service role (bypassa RLS). Sin token válido → cliente retail.
async function resolveDistributor(db, req){
  try{
    const authz = req.headers.get('authorization') || ''
    const token = authz.startsWith('Bearer ') ? authz.slice(7).trim() : ''
    if(!token || token === process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return { pct: 0, channel: 'online_retail' }
    const anon = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } }
    )
    const { data: { user } } = await anon.auth.getUser(token)
    if(!user) return { pct: 0, channel: 'online_retail' }
    const { data } = await db.from('distributors')
      .select('level_id,active,distributor_levels(discount_pct)').eq('user_id', user.id).maybeSingle()
    if(!data || data.active === false) return { pct: 0, levelId: null, channel: 'online_retail' }
    const pct = Number(data.distributor_levels?.discount_pct) || 0
    return { pct, levelId: data.level_id ?? null, channel: 'online_distributor' }
  }catch{ return { pct: 0, levelId: null, channel: 'online_retail' } }
}

// POST /api/create-order — checkout web, solo de un distribuidor con sesión y por
// transferencia. Crea el pedido como 'pending' (pago no verificado). Aplica el
// descuento de grupo del distribuidor en SERVIDOR y marca el canal
// 'online_distributor' (→ serie B2B en Holded; el `.includes('distributor')` de
// orderCore lo detecta igual). Los canales válidos están en CANALES (lib/orderCore):
// son los de la restricción orders_channel_check, y usar otro tumbaba el INSERT.
// El pago verificado por PayPal va por /api/paypal/capture.
export async function POST(req){
  try{
    if(!process.env.SUPABASE_SERVICE_ROLE_KEY)
      return NextResponse.json({ ok:false, error:'server_misconfigured' }, { status:500 })
    const db = adminDb()
    const body = await req.json()

    const dist = await resolveDistributor(db, req)
    // Solo un distribuidor con sesión y por transferencia: es lo único que la tienda manda por aquí (un particular paga con tarjeta o
    // Bizum, por /api/redsys/create, y PayPal va por /api/paypal). Sin esto, cualquiera podía crear pedidos «pending», con el método que
    // quisiera, y hacer salir sus correos, WhatsApp y facturas. Antes de escribir nada.
    if(dist.channel !== 'online_distributor')
      return NextResponse.json({ ok:false, error:'solo_distribuidores' }, { status:401 })
    if(body?.payment_method !== 'transfer')
      return NextResponse.json({ ok:false, error:'solo_transferencia' }, { status:403 })

    const res = await persistOrder(db, body, {
      status: 'pending',
      payment_method: 'transfer',
      channel: dist.channel,
      distributorDiscountPct: dist.pct,
      distributorLevelId: dist.levelId,
    })
    if(!res.ok) return NextResponse.json(res, { status: res.status || 400 })
    return NextResponse.json({ ok:true, order_number: res.order_number, total: res.total })
  }catch(e){
    console.error('create-order error:', e)
    return NextResponse.json({ ok:false, error:String(e?.message || e) }, { status:500 })
  }
}
