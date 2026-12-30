// @ts-nocheck
'use client'
import{useEffect,useState}from 'react'
import { SUPABASE_URL } from '@/lib/supabaseUrl'
import Link from 'next/link'
import { authHeaders } from '@/lib/supabaseBrowser'
const S=SUPABASE_URL
const K=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const h={apikey:K,'Authorization':'Bearer '+K}
const GRUPOS=[
  {g:'🛒 Ventas y pedidos', items:[
    {icon:'📦',t:'Pedidos Online',href:'/admin/pedidos',c:'#ff1e41'},
    {icon:'🖥️',t:'TPV Tienda física',href:'/tpv',c:'#f59e0b'},
    {icon:'💰',t:'Caja',href:'/admin/caja',c:'#059669'},
    {icon:'🔄',t:'Devoluciones',href:'/admin/devoluciones',c:'#dc2626'},
    {icon:'🛒',t:'Carritos abandonados',href:'/admin/abandoned',c:'#ff1e41'},
    {icon:'📈',t:'Estimador de pedidos',href:'/admin/estimador',c:'#0ea5e9'},
  ]},
  {g:'📦 Catálogo y stock', items:[
    {icon:'📦',t:'Productos',href:'/admin/productos',c:'#22c55e'},
    {icon:'➕',t:'Nuevo producto',href:'/admin/nuevo-producto',c:'#ff6b35'},
    {icon:'📊',t:'Gestión de stock',href:'/admin/stock',c:'#22c55e'},
    {icon:'🎯',t:'Precios masivos',href:'/admin/precios',c:'#ef4444'},
    {icon:'🖼️',t:'Imágenes pendientes',href:'/admin/imagenes',c:'#8b5cf6'},
    {icon:'🏷️',t:'Descuentos',href:'/admin/descuentos',c:'#f59e0b'},
    {icon:'⭐',t:'Reseñas',href:'/admin/resenas',c:'#f59e0b'},
  ]},
  {g:'📣 Marketing', items:[
    {icon:'📅',t:'Ofertas de la semana',href:'/admin/ofertas-semana',c:'#ff1e41'},
    {icon:'✍️',t:'Blog',href:'/admin/blog',c:'#8b5cf6'},
    {icon:'📱',t:'RRSS',href:'/admin/rrss',c:'#E1306C'},
    {icon:'📧',t:'Newsletter',href:'/admin/newsletter',c:'#3b82f6'},
    {icon:'📊',t:'Suscriptores',href:'/admin/suscriptores',c:'#3b82f6'},
    {icon:'📧',t:'Email (Resend)',href:'https://resend.com',c:'#6b7280',ext:true},
  ]},
  {g:'👥 Clientes y distribución', items:[
    {icon:'👥',t:'Clientes',href:'/admin/clientes',c:'#8b5cf6'},
    {icon:'🤝',t:'Distribuidores',href:'/distribuidores',c:'#3b82f6'},
    {icon:'📥',t:'Solicitudes distrib.',href:'/admin/solicitudes',c:'#f59e0b'},
  ]},
  {g:'📊 Análisis y finanzas', items:[
    {icon:'📊',t:'Métricas',href:'/admin/metricas',c:'#22c55e'},
    {icon:'🧾',t:'Holded Facturas',href:'https://app.holded.com',c:'#6b7280',ext:true},
  ]},
]
export default function AdminDashboard(){
  const[stats,setStats]=useState({facturacion:0,pedidos:0,pendientes:0,tpv:0,productos:0,stockBajo:0,ticketMedio:0})
  const[orders,setOrders]=useState([])
  const[ventas7,setVentas7]=useState([])
  const[selected,setSelected]=useState([])
  const[bulkStatus,setBulkStatus]=useState('shipped')
  const[saving,setSaving]=useState(false)
  const[msg,setMsg]=useState('')

  useEffect(()=>{load();},[])
  useEffect(()=>{
    if(stats.pendientes>0){
      document.title='✱ ('+stats.pendientes+') Admin - BuyMuscle'
      // a4: Notificación browser si hay pendientes nuevos
      if(stats.pendientes > 0 && 'Notification' in window && Notification.permission === 'granted') {
        new Notification('BuyMuscle Admin', {body: stats.pendientes+' pedido'+( stats.pendientes>1?'s':'')+' pendiente'+( stats.pendientes>1?'s':''), icon: '/icon'})
      }
    } else {
      document.title='Admin - BuyMuscle'
    }
  },[stats.pendientes])

  async function load(){
    try{
      const [r1,r2,r3,r4,r5]=await Promise.all([
        fetch(S+'/rest/v1/orders?select=id,total,status,created_at,customer_name,customer_email&order=created_at.desc&limit=15',{headers:await authHeaders()}),
        fetch(S+'/rest/v1/orders?select=total,status',{headers:await authHeaders()}),
        fetch(S+'/rest/v1/products?select=count&active=eq.true',{headers:{...h,'Prefer':'count=exact','Range':'0-0'}}),
        fetch(S+'/rest/v1/products?select=count&stock=lte.10&active=eq.true',{headers:{...h,'Prefer':'count=exact','Range':'0-0'}}),
        fetch(S+'/rest/v1/orders?select=total,created_at&status=neq.cancelled',{headers:await authHeaders()}),
      ])
      const os=await r1.json()
      const all=await r2.json()
      const prodCt=parseInt(r3.headers.get('content-range')?.split('/')[1]||'0')
      const stCt=parseInt(r4.headers.get('content-range')?.split('/')[1]||'0')
      const v7data=await r5.json()
      setOrders(os||[])
      const filt=(all||[]).filter(o=>o.status!=='cancelled')
      const facturacion=filt.reduce((s,o)=>s+Number(o.total||0),0)
      const pendientes=(all||[]).filter(o=>o.status==='pending').length
      const tpv=(all||[]).filter(o=>o.channel?.includes('tpv')).length
      const ticketMedio=filt.length>0?facturacion/filt.length:0
      setStats({facturacion,pedidos:(all||[]).length,pendientes,tpv,productos:prodCt,stockBajo:stCt,ticketMedio})
      // Ventas 7 dias
      const hoy=new Date()
      const mapa={}
      for(let i=0;i<7;i++){const d=new Date(hoy);d.setDate(hoy.getDate()-6+i);mapa[d.toISOString().split('T')[0]]=0}
      const hace7=new Date(hoy);hace7.setDate(hoy.getDate()-6)
      ;(v7data||[]).filter(o=>new Date(o.created_at)>=hace7).forEach(o=>{const d=o.created_at?.split('T')[0];if(d in mapa) mapa[d]+=Number(o.total||0)})
      setVentas7(Object.entries(mapa).map(([dia,total])=>({dia:dia.slice(5),total})))
    }catch(e){console.error(e)}
  }

  async function bulkUpdate(){
    if(!selected.length)return
    setSaving(true)
    // Vía la ruta server: al marcar 'paid' descuenta stock una sola vez y al
    // marcar 'shipped' envía el email de seguimiento (un PATCH directo a
    // orders se saltaría ambas cosas).
    const done=[]
    for(const id of selected){
      const r=await fetch('/api/admin/order-status',{method:'POST',
        headers:{'Content-Type':'application/json'},credentials:'same-origin',
        body:JSON.stringify({id,status:bulkStatus})})
      const d=await r.json().catch(()=>({}))
      if(r.ok&&d.ok) done.push(id)
    }
    setOrders(o=>o.map(x=>done.includes(x.id)?{...x,status:bulkStatus}:x))
    setSelected([]);setSaving(false)
    setMsg(done.length===selected.length?'Estado actualizado':('Actualizados '+done.length+' de '+selected.length))
    setTimeout(()=>setMsg(''),2500)
  }

  const fmt=d=>new Date(d).toLocaleDateString('es-ES',{day:'2-digit',month:'short'})
  const SC={pending:'#f59e0b',processing:'#3b82f6',shipped:'#8b5cf6',delivered:'#22c55e',cancelled:'#ef4444',tpv:'#555'}
  const SL={pending:'Pendiente',processing:'Preparando',shipped:'Enviado',delivered:'Entregado',cancelled:'Cancelado',tpv:'TPV'}


  return(
    <div style={{background:'#f4f5f7',minHeight:'100vh',fontFamily:'Arial,sans-serif',color:'#111'}}>
      <div style={{background:'#ffffff',padding:'16px 28px',display:'flex',alignItems:'center',justifyContent:'space-between',borderBottom:'1px solid #e8e8e8'}}>
        <div style={{display:'flex',alignItems:'center',gap:14}}>
          <span style={{fontSize:20,fontWeight:900,color:'#ff1e41',letterSpacing:'-1px'}}>BUYMUSCLE</span>
          <span style={{fontSize:12,color:'#888888'}}>{stats.pendientes>0?'Panel de Administracion ('+stats.pendientes+' pendientes)':'Panel de Administracion'}</span>
        </div>
        <a href="/tienda" style={{fontSize:12,color:'#888888',textDecoration:'none'}}>Ir a la tienda →</a>
      </div>

      <div style={{maxWidth:1400,margin:'0 auto',padding:'20px 20px'}}>
        {msg&&<div style={{background:'#166534',padding:'8px 16px',marginBottom:12,fontSize:13,borderRadius:4}}>{msg}</div>}

        {/* ACCIONES RAPIDAS */}
        <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:8,marginBottom:11}}>
          <a href="/admin/nuevo-producto" style={{display:'block',background:'rgba(255,107,53,0.1)',border:'1px solid rgba(255,107,53,0.4)',padding:'9px 12px',textDecoration:'none',borderRadius:6}}>
            <div style={{fontSize:17,marginBottom:2}}>➕</div>
            <div style={{fontSize:12,fontWeight:800,color:'#111',marginBottom:1}}>Nuevo producto</div>
            <div style={{fontSize:11,color:'#888888'}}>Añadir al catalogo</div>
          </a>
          <a href="/admin/pedidos?status=pending" style={{display:'block',background:stats.pendientes>0?'rgba(245,158,11,0.15)':'#ffffff',border:'1px solid rgba(245,158,11,0.4)',padding:'9px 12px',textDecoration:'none',borderRadius:6}}>
            <div style={{fontSize:17,marginBottom:2}}>📦</div>
            <div style={{fontSize:12,fontWeight:800,color:'#111',marginBottom:1}}>Pedidos pendientes</div>
            <div style={{fontSize:11,color:'#888888'}}>{stats.pendientes} sin gestionar</div>
          </a>
          <a href="/admin/stock" style={{display:'block',background:stats.stockBajo>50?'rgba(239,68,68,0.1)':'rgba(34,197,94,0.08)',border:'1px solid rgba(34,197,94,0.4)',padding:'9px 12px',textDecoration:'none',borderRadius:6}}>
            <div style={{fontSize:17,marginBottom:2}}>📊</div>
            <div style={{fontSize:12,fontWeight:800,color:'#111',marginBottom:1}}>Gestion de stock</div>
            <div style={{fontSize:11,color:'#888888'}}>{stats.stockBajo} referencias bajas</div>
          </a>
          <a href="/tpv" style={{display:'block',background:'rgba(59,130,246,0.1)',border:'1px solid rgba(59,130,246,0.4)',padding:'9px 12px',textDecoration:'none',borderRadius:6}}>
            <div style={{fontSize:17,marginBottom:2}}>🖥️</div>
            <div style={{fontSize:12,fontWeight:800,color:'#111',marginBottom:1}}>Ir al TPV</div>
            <div style={{fontSize:11,color:'#888888'}}>Punto de venta</div>
          </a>
        </div>

        {/* KPIs */}
        <div style={{display:'grid',gridTemplateColumns:'repeat(7,1fr)',gap:8,marginBottom:11}} className="admin-kpis">
          {[
            {label:'FACTURACION',val:stats.facturacion.toFixed(0)+' €',icon:'💰',c:'#22c55e'},
            {label:'PEDIDOS',val:stats.pedidos,icon:'📦',c:'#111',href:'/admin/pedidos'},
            {label:'PENDIENTES',val:stats.pendientes,icon:'⏳',c:stats.pendientes>0?'#f59e0b':'white',href:'/admin/pedidos?status=pending'},
            {label:'VENTAS TPV',val:stats.tpv,icon:'🛒',c:'#111',href:'/tpv'},
            {label:'PRODUCTOS',val:stats.productos,icon:'📋',c:'#3b82f6',href:'/admin/productos'},
            {label:'STOCK BAJO',val:stats.stockBajo,icon:'⚠️',c:stats.stockBajo>50?'#ef4444':'#f59e0b',href:'/admin/stock'},
            {label:'TICKET MEDIO',val:stats.ticketMedio.toFixed(0)+' €',icon:'📈',c:'#8b5cf6'},
          ].map(k=>(
            <div key={k.label} onClick={function(){if(k.href)window.location.href=k.href}} style={{background:'#ffffff',border:'1px solid #e8e8e8',padding:'8px 8px',textAlign:'center',cursor:k.href?'pointer':'default'}}>
              <div style={{fontSize:15,marginBottom:2}}>{k.icon}</div>
              <div style={{fontSize:17,fontWeight:900,color:k.c}}>{k.val}</div>
              <div style={{fontSize:9,color:'#888888',textTransform:'uppercase',letterSpacing:'0.1em',marginTop:2}}>{k.label}</div>
            </div>
          ))}
        </div>

        {/* Grafico 7 dias */}
        {ventas7.length>0&&<div style={{background:'#ffffff',border:'1px solid #e8e8e8',padding:12,marginBottom:11}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:14}}>
            <div style={{fontSize:11,fontWeight:700,textTransform:'uppercase',letterSpacing:'0.1em',color:'#888888'}}>📈 Ventas ultimos 7 dias</div>
            <div style={{fontSize:12,color:'#666666'}}>
              Total: <strong style={{color:'#111'}}>{ventas7.reduce((s,v)=>s+v.total,0).toFixed(0)} €</strong>
              {' · '}Media: <strong style={{color:'#111'}}>{(ventas7.reduce((s,v)=>s+v.total,0)/7).toFixed(0)} €/dia</strong>
            </div>
          </div>
          <div style={{display:'flex',alignItems:'flex-end',gap:6,height:44}}>
            {ventas7.map((v,i)=>{
              const mx=ventas7.length>0?ventas7.reduce(function(a,x){return x.total>a?x.total:a},1):1; const hh=Math.max(4,Math.round((v.total/mx)*38))
              return(
                <div key={i} style={{flex:1,display:'flex',flexDirection:'column',alignItems:'center',gap:3}}>
                  {v.total>0&&<div style={{fontSize:9,color:'#666666'}}>{v.total.toFixed(0)}</div>}
                  <div style={{width:'100%',height:hh,background:i===6?'#ff1e41':'rgba(255,30,65,0.3)',borderRadius:'2px 2px 0 0'}}/>
                  <div style={{fontSize:9,color:'#999999'}}>{v.dia}</div>
                </div>
              )
            })}
          </div>
        </div>}

        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:18}}>
          {/* Pedidos con cambio masivo */}
          <div>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:10}}>
              {/* a5 COMPARATIVA */}
        <div style={{display:'flex',gap:10,flexWrap:'wrap',marginBottom:20}}>
          {[
            {label:'Facturacion',val:stats.facturacion.toFixed(0)+' €',c:'#22c55e'},
            {label:'Ticket medio',val:stats.ticketMedio.toFixed(0)+' €',c:'#8b5cf6'},
            {label:'Pendientes',val:String(stats.pendientes),c:stats.pendientes>0?'#f59e0b':'#555'},
            {label:'Stock bajo',val:stats.stockBajo+' refs',c:stats.stockBajo>50?'#ef4444':'#f59e0b'},
          ].map(function(m){return(
            <div key={m.label} style={{background:'#ffffff',border:'1px solid #e4e4e4',padding:'10px 16px',borderRadius:4,flex:1,minWidth:120}}>
              <div style={{fontSize:9,color:'#666',marginBottom:4,textTransform:'uppercase',letterSpacing:'0.06em'}}>{m.label}</div>
              <div style={{fontSize:18,fontWeight:800,color:m.c}}>{m.val}</div>
            </div>
          )})}
        </div>
        <div style={{fontSize:11,fontWeight:700,textTransform:'uppercase',letterSpacing:'0.1em',color:'#888888'}}>📋 Ultimos pedidos</div>
              <Link href="/admin/pedidos" style={{fontSize:12,color:'#ff1e41',textDecoration:'none'}}>Ver todos →</Link>
            </div>
            {selected.length>0&&<div style={{background:'rgba(255,30,65,0.1)',border:'1px solid rgba(255,30,65,0.3)',padding:'8px 12px',marginBottom:8,display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
              <span style={{fontSize:12,color:'#333333'}}>{selected.length} seleccionado{selected.length!==1?'s':''}</span>
              <select value={bulkStatus} onChange={e=>setBulkStatus(e.target.value)}
                style={{background:'#fff',border:'1px solid #ccc',color:'#111',padding:'3px 8px',fontSize:12,fontFamily:'inherit',flex:1}}>
                <option value="processing">📦 Preparando</option>
                <option value="shipped">🚚 Enviado</option>
                <option value="delivered">✅ Entregado</option>
                <option value="cancelled">❌ Cancelado</option>
              </select>
              <button onClick={bulkUpdate} disabled={saving}
                style={{background:'#ff1e41',color:'white',border:'none',padding:'4px 12px',fontSize:12,fontWeight:700,cursor:'pointer',fontFamily:'inherit'}}>
                {saving?'...':'Aplicar'}
              </button>
              <button onClick={()=>setSelected([])} style={{background:'transparent',border:'1px solid #cccccc',color:'#666666',padding:'4px 8px',fontSize:11,cursor:'pointer',fontFamily:'inherit'}}>✕</button>
            </div>}
            <div style={{background:'#ffffff',border:'1px solid #e8e8e8'}}>
              {orders.map(o=>{
                const isSel=selected.includes(o.id)
                return(
                  <div key={o.id} onClick={()=>setSelected(s=>isSel?s.filter(x=>x!==o.id):[...s,o.id])}
                    style={{display:'flex',alignItems:'center',gap:8,padding:'9px 12px',borderBottom:'1px solid #f2f2f2',cursor:'pointer',background:isSel?'rgba(255,30,65,0.08)':'transparent'}}>
                    <div style={{width:14,height:14,border:'1px solid',borderColor:isSel?'#ff1e41':'#cccccc',background:isSel?'#ff1e41':'transparent',flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',fontSize:9}}>
                      {isSel?'✓':''}
                    </div>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:12,fontWeight:700,color:'#222222',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>
                        {o.customer_name||o.customer_email||'BM-'+String(o.id || '').slice(0,6).toUpperCase()}
                      </div>
                      <div style={{fontSize:10,color:'#888888'}}>{fmt(o.created_at)}</div>
                    </div>
                    <div style={{fontSize:13,fontWeight:700,color:'#ff1e41',flexShrink:0}}>{Number(o.total||0).toFixed(0)} €</div>
                    <span style={{fontSize:10,padding:'2px 7px',background:(SC[o.status]||'#555')+'20',color:SC[o.status]||'#555',border:'1px solid '+(SC[o.status]||'#555')+'40',flexShrink:0,fontWeight:600}}>
                      {SL[o.status]||o.status}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Modulos */}
          {/* a5: Comparativa métricas */}
          <div style={{background:'#ffffff',border:'1px solid #e8e8e8',padding:'16px',marginBottom:16}}>
            <div style={{fontSize:11,fontWeight:700,textTransform:'uppercase',letterSpacing:'0.1em',color:'#888888',marginBottom:12}}>📊 RESUMEN PERIODO</div>
            <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:10}}>
              {[
                {label:'Facturacion total',val:stats.facturacion.toFixed(0)+' €',color:'#ff1e41',icon:'💰'},
                {label:'Ticket medio',val:stats.ticketMedio.toFixed(0)+' €',color:'#8b5cf6',icon:'🎫'},
                {label:'Productos activos',val:stats.productos,color:'#22c55e',icon:'📦'},
              ].map(function(m){return(
                <div key={m.label} style={{textAlign:'center',padding:'10px 6px',background:'#ffffff',borderRadius:4}}>
                  <div style={{fontSize:20,marginBottom:4}}>{m.icon}</div>
                  <div style={{fontSize:20,fontWeight:900,color:m.color,lineHeight:1}}>{m.val}</div>
                  <div style={{fontSize:10,color:'#999999',marginTop:4,textTransform:'uppercase'}}>{m.label}</div>
                </div>
              )})}
            </div>
          </div>

          <div>
            <div style={{fontSize:11,fontWeight:800,textTransform:'uppercase',letterSpacing:'0.1em',color:'#888',marginBottom:12}}>⚡ Todas las secciones</div>
            {GRUPOS.map(gr=>(
              <div key={gr.g} style={{marginBottom:16}}>
                <div style={{fontSize:12.5,fontWeight:800,color:'#444',marginBottom:8}}>{gr.g}</div>
                <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(150px,1fr))',gap:8}}>
                  {gr.items.map(m=>(
                    <a key={m.href} href={m.href} target={m.ext?'_blank':undefined}
                      style={{display:'flex',alignItems:'center',gap:10,background:'#fff',border:'1px solid #ececec',padding:'11px 12px',textDecoration:'none',borderRadius:10,boxShadow:'0 1px 2px rgba(0,0,0,0.04)',transition:'all 0.15s'}}
                      onMouseEnter={e=>{e.currentTarget.style.borderColor=m.c;e.currentTarget.style.boxShadow='0 4px 12px rgba(0,0,0,0.09)'}}
                      onMouseLeave={e=>{e.currentTarget.style.borderColor='#ececec';e.currentTarget.style.boxShadow='0 1px 2px rgba(0,0,0,0.04)'}}>
                      <div style={{width:38,height:38,borderRadius:9,background:m.c+'18',display:'flex',alignItems:'center',justifyContent:'center',fontSize:18,flexShrink:0}}>{m.icon}</div>
                      <div style={{fontSize:12.5,fontWeight:700,color:'#222',lineHeight:1.2}}>{m.t}</div>
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
