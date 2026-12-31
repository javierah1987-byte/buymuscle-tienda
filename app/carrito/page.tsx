// @ts-nocheck
'use client'
import { SUPABASE_URL } from '@/lib/supabaseUrl'
import { useCart } from '@/lib/cart'
import Link from 'next/link'
import { useState, useEffect, useRef } from 'react'
import PayPalButton from '@/components/PayPalButton'
import { trackBeginCheckout } from '@/lib/analytics'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { cuentaDelPedido, ENVIO_GRATIS_DESDE } from '@/lib/precio'

const S=SUPABASE_URL
const K=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

function RecomendadosVacio() {
  const [prods, setProds] = useState([])
  const { add } = useCart()
  useEffect(()=>{
    fetch(S+'/rest/v1/products?active=eq.true&stock=gt.0&order=id.desc&limit=4&select=id,name,price_incl_tax,sale_price,on_sale,image_url,categories(name)',{headers:{apikey:K,'Authorization':'Bearer '+K}})
      .then(r=>r.json()).then(d=>Array.isArray(d)&&setProds(d)).catch(()=>{})
  },[])
  if(!prods.length) return null
  return(
    <div style={{marginTop:32}}>
      <h3 style={{fontSize:14,fontWeight:700,color:'#111',marginBottom:16,textTransform:'uppercase',letterSpacing:'0.05em'}}>Los mas vendidos — no te vayas sin nada 🔥</h3>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(160px,1fr))',gap:12}}>
        {prods.map(p=>{
          const price = Number((p.on_sale&&p.sale_price)?p.sale_price:p.price_incl_tax)
          return(
            <Link key={p.id} href={'/producto/'+p.id} style={{textDecoration:'none',color:'inherit',background:'white',border:'1px solid #f0f0f0',borderRadius:6,overflow:'hidden',display:'flex',flexDirection:'column'}}>
              <div style={{background:'#f9f9f9',aspectRatio:'1',display:'flex',alignItems:'center',justifyContent:'center',padding:8}}>
                {p.image_url?<img src={p.image_url} alt="" style={{maxWidth:'100%',maxHeight:'100%',objectFit:'contain'}}/>:<div style={{fontSize:32,opacity:.3}}>📦</div>}
              </div>
              <div style={{padding:'8px 10px',flex:1,display:'flex',flexDirection:'column',gap:4}}>
                <div style={{fontSize:12,fontWeight:600,color:'#111',lineHeight:1.3,display:'-webkit-box',WebkitLineClamp:2,WebkitBoxOrient:'vertical',overflow:'hidden'}}>{p.name}</div>
                <div style={{fontSize:14,fontWeight:900,color:'#ff1e41',marginTop:'auto'}}>{price.toFixed(2)} €</div>
                <button onClick={e=>{e.preventDefault();add({id:p.id,name:p.name,price,image:p.image_url,variant:'',qty:1})}}
                  style={{marginTop:4,padding:'6px',border:'1px solid #ff1e41',background:'transparent',color:'#ff1e41',fontSize:11,fontWeight:700,cursor:'pointer',borderRadius:2}}>
                  + Añadir
                </button>
              </div>
            </Link>
          )
        })}
      </div>
    </div>
  )
}

// Catálogo del selector de pago. El servidor elige el TERMINAL/canal de forma
// autoritativa (resolveDistributor → tabla distributors.active); aquí solo se
// condiciona QUÉ se ofrece, con la misma señal B2B que usa toda la tienda.
const PAY_METHODS = {
  card:     { id:'card',     icon:'💳', label:'Tarjeta',       desc:'Visa · Mastercard · al instante' },
  bizum:    { id:'bizum',    icon:'📱', label:'Bizum',         desc:'Paga con tu móvil en segundos' },
  transfer: { id:'transfer', icon:'🏦', label:'Transferencia', desc:'Te enviamos los datos bancarios' },
}

export default function CarritoPage() {
  const { items, updateQty, remove, clear, ponPrecios } = useCart()
  // Segmento de cliente. Distribuidores (B2B, canal online_distributor): los tres
  // métodos. Particulares (retail): solo Tarjeta + Bizum, sin transferencia.
  const { isDistributor } = useAuth()
  const [paso, setPaso] = useState(1)
  const [isMobile, setIsMobile] = useState(false)
  useEffect(function(){
    function check(){ setIsMobile(window.innerWidth<=768) }
    check(); window.addEventListener('resize',check)
    return function(){ window.removeEventListener('resize',check) }
  },[])
  const [form, setForm] = useState({name:'',email:'',phone:'',address:'',city:'',postal_code:'',province:'',nif:'',notes:''})
  const [coupon, setCoupon] = useState('')
  const [discountInfo, setDiscountInfo] = useState(null) // { type:'percent'|'fixed', value, discountAmt }
  const [discountMsg, setDiscountMsg] = useState('')
  const [ordering, setOrdering] = useState(false)
  // Método de pago elegido en el checkout. 'card' por defecto (palanca #1: quitar el
  // freno de "solo transferencia"). Tarjeta y Bizum van por Redsys; transferencia por el flujo actual.
  const [payMethod, setPayMethod] = useState('card')
  const [redsysMsg, setRedsysMsg] = useState('')
  // Reloj del formulario del banco (doRedsys): sus dos temporizadores y su escucha de la CSP, para pararlos desde cualquier sitio.
  const relojPago = useRef(null)
  const pararReloj = () => {
    const r = relojPago.current; if(!r) return
    clearTimeout(r.t10); clearTimeout(r.t30); document.removeEventListener('securitypolicyviolation', r.alBloquear)
    relojPago.current = null
  }
  // Volver atrás desde el banco: si el navegador saca el carrito de su caché de páginas (pageshow con persisted), el reloj seguiría
  // donde se quedó y diría que no se abrió, aunque sí se abrió. Se para, el botón vuelve y se quitan sus avisos.
  useEffect(()=>{
    const alVolver = (ev) => {
      if(!ev.persisted) return
      pararReloj(); setOrdering(false); setRedsysMsg(m => (m === 'tardando' || m === 'no_salio') ? '' : m)
    }
    window.addEventListener('pageshow', alVolver)
    return () => { window.removeEventListener('pageshow', alVolver); pararReloj() }
  },[]) // eslint-disable-line react-hooks/exhaustive-deps
  // Qué se le dice si el pago con tarjeta o Bizum no sale. Un particular no tiene transferencia ni PayPal: que lo intente otra
  // vez o nos escriba (el contacto que enseña la tienda). Al distribuidor se le sigue ofreciendo la transferencia. Se guarda la
  // clave y el texto sale al pintar, porque la sesión de distribuidor puede llegar después de marcar el KO al cargar.
  const otraVez = isDistributor
    ? 'Puedes intentarlo de nuevo o hacer el pedido por transferencia.'
    : 'Inténtalo de nuevo y, si sigue sin ir, escríbenos a tienda@buymuscle.es o llámanos al 828 048 310.'
  const MSG_PAGO = {
    ko: 'El pago no se completó. '+otraVez,
    no_activo: 'Ahora mismo no podemos cobrar con tarjeta ni con Bizum. '+otraVez,
    fallo: 'No se pudo iniciar el pago. '+otraVez,
    tardando: 'El banco está tardando en abrir la página de pago. Espera un momento.',
    no_salio: 'No se ha podido abrir la página de pago del banco. Recarga la página y vuelve a intentarlo. '+(isDistributor
      ? 'También puedes hacer el pedido por transferencia.'
      : 'Si sigue sin abrirse, escríbenos a tienda@buymuscle.es o llámanos al 828 048 310.'),
  }
  // Métodos visibles según segmento. Distribuidor → Transferencia + Bizum + Tarjeta;
  // particular → Tarjeta + Bizum (transferencia fuera).
  const payMethods = isDistributor
    ? [PAY_METHODS.transfer, PAY_METHODS.bizum, PAY_METHODS.card]
    : [PAY_METHODS.card, PAY_METHODS.bizum]
  // Si el método elegido deja de estar disponible al resolverse el segmento (la sesión
  // de distribuidor puede cargar tras el primer render), cae al primero válido — así el
  // CTA de abajo nunca queda en 'transfer' cuando la transferencia no se ofrece.
  useEffect(()=>{
    if(!payMethods.some(m=>m.id===payMethod)) setPayMethod(payMethods[0].id)
  },[isDistributor]) // eslint-disable-line react-hooks/exhaustive-deps
  // PayPal retirado del modelo segmentado (decisión Javier 2026-07-28): NO se ofrece a
  // NINGÚN segmento — ni particulares ni distribuidores (su spec = sus tres métodos
  // bancarios: transferencia + Bizum + tarjeta). Mismo criterio que la transferencia: el
  // SEGMENTO decide qué se muestra; aquí, nadie. La integración PayPal (backend
  // capture/refund) se mantiene intacta por si se reactiva → basta con volver esto a true.
  const showPaypal = false
  // Clave de idempotencia: una por carga de página. Si la red móvil reintenta
  // o el cliente pulsa dos veces, el servidor devuelve el MISMO pedido en vez
  // de crear un duplicado.
  // Si la caja cobraría otro total (totalCambiado), la clave se cambia: el siguiente clic hace un pedido nuevo con el carrito de ese
  // momento, no el de antes.
  const nuevaClave = () => (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2)
  const [idemKey, setIdemKey] = useState(nuevaClave)

  // Analítica: begin_checkout al entrar en el paso de datos
  useEffect(()=>{
    if(paso===2) trackBeginCheckout(total)
  },[paso]) // eslint-disable-line react-hooks/exhaustive-deps

  // Captura de carrito abandonado: cuando el cliente ya dio su email en el
  // checkout, registramos el carrito (RLS permite INSERT público). Una vez por
  // email y sesión; si completa la compra, el servidor lo marca recuperado.
  useEffect(()=>{
    if(paso!==2||items.length===0) return
    const email=(form.email||'').trim().toLowerCase()
    if(!email.includes('@')||!email.includes('.')) return
    const flag='bm_abandoned_'+email
    if(sessionStorage.getItem(flag)) return
    const t=setTimeout(()=>{
      sessionStorage.setItem(flag,'1')
      fetch(S+'/rest/v1/abandoned_carts',{method:'POST',
        headers:{apikey:K,'Authorization':'Bearer '+K,'Content-Type':'application/json','Prefer':'return=minimal'},
        body:JSON.stringify({email,cart_data:items.map(i=>({name:i.name,price:i.price,qty:i.qty})),total})
      }).catch(()=>{})
    },2000)
    return ()=>clearTimeout(t)
  },[paso,form.email,items]) // eslint-disable-line react-hooks/exhaustive-deps

  // Retorno KO desde Redsys (URLKO = /carrito?pago=ko): el pago no se completó.
  useEffect(()=>{
    if(typeof window==='undefined') return
    const p=new URLSearchParams(window.location.search)
    if(p.get('pago')==='ko'){ setPaso(2); setRedsysMsg('ko') }
    // "Comprar ya" desde la ficha: salta la revisión del carrito y va directo a DATOS + pago.
    else if(p.get('comprar')==='1'){ setPaso(2) }
  },[])

  // Lo que ya no se vende sale del carrito con aviso de qué era, y se vuelve al paso 1 (también desde el 2, adonde se llega con
  // «Comprar ya»). Al abrir el carrito se mira qué productos siguen activos; si aun así llega a la caja, el servidor lo rechaza
  // (product_unavailable:<id>, variant_unavailable:<id>:<variante> o, a un distribuidor, no_disponible_distribuidor:<id>) y
  // se quita solo eso. Si la consulta falla, no se quita nada: la caja es la que manda.
  const [aviso, setAviso] = useState('')
  // «A», «A» y «B», «A», «B» y «C»: en castellano, el último va con «y».
  const enLista = (xs) => xs.length > 1 ? xs.slice(0, -1).join(', ')+' y '+xs[xs.length-1] : xs.join('')
  function quitarLineas(fuera, paraDistribuidores = false){
    if(!fuera.length) return false
    fuera.forEach(i => remove(i.id, i.variant))
    const nombres = [...new Set(fuera.map(i => '«'+i.name+(i.variant ? ' – '+i.variant : '')+'»'))]
    const uno = nombres.length === 1
    setAviso(enLista(nombres)+(paraDistribuidores
      ? (uno ? ' no está disponible para distribuidores y lo hemos quitado del carrito.' : ' no están disponibles para distribuidores y los hemos quitado del carrito.')
      : (uno ? ' ya no está disponible y lo hemos quitado del carrito.' : ' ya no están disponibles y los hemos quitado del carrito.')))
    setPaso(1); window.scrollTo(0, 0)
    return true
  }
  const idsCarrito = [...new Set(items.map(i => i.id))].sort((a,b) => a-b).join(',')
  useEffect(()=>{
    if(!idsCarrito) return
    let vivo = true
    fetch(S+'/rest/v1/products?select=id,active&id=in.('+idsCarrito+')',{headers:{apikey:K,'Authorization':'Bearer '+K}})
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if(!vivo || !Array.isArray(d)) return
        const activos = new Set(d.filter(p => p.active !== false).map(p => p.id))
        quitarLineas(items.filter(i => !activos.has(i.id)))
      })
      .catch(()=>{})
    return ()=>{ vivo = false }
  },[idsCarrito]) // eslint-disable-line react-hooks/exhaustive-deps
  function cajaNoDisponible(error){
    const e = String(error || '')
    const p = /^product_unavailable:(\d+)$/.exec(e), v = /^variant_unavailable:(\d+):(\d+)$/.exec(e), d = /^no_disponible_distribuidor:(\d+)$/.exec(e)
    if(!p && !v && !d) return false
    // De una variante, solo esa línea (producto y sabor); de un producto, todas las suyas.
    const fuera = v ? items.filter(i => i.id === Number(v[1]) && Number(i.variantId) === Number(v[2]))
      : items.filter(i => i.id === Number((p || d)[1]))
    if(!quitarLineas(fuera, !!d)){
      setAviso('Uno de los productos del carrito ya no está disponible. Revisa el carrito y vuelve a intentarlo.')
      setPaso(1); window.scrollTo(0, 0)
    }
    return true
  }

  // La cuenta de la caja (cuentaDelPedido, lib/precio.ts, la aritmética de quoteOrder), recalculada por si el carrito cambia tras aplicar
  // el cupón: cada línea y el cupón redondeados como allí, y el envío gratis sobre lo que queda TRAS el cupón. Con el carrito vacío (si se
  // quita lo último que ya no se vende), ni envío que cobrar ni que anunciar.
  const cuenta = cuentaDelPedido(items.map(i => ({ unidad: i.price, qty: i.qty })), discountInfo)
  const { subtotal, descuento: discountAmt, envio: shipping, total } = cuenta
  const shippingFree = items.length > 0 && shipping === 0

  // Validación informativa vía servidor (RLS impide leer discount_codes como
  // invitado). /api/create-order revalida el cupón de forma autoritativa.
  async function applyCoupon() {
    const code = coupon.trim()
    if(!code) return
    try {
      const r = await fetch('/api/validate-coupon', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ code, subtotal })
      })
      if(r.status === 429){ setDiscountInfo(null); setDiscountMsg('Demasiados intentos. Espera unos minutos y vuelve a probar.'); return }
      const d = await r.json()
      if(d && d.ok && d.valid) {
        setDiscountInfo({ type: d.type, value: Number(d.value), discountAmt: Number(d.discountAmt) })
        setDiscountMsg(d.type === 'percent'
          ? 'Descuento del '+d.value+'% aplicado'
          : 'Descuento de '+Number(d.discountAmt).toFixed(2)+' € aplicado')
      } else {
        setDiscountInfo(null)
        setDiscountMsg('Código no válido o caducado')
      }
    } catch {
      setDiscountInfo(null)
      setDiscountMsg('No se pudo comprobar el código. Inténtalo de nuevo.')
    }
  }

  // La caja cobraría otro total que el que se ve (un precio que ha cambiado, un carrito de antes): no hay pedido. El carrito se pone a sus
  // precios (y sin el cupón, si ya no lo aplica) y se cambia la clave, para que el siguiente clic haga el pedido con lo que se ve.
  // Devuelve el aviso; «para» acaba la frase («para pagar», «para hacer el pedido»).
  function totalCambiado(data, para){
    setIdemKey(nuevaClave())
    const cobra = Number(data.total)
    if(!Array.isArray(data.lineas) || !Number.isFinite(cobra)) return 'Tu carrito ha cambiado desde el último intento. Revísalo y vuelve a pulsar '+para+'.'
    ponPrecios(data.lineas)
    if(discountInfo && !(Number(data.descuento) > 0)){ setDiscountInfo(null); setDiscountMsg('El cupón ya no vale para este pedido.') }
    return 'El precio ha cambiado: el total de tu pedido es ahora de '+cobra.toFixed(2)+' €. Revísalo y vuelve a pulsar '+para+'.'
  }

  async function doOrder(method) {
    if(!form.name||!form.email){ alert('Por favor indica tu nombre y email para continuar'); return }
    if(!items.length){ return }
    setOrdering(true); setRedsysMsg('')
    try {
      // Si hay sesión de distribuidor, adjuntamos su token para que el servidor
      // aplique su descuento de grupo (el % se valida y se calcula en servidor).
      const { data:{ session } } = await supabase.auth.getSession()
      const headers = { 'Content-Type':'application/json' }
      if(session?.access_token) headers['Authorization'] = 'Bearer ' + session.access_token
      const r = await fetch('/api/create-order', {
        method:'POST',
        headers,
        body: JSON.stringify({
          customer: {
            name: form.name, email: form.email, phone: form.phone,
            address: form.address, city: form.city, postal_code: form.postal_code,
            province: form.province, nif: form.nif, notes: form.notes,
          },
          items: items.map(i => ({
            product_id: i.id,
            variant_id: i.variantId || null,
            name: i.name,
            qty: i.qty,
            variant: i.variant || '',
          })),
          payment_method: method || 'transfer',
          discount_code: discountInfo ? coupon.trim() : '',
          idempotency_key: idemKey,
          // El total que se ve, con el envío y el cupón: si la caja cobraría otro, contesta 409 y no hace el pedido.
          total_visto: total,
        })
      })
      const data = await r.json()
      if(!r.ok || !data.ok){
        if(r.status === 409 && data.error === 'total_cambiado'){ setRedsysMsg(totalCambiado(data, 'para hacer el pedido')); setOrdering(false); return }
        if(cajaNoDisponible(data.error)){ setOrdering(false); return }
        if(data.error === 'sin_stock') alert('Lo sentimos, uno de los productos se ha quedado sin stock.')
        else if(data.error === 'sin_sesion' || data.error === 'solo_distribuidores') alert('Tu sesión de distribuidor ha caducado: vuelve a entrar para hacer el pedido por transferencia.')
        else if(data.error === 'demasiados_pedidos') alert('Ya has hecho varios pedidos en la última hora. Espera un poco o llámanos al 828 048 310.')
        else alert('No se pudo procesar el pedido. Inténtalo de nuevo o llámanos al 828 048 310.')
        setOrdering(false)
        return
      }
      const orderNum = data.order_number
      clear()
      if(typeof window !== 'undefined') window.location.href = '/pedido-confirmado?n='+orderNum+(method==='transfer'?'&pm=transfer':'')
    } catch(e) {
      alert('Error de conexión al procesar el pedido. Inténtalo de nuevo.')
    }
    setOrdering(false)
  }

  // Pago con TARJETA o BIZUM vía Redsys (TPV del banco). Crea el pedido 'pending' en
  // servidor y redirige el navegador al TPV con el formulario firmado. Si Redsys aún
  // no está configurado (sin claves del banco) el endpoint responde 503 y lo avisamos
  // con claridad (MSG_PAGO), sin romper el checkout.
  async function doRedsys(method){
    if(!form.name||!form.email){ alert('Por favor indica tu nombre y email para continuar'); return }
    if(!items.length) return
    setOrdering(true); setRedsysMsg('')
    try{
      const { data:{ session } } = await supabase.auth.getSession()
      const headers = { 'Content-Type':'application/json' }
      if(session?.access_token) headers['Authorization'] = 'Bearer ' + session.access_token
      // total_visto: el total que se ve; si la caja cobraría otro, contesta 409 y no crea el pedido.
      const r = await fetch('/api/redsys/create', { method:'POST', headers, body: JSON.stringify({ ...orderPayload(), method, total_visto: total }) })
      if(r.status===503){
        setRedsysMsg('no_activo')
        setOrdering(false); return
      }
      const data = await r.json().catch(()=>({}))
      if(!r.ok || !data.ok || !data.redsys){
        if(r.status === 409 && data.error === 'total_cambiado'){ setRedsysMsg(totalCambiado(data, 'para pagar')); setOrdering(false); return }
        if(cajaNoDisponible(data.error)){ setOrdering(false); return }
        if(data.error==='sin_stock') alert('Lo sentimos, uno de los productos se ha quedado sin stock.')
        else setRedsysMsg('fallo')
        setOrdering(false); return
      }
      // El banco cobra lo que devuelve la caja. La caja ya compara con total_visto, pero la repetición de un pedido ya hecho (su misma
      // clave) sale sin comparar: si no es lo que enseña el carrito, no se va al banco (totalCambiado).
      const cobra = Number(data.total)
      if(!Number.isFinite(cobra)){ setRedsysMsg('fallo'); setOrdering(false); return }
      if(Math.abs(cobra - total) >= 0.005){ setRedsysMsg(totalCambiado(data, 'para pagar')); setOrdering(false); return }
      // Redirección al TPV de Redsys: auto-submit de un formulario POST con los 3 campos firmados.
      const f = document.createElement('form')
      f.method='POST'; f.action=data.redsys.url
      const addField=(k,v)=>{ const i=document.createElement('input'); i.type='hidden'; i.name=k; i.value=v; f.appendChild(i) }
      addField('Ds_SignatureVersion', data.redsys.Ds_SignatureVersion)
      addField('Ds_MerchantParameters', data.redsys.Ds_MerchantParameters)
      addField('Ds_Signature', data.redsys.Ds_Signature)
      document.body.appendChild(f)
      // Si el formulario no sale (la CSP de una página cargada antes de una subida, una extensión…), el botón no se queda en
      // «Redirigiendo…». Si la CSP lo bloquea, vuelve al momento con el aviso: ahí es seguro que no salió. Si no, un banco lento no
      // es un fallo: a los 10 s se avisa de que tarda, y a los 30 s vuelve el botón con el aviso. Volver atrás lo para (pageshow).
      pararReloj()
      const noSalio = () => { pararReloj(); setRedsysMsg('no_salio'); setOrdering(false) }
      const alBloquear = (ev) => { if(ev.effectiveDirective === 'form-action' || ev.violatedDirective === 'form-action') noSalio() }
      document.addEventListener('securitypolicyviolation', alBloquear)
      relojPago.current = { alBloquear, t10: setTimeout(() => setRedsysMsg('tardando'), 10000), t30: setTimeout(noSalio, 30000) }
      f.submit()  // el carrito se conserva por si el pago sale KO; se vacía al confirmar el pedido pagado
    }catch(e){
      pararReloj()
      setRedsysMsg('Error de conexión al iniciar el pago. Inténtalo de nuevo.')
      setOrdering(false)
    }
  }

  // Datos del carrito para el flujo PayPal (importe se recalcula en servidor)
  function orderPayload(){
    return {
      customer: {
        name: form.name, email: form.email, phone: form.phone,
        address: form.address, city: form.city, postal_code: form.postal_code,
        province: form.province, nif: form.nif, notes: form.notes,
      },
      items: items.map(i => ({
        product_id: i.id, variant_id: i.variantId || null,
        name: i.name, qty: i.qty, variant: i.variant || '',
      })),
      discount_code: discountInfo ? coupon.trim() : '',
    }
  }
  function paypalValidate(){
    if(!form.name||!form.email){ alert('Por favor indica tu nombre y email para continuar'); return false }
    if(!items.length) return false
    return true
  }
  function onPaypalSuccess(orderNum){
    clear()
    if(typeof window !== 'undefined') window.location.href = '/pedido-confirmado?n='+orderNum
  }

  return(
    <div style={{maxWidth:1100,margin:'0 auto',padding:'24px 20px'}}>
      <h1 style={{fontSize:14,color:'#888',margin:'0 0 24px',fontWeight:400}}>Inicio › <strong style={{color:'#111'}}>Mi Carrito</strong></h1>
      {aviso&&<div role="alert" style={{padding:'12px 16px',marginBottom:16,background:'#fef2f2',border:'1px solid #fecaca',borderRadius:6,color:'#991b1b',fontSize:13,fontWeight:600}}>⚠️ {aviso}</div>}

      {/* Pasos */}
      <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',marginBottom:24,border:'1px solid #e8e8e8',borderRadius:4,overflow:'hidden'}} className="checkout-steps">
        {['1. CARRITO','2. DATOS','3. CONFIRMACION'].map((s,i)=>(
          <div key={s} style={{padding:'12px',textAlign:'center',background:paso===i+1?'#ff1e41':paso>i+1?'#111':'white',color:paso===i+1||paso>i+1?'white':'#999',fontSize:12,fontWeight:700,letterSpacing:'0.05em'}}>{s}</div>
        ))}
      </div>

      <div className="carrito-grid" style={{display:'grid',gridTemplateColumns:'1fr 360px',gap:24,alignItems:'start'}}>
        <div>
          {/* PASO 1 CARRITO */}
          {paso===1&&(
            <div>
              {items.length===0?(
                <div style={{background:'white',border:'1px solid #e8e8e8',borderRadius:8,padding:'3rem',textAlign:'center'}}>
                  <div style={{fontSize:56,marginBottom:12}}>🛒</div>
                  <h2 style={{fontSize:18,fontWeight:700,margin:'0 0 8px'}}>TU CARRITO ESTA VACIO</h2>
                  <p style={{fontSize:13,color:'#888',margin:'0 0 20px'}}>Añade productos desde el catalogo</p>
                  <Link href="/tienda" style={{padding:'11px 28px',background:'#ff1e41',color:'white',borderRadius:4,textDecoration:'none',fontWeight:700,fontSize:13}}>VER CATALOGO</Link>
                  {/* c1 RECOMENDADOS */}
                  <RecomendadosVacio/>
                </div>
              ):(
                <div style={{background:'white',border:'1px solid #e8e8e8',borderRadius:8,overflow:'hidden'}}>
                  <div style={{padding:'14px 20px',borderBottom:'1px solid #f0f0f0',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                    <span style={{fontWeight:700,fontSize:14}}>{items.length} PRODUCTOS</span>
                    <button onClick={clear} style={{background:'none',border:'none',color:'#767676',cursor:'pointer',fontSize:12}}>Vaciar carrito</button>
                  </div>
                  {items.map(item=>(
                    <div key={item.id+item.variant} style={{display:'grid',gridTemplateColumns:'60px 1fr auto',gap:14,padding:'14px 20px',borderBottom:'1px solid #f9f9f9',alignItems:'center'}}>
                      <Link href={'/producto/'+item.id}>{item.image?<img src={item.image} alt="" style={{width:60,height:60,objectFit:'contain',background:'#f9f9f9',borderRadius:4}}/>:<div style={{width:60,height:60,background:'#f9f9f9',borderRadius:4}}/>}</Link>
                      <div>
                        <Link href={'/producto/'+item.id} style={{textDecoration:'none',color:'#111',fontSize:13,fontWeight:600,lineHeight:1.3}}>{item.name}</Link>
                        {item.variant&&<div style={{fontSize:11,color:'#888',marginTop:2}}>{item.variant}</div>}
                        <div style={{fontSize:14,fontWeight:900,color:'#ff1e41',marginTop:4}}>{item.price.toFixed(2)} €</div>
                      </div>
                      <div style={{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:8}}>
                        <button onClick={()=>remove(item.id,item.variant)} aria-label={'Eliminar '+item.name+' del carrito'} style={{background:'none',border:'none',color:'#ccc',cursor:'pointer',fontSize:18,lineHeight:1}}>✕</button>
                        <div style={{display:'flex',alignItems:'center',border:'1px solid #e8e8e8',borderRadius:4}}>
                          <button onClick={()=>updateQty(item.id,item.variant,Math.max(1,item.qty-1))} aria-label={'Disminuir cantidad de '+item.name} style={{width:28,height:28,border:'none',background:'none',cursor:'pointer',fontSize:16}}>−</button>
                          <span style={{width:32,textAlign:'center',fontSize:13,fontWeight:600}}>{item.qty}</span>
                          <button onClick={()=>updateQty(item.id,item.variant,item.qty+1)} aria-label={'Aumentar cantidad de '+item.name} style={{width:28,height:28,border:'none',background:'none',cursor:'pointer',fontSize:16}}>+</button>
                        </div>
                        <span style={{fontSize:13,fontWeight:700,color:'#111'}}>{(item.price*item.qty).toFixed(2)} €</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {/* c4 texto guardar carrito */}
              {items.length>0&&<p style={{textAlign:'center',fontSize:11,color:'#aaa',marginTop:8}}>🔒 Tu carrito se guarda 7 dias · Puedes continuar mas tarde</p>}
            </div>
          )}

          {/* PASO 2 DATOS */}
          {paso===2&&(
            <div style={{background:'white',border:'1px solid #e8e8e8',borderRadius:8,padding:24}}>
              <h2 style={{fontSize:15,fontWeight:700,margin:'0 0 20px',color:'#111'}}>DATOS DE ENVIO</h2>
              {/* c2 CONFIANZA */}
              <div style={{display:'flex',gap:12,flexWrap:'wrap',marginBottom:20,padding:'12px 14px',background:'#f9f9f9',borderRadius:6}}>
                {[{i:'🔒',t:'Pago 100% seguro'},{i:'🔄',t:'Devolucion 14 dias'},{i:'📞',t:'Tel: 828 048 310'},{i:'🚀',t:'Envio 24-48h'}].map(({i,t})=>(
                  <div key={t} style={{display:'flex',alignItems:'center',gap:6,fontSize:12,color:'#555'}}>
                    <span>{i}</span><span>{t}</span>
                  </div>
                ))}
              </div>
              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12}} className="form-grid-2">
                {[['name','Nombre completo *'],['email','Email *'],['phone','Telefono'],['address','Direccion'],['city','Ciudad'],['postal_code','Cod. Postal'],['province','Provincia'],['nif','NIF/CIF']].map(([k,l])=>(
                  <div key={k} style={{gridColumn:k==='address'||k==='notes'?'1/-1':'auto'}}>
                    <label style={{fontSize:11,fontWeight:700,color:'#888',textTransform:'uppercase',letterSpacing:'0.06em',display:'block',marginBottom:4}}>{l}</label>
                    <input type={k==='email'?'email':'text'} value={form[k]} onChange={e=>setForm(f=>({...f,[k]:e.target.value}))} aria-label={l.replace(' *','')}
                      style={{width:'100%',padding:'9px 12px',border:'1px solid #e0e0e0',borderRadius:4,fontSize:13,fontFamily:'inherit',boxSizing:'border-box'}}/>
                  </div>
                ))}
                <div style={{gridColumn:'1/-1'}}>
                  <label style={{fontSize:11,fontWeight:700,color:'#888',textTransform:'uppercase',letterSpacing:'0.06em',display:'block',marginBottom:4}}>Notas del pedido (opcional)</label>
                  <textarea value={form.notes} onChange={e=>setForm(f=>({...f,notes:e.target.value}))} rows={2} aria-label="Notas del pedido"
                    style={{width:'100%',padding:'9px 12px',border:'1px solid #e0e0e0',borderRadius:4,fontSize:13,fontFamily:'inherit',resize:'vertical',boxSizing:'border-box'}}/>
                </div>
              </div>
              <button onClick={()=>setPaso(1)} style={{marginTop:12,background:'none',border:'none',color:'#767676',cursor:'pointer',fontSize:12}}>← Volver al carrito</button>
            </div>
          )}
        </div>

        {/* RESUMEN LATERAL */}
        <div className="carrito-resumen" style={{position:'sticky',top:20}}>
          <div style={{background:'white',border:'1px solid #e8e8e8',borderRadius:8,padding:20}}>
            <h3 style={{fontSize:13,fontWeight:700,margin:'0 0 16px',textTransform:'uppercase',letterSpacing:'0.06em'}}>Resumen</h3>
            {paso===2&&items.map(i=>(
              <div key={i.id+i.variant} style={{display:'flex',justifyContent:'space-between',fontSize:12,color:'#555',marginBottom:6}}>
                <span style={{flex:1,paddingRight:8}}>{i.name.slice(0,30)}{i.qty>1?' x'+i.qty:''}</span>
                <span style={{fontWeight:600}}>{(i.price*i.qty).toFixed(2)} €</span>
              </div>
            ))}
            <div style={{borderTop:'1px solid #f0f0f0',paddingTop:12,marginTop:8,display:'flex',flexDirection:'column',gap:6}}>
              <div style={{display:'flex',justifyContent:'space-between',fontSize:13,color:'#555'}}><span>Subtotal</span><span>{subtotal.toFixed(2)} €</span></div>
              {discountAmt>0&&<div style={{display:'flex',justifyContent:'space-between',fontSize:13,color:'#22c55e'}}><span>Descuento{discountInfo?.type==='percent'?' -'+discountInfo.value+'%':''}</span><span>-{discountAmt.toFixed(2)} €</span></div>}
              <div style={{display:'flex',justifyContent:'space-between',fontSize:13,color:shippingFree?'#22c55e':'#555'}}>
                <span>Envio</span><span>{shippingFree?'🎉 GRATIS':shipping.toFixed(2)+' €'}</span>
              </div>
              {!shippingFree&&items.length>0&&<div style={{fontSize:11,color:'#aaa',textAlign:'right'}}>Faltan {(ENVIO_GRATIS_DESDE-cuenta.trasCupon).toFixed(2)} € para envio gratis</div>}
            </div>
            <div style={{borderTop:'2px solid #111',paddingTop:12,marginTop:8,display:'flex',justifyContent:'space-between',fontSize:17,fontWeight:900,color:'#111'}}>
              <span>TOTAL</span><span style={{color:'#ff1e41'}}>{total.toFixed(2)} €</span>
            </div>

            {/* Cupon */}
            {paso===1&&(
              <div style={{marginTop:14}}>
                <div style={{display:'flex',gap:6}}>
                  <input value={coupon} onChange={e=>setCoupon(e.target.value)} onKeyDown={e=>e.key==='Enter'&&applyCoupon()} placeholder="Codigo descuento" aria-label="Código de descuento" style={{flex:1,padding:'8px 10px',border:'1px solid #e0e0e0',borderRadius:4,fontSize:12}}/>
                  <button onClick={applyCoupon} aria-label="Aplicar código de descuento" style={{padding:'8px 12px',background:'#111',color:'white',border:'none',borderRadius:4,cursor:'pointer',fontSize:12,fontWeight:700}}>OK</button>
                </div>
                {discountMsg&&<p style={{fontSize:11,color:discountInfo?'#22c55e':'#ef4444',marginTop:4}}>{discountMsg}</p>}
              </div>
            )}

            {/* CTA */}
            {paso===1&&items.length>0&&(
              <button onClick={()=>setPaso(2)} style={{width:'100%',marginTop:16,padding:'13px',background:'#ff1e41',border:'none',color:'white',fontWeight:700,fontSize:14,cursor:'pointer',borderRadius:4,letterSpacing:'0.03em'}}>
                CONTINUAR →
              </button>
            )}

            {/* c3 MÉTODO DE PAGO + CTA */}
            {paso===2&&(
              <div style={{marginTop:16}}>
                <div style={{fontSize:11,fontWeight:700,color:'#888',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:8}}>Método de pago</div>
                <div style={{display:'flex',flexDirection:'column',gap:8,marginBottom:14}}>
                  {payMethods.map(m=>{
                    const active=payMethod===m.id
                    return(
                      <button key={m.id} type="button" onClick={()=>{setPayMethod(m.id);setRedsysMsg('')}} aria-pressed={active}
                        style={{display:'flex',alignItems:'center',gap:12,padding:'11px 13px',border:active?'2px solid #ff1e41':'2px solid #ececec',background:active?'#fff5f6':'#fff',borderRadius:8,cursor:'pointer',textAlign:'left',width:'100%',fontFamily:'inherit'}}>
                        <span style={{fontSize:22,lineHeight:1}}>{m.icon}</span>
                        <span style={{flex:1,minWidth:0}}>
                          <span style={{display:'block',fontSize:14,fontWeight:800,color:'#111'}}>{m.label}</span>
                          <span style={{display:'block',fontSize:11,color:'#888'}}>{m.desc}</span>
                        </span>
                        <span aria-hidden="true" style={{width:18,height:18,flexShrink:0,borderRadius:'50%',border:active?'5px solid #ff1e41':'2px solid #ccc',boxSizing:'border-box'}}/>
                      </button>
                    )
                  })}
                </div>

                {payMethod==='transfer' ? (
                  <>
                    <button onClick={()=>doOrder('transfer')} disabled={ordering||!form.name||!form.email}
                      style={{width:'100%',padding:'13px',background:ordering?'#ccc':'#ff1e41',border:'none',color:'white',fontWeight:700,fontSize:14,cursor:'pointer',borderRadius:4,opacity:(!form.name||!form.email)?0.6:1}}>
                      {ordering?'Procesando...':'📦 PEDIDO POR TRANSFERENCIA — '+total.toFixed(2)+' €'}
                    </button>
                    <p style={{fontSize:11,color:'#888',margin:'6px 0 0',textAlign:'center'}}>Te enviaremos los datos bancarios. El pedido se prepara al recibir el pago.</p>
                  </>
                ) : (
                  <>
                    <button onClick={()=>doRedsys(payMethod)} disabled={ordering||!form.name||!form.email}
                      style={{width:'100%',padding:'13px',background:ordering?'#ccc':'#ff1e41',border:'none',color:'white',fontWeight:700,fontSize:14,cursor:'pointer',borderRadius:4,opacity:(!form.name||!form.email)?0.6:1}}>
                      {ordering?'Redirigiendo al pago seguro...':(payMethod==='card'?'💳 PAGAR CON TARJETA — ':'📱 PAGAR CON BIZUM — ')+total.toFixed(2)+' €'}
                    </button>
                    <p style={{fontSize:11,color:'#888',margin:'6px 0 0',textAlign:'center'}}>Pago seguro en el TPV del banco (Redsys). Te redirigimos para completar el pago.</p>
                  </>
                )}

                {redsysMsg && <div role="status" style={{marginTop:8,padding:'10px 12px',background:'#fff8e1',border:'1px solid #ffe0a3',borderRadius:6,fontSize:12,color:'#8a6d3b'}}>{MSG_PAGO[redsysMsg] || redsysMsg}</div>}

                {showPaypal && process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID && (
                  <>
                    <div style={{textAlign:'center',margin:'12px 0 4px',fontSize:11,color:'#bbb',letterSpacing:'0.05em'}}>— o paga con —</div>
                    <div style={{marginBottom:8}}>
                      <PayPalButton
                        getPayload={orderPayload}
                        validate={paypalValidate}
                        onSuccess={onPaypalSuccess}
                        onError={(e)=>alert(e?.message||'No se pudo completar el pago con PayPal')}
                      />
                    </div>
                  </>
                )}
                <div style={{display:'flex',gap:8,justifyContent:'center',marginTop:10,flexWrap:'wrap'}}>
                  {['🔒 SSL','Tarjeta','Bizum',...(isDistributor?['Transferencia']:[])].map(t=><span key={t} style={{fontSize:10,color:'#999'}}>{t}</span>)}
                </div>
              </div>
            )}
            {paso===1&&<p style={{textAlign:'center',fontSize:11,color:'#aaa',marginTop:8}}>🔒 Pago seguro · Devolución 14 días</p>}
          </div>
        </div>
      </div>
    </div>
  )
}
