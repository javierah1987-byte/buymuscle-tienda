import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getAdminUser } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

const HOLDED_API = 'https://api.holded.com/api/invoicing/v1'
const HOLDED_KEY = process.env.HOLDED_API_KEY || ''
const IGIC = 0.07 // Canarias: IGIC general 7%

// Service role: RLS de orders está bloqueada salvo admin/cliente/servicio.
// Se crea dentro del handler para no instanciar en build sin env.
const adminDb = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
)
const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100

async function holdedFetch(path: string, method = 'GET', body?: object) {
  const res = await fetch(`${HOLDED_API}${path}`, {
    method,
    headers: {
      'key': HOLDED_KEY,
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  })
  const text = await res.text()
  try { return JSON.parse(text) } catch { return { error: text } }
}

async function findOrCreateContact(email: string, name: string, phone?: string) {
  // Buscar por email
  const contacts = await holdedFetch(`/contacts?email=${encodeURIComponent(email)}`)
  if (Array.isArray(contacts) && contacts.length > 0) return contacts[0].id

  // Crear contacto
  const res = await holdedFetch('/contacts', 'POST', {
    name: name || email,
    email,
    phone: phone || '',
    isperson: 1,
  })
  return res?.id || null
}

// La factura de Holded de un pedido, entre las del contacto (de dos días antes de hacerse el pedido a mañana): la que lleva su número
// en las notas («Pedido …» de la web y el admin, «Venta TPV …» del TPV). { sabe: false } si Holded no da una lista, o si la da con
// facturas pero ninguna trae las notas ni la descripción como texto: entonces no se puede saber si está la del pedido.
async function facturaDelPedido(contactId: string, order: any): Promise<{ sabe: boolean; id?: string | null }> {
  const desde = Math.floor(new Date(order.created_at).getTime() / 1000) - 2 * 86400
  const hasta = Math.floor(Date.now() / 1000) + 86400
  const r = await holdedFetch(`/documents/invoice?contactid=${encodeURIComponent(contactId)}&starttmp=${desde}&endtmp=${hasta}`)
  const lista = Array.isArray(r) ? r : Array.isArray(r?.items) ? r.items : null
  if (!lista) return { sabe: false }
  if (lista.length && !lista.some((d: any) => typeof d?.notes === 'string' || typeof d?.desc === 'string')) return { sabe: false }
  const num = String(order.order_number || '')
  const f = num ? lista.find((d: any) => String(d?.notes || '').includes(num) || String(d?.desc || '').includes(num)) : null
  return { sabe: true, id: f?.id || null }
}

export async function POST(req: Request) {
  try {
    const admin = await getAdminUser()
    if (!admin) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

    // 🔒 Seguridad Holded: en preview/dev NO se factura al Holded real (skip con gracia, 200).
    if (process.env.VERCEL_ENV !== 'production')
      return NextResponse.json({ ok: true, skipped: true, reason: 'facturacion Holded deshabilitada fuera de produccion' })

    const { orderId } = await req.json()
    if (!orderId) throw new Error('orderId requerido')
    if (!HOLDED_KEY) throw new Error('HOLDED_API_KEY no configurada')

    const supabase = adminDb()

    // Cargar pedido
    const { data: order, error: orderErr } = await supabase
      .from('orders').select('*').eq('id', orderId).single()
    if (orderErr) throw new Error('Error BD: ' + orderErr.message)
    if (!order) throw new Error('Pedido no encontrado: ' + orderId)

    // Si ya tiene factura, no duplicar
    if (order.holded_invoice_id) {
      return NextResponse.json({ ok: true, invoiceId: order.holded_invoice_id, cached: true })
    }

    // Cargar líneas
    const { data: lines } = await supabase
      .from('order_lines').select('*').eq('order_id', orderId)

    // Buscar o crear contacto en Holded. Una venta del TPV sin correo, con el contacto del TPV, el mismo con el que la factura el TPV
    // (tpv-order): así se encuentra la que ya tenga.
    const contactId = await findOrCreateContact(
      order.customer_email || (String(order.channel || '').startsWith('tpv') ? 'tpv@buymuscle.es' : 'cliente@buymuscle.es'),
      order.customer_name || 'Cliente',
      order.customer_phone
    )
    if (!contactId) throw new Error('No se pudo crear contacto en Holded')

    // Preparar líneas de factura. Nuestros precios llevan IGIC incluido →
    // Holded espera el precio SIN impuesto, así que desglosamos (÷1.07) y tax 7%.
    const items = (lines || []).map((line: any) => ({
      name: line.product_name,
      units: line.quantity,
      subtotal: round2(Number(line.unit_price) / (1 + IGIC)),
      tax: 7,
    }))

    // Añadir envío si aplica
    if (Number(order.shipping_cost) > 0) {
      items.push({ name: 'Gastos de envío', units: 1, subtotal: round2(Number(order.shipping_cost) / (1 + IGIC)), tax: 7 })
    }

    // Serie B2C o B2B
    const isDistributor = order.channel === 'online_distributor' || order.channel === 'tpv_distributor'
    const series = isDistributor ? 'B2B' : 'B2C'

    // ¿Ya hay en Holded una factura de este pedido? La caja y el TPV la piden al hacerse el pedido (o al pagarse), y su id puede no
    // haberse guardado (una respuesta cortada, el tope de espera). Antes de crear otra se busca, entre las del contacto, la que lleva el
    // número del pedido en las notas; si está, se guarda su id y no se crea nada. Si Holded no contesta con una lista, no se sabe: se
    // para, para no facturar dos veces.
    const ya = await facturaDelPedido(contactId, order)
    if (!ya.sabe) return NextResponse.json({ error: 'no se ha podido comprobar en Holded si el pedido ya tiene factura; míralo en Holded antes de crearla' }, { status: 502 })
    if (ya.id) {
      await supabase.from('orders').update({ holded_invoice_id: ya.id, holded_series: series }).eq('id', orderId)
      return NextResponse.json({ ok: true, invoiceId: ya.id, series, found: true })
    }

    // Crear factura en Holded
    const invoice = await holdedFetch('/documents/invoice', 'POST', {
      contactId,
      date: Math.floor(new Date(order.created_at).getTime() / 1000),
      notes: `Pedido ${order.order_number}${order.notes ? ' — ' + order.notes : ''}`,
      items,
    })

    if (!invoice?.id) {
      throw new Error('Holded no devolvió ID: ' + JSON.stringify(invoice))
    }

    // Guardar en Supabase
    await supabase.from('orders').update({
      holded_invoice_id: invoice.id,
      holded_series: series,
    }).eq('id', orderId)

    return NextResponse.json({ ok: true, invoiceId: invoice.id, series })

  } catch (err: any) {
    console.error('Holded error:', err.message)
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
