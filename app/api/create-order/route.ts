// @ts-nocheck
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { adminDb, persistOrder } from '@/lib/orderCore'
import { normEmail } from '@/lib/misPedidosOtp'

export const dynamic = 'force-dynamic'
// Espera a los avisos (correo, WhatsApp, factura) hasta 6 s antes de contestar: margen para no cortarlos a medias.
export const maxDuration = 20

// El distribuidor, a partir del token de sesión Supabase que el checkout adjunta en
// la cabecera Authorization. El % NUNCA se acepta del cliente: se valida el token
// contra Supabase Auth, se obtiene el usuario y se lee su grupo con service role
// (bypassa RLS). Falla cerrada: sin token, con uno que no vale o sin una fila de distribuidor activa (active === true; un nulo no pasa), no.
// Devuelve { ok:true, email, pct, levelId } o { ok:false, status, error }. El correo, el de la cuenta (getUser), nunca el del cuerpo;
// y normalizado como lo guarda persistOrder (normEmail), para que el tope y la repetición encuentren sus pedidos aunque lleve mayúsculas.
async function distribuidorConSesion(db, req){
  const authz = req.headers.get('authorization') || ''
  const token = authz.startsWith('Bearer ') ? authz.slice(7).trim() : ''
  if(!token || token === process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return { ok:false, status:401, error:'sin_sesion' }
  try{
    const anon = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } }
    )
    const { data: { user } } = await anon.auth.getUser(token)
    if(!user?.email) return { ok:false, status:401, error:'sin_sesion' }
    const { data, error } = await db.from('distributors')
      .select('level_id,active,distributor_levels(discount_pct)').eq('user_id', user.id).maybeSingle()
    if(error) throw error
    if(!data || data.active !== true) return { ok:false, status:403, error:'solo_distribuidores' }
    return { ok:true, email: normEmail(user.email), pct: Number(data.distributor_levels?.discount_pct) || 0, levelId: data.level_id ?? null }
  }catch(e){ console.error('create-order sesión:', e); return { ok:false, status:401, error:'sin_sesion' } }
}

// Límites de forma (400): el método, si viene, solo «transfer»; los campos del cliente con su largo; el CP, de 5 cifras; de 1 a 50
// líneas, y cada cantidad, un entero de 1 a 999. Devuelve el error, o null si vale.
const LARGOS = { name:100, address:200, city:80, province:80, phone:20, nif:15, notes:500 }
function formaDelPedido(body){
  if(!body || typeof body !== 'object') return 'forma'
  if(body.payment_method != null && body.payment_method !== 'transfer') return 'solo_transferencia'
  const c = body.customer && typeof body.customer === 'object' ? body.customer : {}
  for(const [k, max] of Object.entries(LARGOS))
    if(c[k] != null && (typeof c[k] !== 'string' || c[k].length > max)) return 'forma:' + k
  if(c.postal_code != null && c.postal_code !== '' && !/^\d{5}$/.test(String(c.postal_code))) return 'forma:postal_code'
  if(!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 50) return 'forma:items'
  for(const it of body.items){
    const q = Number(it?.qty ?? it?.quantity ?? 1)
    if(!Number.isInteger(q) || q < 1 || q > 999) return 'forma:qty'
  }
  return null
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
    // Solo un distribuidor con sesión, y se mira ANTES de leer el cuerpo: es lo único que la tienda manda por aquí (un particular paga
    // con tarjeta o Bizum, por /api/redsys/create). Sin esto, cualquiera podía crear pedidos «pending» y hacer salir sus avisos.
    const dist = await distribuidorConSesion(db, req)
    if(!dist.ok) return NextResponse.json({ ok:false, error: dist.error }, { status: dist.status })
    const body = await req.json().catch(() => null)
    const forma = formaDelPedido(body)
    if(forma) return NextResponse.json({ ok:false, error: forma }, { status:400 })

    // Tope por cuenta, contado en la base (en Vercel cada instancia tendría su contador): el 6.º pedido de la cuenta en una hora, 429.
    // El reintento de uno ya hecho (su misma clave de idempotencia) pasa: persistOrder devuelve ese mismo pedido.
    const { count, error: errTope } = await db.from('orders').select('id', { count:'exact', head:true })
      .eq('customer_email', dist.email).gte('created_at', new Date(Date.now() - 3600 * 1000).toISOString())
    if(errTope) throw errTope
    if((count ?? 0) >= 5){
      const k = typeof body.idempotency_key === 'string' && body.idempotency_key.length >= 8 ? body.idempotency_key.slice(0, 64) : ''
      const { data: mismo } = k ? await db.from('orders').select('id').eq('idempotency_key', k).eq('customer_email', dist.email).maybeSingle() : { data: null }
      if(!mismo) return NextResponse.json({ ok:false, error:'demasiados_pedidos' }, { status:429 })
    }

    // El método lo pone el servidor; el correo del pedido (y al que va el aviso), el de la cuenta.
    const res = await persistOrder(db, body, {
      status: 'pending',
      payment_method: 'transfer',
      channel: 'online_distributor',
      customer: { ...(body.customer && typeof body.customer === 'object' ? body.customer : {}), email: dist.email },
      distributorDiscountPct: dist.pct,
      distributorLevelId: dist.levelId,
      // El total que enseña el carrito (total_visto) tiene que ser el que cobra la caja: si no, 409 y no se escribe nada.
      guardaTotal: true,
    })
    if(!res.ok){
      // Con el 409 de la guarda, lo que cobraría la caja, para que el carrito se ponga a ello (como con la tarjeta).
      const caja = res.error === 'total_cambiado' ? { total: res.total, descuento: res.descuento, lineas: res.lineas } : {}
      return NextResponse.json({ ok:false, error: res.error, ...caja }, { status: res.status || 400 })
    }
    return NextResponse.json({ ok:true, order_number: res.order_number, total: res.total })
  }catch(e){
    // El detalle, solo en el registro: a quien llama, un error genérico.
    console.error('create-order error:', e)
    return NextResponse.json({ ok:false, error:'server_error' }, { status:500 })
  }
}
