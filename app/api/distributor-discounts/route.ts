// @ts-nocheck
// GET /api/distributor-discounts (Authorization: Bearer ‹token de la sesión›) → { ok, overrides: { ‹product_id›: ‹%› } }
// Los % por producto del grupo del distribuidor que llama, leídos como los aplica la caja (lib/orderCore.ts): el grupo, de
// distributors.level_id del usuario del token (validado contra Supabase Auth, como en create-order); los %, de
// distributor_product_discounts. El navegador no puede leerlos: la vista distributor_profiles no lleva level_id, y
// distributor_product_discounts no tiene política de lectura. Cada uno recibe solo los de su grupo; sin sesión válida o sin
// una fila de distribuidor activa, nada.
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'
// Sin esto, Next guarda en su caché de datos (para siempre) las consultas de esta ruta, también la del usuario del token: no llama a
// cookies() antes, como las otras rutas GET, y con solo force-dynamic lo guardaba igual. Así cada llamada lee la base.
export const fetchCache = 'force-no-store'

const opciones = { auth: { persistSession: false, autoRefreshToken: false } }

export async function GET(req: Request) {
  const nada = (status) => NextResponse.json({ ok: status === 200, overrides: {} }, { status, headers: { 'Cache-Control': 'no-store' } })
  const authz = req.headers.get('authorization') || ''
  const token = authz.startsWith('Bearer ') ? authz.slice(7).trim() : ''
  if (!token || token === process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || !process.env.SUPABASE_SERVICE_ROLE_KEY) return nada(401)
  try {
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opciones)
    const { data: { user } } = await anon.auth.getUser(token)
    if (!user) return nada(401)
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, opciones)
    const { data: d, error } = await db.from('distributors').select('level_id,active').eq('user_id', user.id).maybeSingle()
    if (error) throw error
    if (!d || d.active !== true || d.level_id == null) return nada(200)
    const { data: ov, error: oe } = await db.from('distributor_product_discounts').select('product_id,discount_pct').eq('level_id', d.level_id)
    if (oe) throw oe
    const overrides = {}
    for (const r of ov || []) overrides[Number(r.product_id)] = Number(r.discount_pct)
    return NextResponse.json({ ok: true, overrides }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    console.error('distributor-discounts:', e)
    return nada(500)
  }
}
