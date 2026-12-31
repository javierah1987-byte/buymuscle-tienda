// @ts-nocheck
'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useCart } from '@/lib/cart'
import { useAuth } from '@/lib/auth'
import { SITE_URL } from '@/lib/site'
import { precioDeVenta } from '@/lib/precio'

type Variant = { id:number; value:string; hex?:string; variantId:number; stock:number; priceModifier:number; image?:string|null; images?:string[]|null }

interface Props {
  product: { id:number; name:string; price_incl_tax:number; sale_price?:number; on_sale?:boolean; stock:number; image_url:string|null; active?:boolean }
  variantsByType: Record<string, Variant[]>
  sortedTypes: string[]
  hasVariants: boolean
  offerPct?: number   // % de oferta activa (weekly_offers), inyectado por el server
  formatSlot?: any   // ADR-BM-001: pills de formato renderizadas por el server (entre precio y sabor)
}

const DIST_ACCENT = '#d9b45a'

export default function AddToCartSection({ product, variantsByType, sortedTypes, hasVariants, offerPct = 0, formatSlot = null }: Props) {
  const { add } = useCart()
  const router = useRouter()
  const { isDistributor, levelName, discountPct, overrides } = useAuth()
  const [selected, setSelected] = useState<Record<string,Variant>>({})
  const [qty, setQty] = useState(1)
  const [added, setAdded] = useState(false)

  // PVP y base (sale_price solo si on_sale), con la misma regla que la caja (lib/precio.ts).
  const { lista: listPrice, base: basePrice } = precioDeVenta(product)
  // % de distribuidor EFECTIVO: override por producto > % de grupo (igual que el servidor en
  // orderCore) → el precio mostrado coincide con el cobrado. Sin override, el % de grupo.
  const effPct = isDistributor ? (overrides?.[product.id] ?? discountPct) : 0
  const distPrice = effPct ? basePrice * (1 - effPct / 100) : basePrice
  // OFERTA (weekly_offers): % sobre el PVP. Se muestra/cobra el MENOR (idéntico a quoteOrder):
  // el cliente nunca paga más que lo anunciado, y los descuentos NO se apilan.
  const offerPrice = offerPct ? listPrice * (1 - offerPct / 100) : Infinity
  const discountedPrice = Math.round(Math.min(distPrice, offerPrice) * 100) / 100
  const showOffer = offerPct > 0 && !isDistributor && discountedPrice < basePrice
  const allTypesSelected = hasVariants ? sortedTypes.every(t => selected[t]) : true

  const selectedVariant = hasVariants && sortedTypes.length > 0 ? selected[sortedTypes[0]] : null
  const variantLabel = sortedTypes.map(t => selected[t]?.value).filter(Boolean).join(' / ')
  const variantStock = selectedVariant ? selectedVariant.stock : product.stock
  // Inactivo = retirado de la venta: ni «En stock» ni botones, tenga el stock que tenga (la caja también lo
  // rechaza: product_unavailable). Mismo criterio que el servidor: solo active === false.
  const disponible = product.active !== false
  const inStock = disponible && variantStock > 0

  // Ítem de carrito con formato/sabor/cantidad y precio (con dto. distribuidor si aplica).
  const buildCartItem = () => ({
    id: product.id,
    name: product.name,
    price: discountedPrice,
    image: product.image_url,
    variant: variantLabel,
    variantId: selectedVariant ? selectedVariant.variantId : null,
    stock: variantStock,
    qty,
  })
  const handleAdd = () => {
    if (!inStock || (hasVariants && !allTypesSelected)) return
    add(buildCartItem())
    setAdded(true)
    setTimeout(() => setAdded(false), 2000)
  }
  // COMPRAR YA: añade el ítem (respeta sabor/formato/cantidad) y salta DIRECTO al
  // checkout (carrito paso DATOS+pago), sin pasar por la revisión del carrito.
  const handleBuyNow = () => {
    if (!inStock || (hasVariants && !allTypesSelected)) return
    add(buildCartItem())
    router.push('/carrito?comprar=1')
  }

  return (
    <div>
      <div style={{ marginBottom:'1rem' }}>
        {effPct ? (
          <div style={{ fontSize:12, fontWeight:700, color:DIST_ACCENT, marginBottom:4 }}>
            🏷️ PRECIO DISTRIBUIDOR{levelName ? ' · '+levelName.toUpperCase() : ''} -{effPct}%
            <span style={{ marginLeft:8, color:'#bbb', textDecoration:'line-through', fontWeight:400 }}>
              PVP: {basePrice.toFixed(2)} €
            </span>
          </div>
        ) : null}
        {showOffer ? (
          <div style={{ display:'inline-block', fontSize:12, fontWeight:800, color:'white', background:'var(--red)', padding:'2px 8px', borderRadius:4, marginBottom:6 }}>
            ⚡ OFERTA −{Math.round(offerPct)}%
          </div>
        ) : null}
        <div style={{ display:'flex', alignItems:'baseline', gap:10 }}>
          <span style={{ fontSize:38, fontWeight:900, color:'var(--red)', letterSpacing:'-0.03em', lineHeight:1 }}>{discountedPrice.toFixed(2)} €</span>
          {!isDistributor && discountedPrice < listPrice && (
            <span style={{ fontSize:16, color:'#bbb', textDecoration:'line-through' }}>{listPrice.toFixed(2)} €</span>
          )}
        </div>
        <div style={{ fontSize:11, color:'#aaa', marginTop:2 }}>{disponible ? 'IVA incluido · Cómpralo ahora y te lo entregamos en 24-48 horas.' : 'IVA incluido'}</div>
      </div>

      {formatSlot}

      {/* Si ya no se vende, ni selector ni «Por favor selecciona…»: no se invita a elegir algo que no se puede comprar. */}
      {disponible && sortedTypes.map(typeName => (
        <div key={typeName} style={{ marginBottom:'1rem' }}>
          <label style={{ display:'block', fontSize:12, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.08em', marginBottom:6 }}>
            {typeName}
          </label>
          <select
            value={selected[typeName] ? String(selected[typeName].variantId) : ''}
            onChange={e => {
              const val = e.target.value
              const v = variantsByType[typeName].find(v => String(v.variantId) === val)
              setSelected(prev => v ? { ...prev, [typeName]: v } : (({ [typeName]:_, ...rest }) => rest)(prev))
              // Galería por sabor: si la variante tiene fotos propias, avisamos a la galería (array).
              if (typeof window !== 'undefined' && (v?.images?.length || v?.image)) window.dispatchEvent(new CustomEvent('bm-variant-image', { detail: v.images?.length ? v.images : [v.image] }))
            }}
            aria-label={typeName}
            style={{ width:'100%', padding:'10px 12px', border:'1px solid #ddd', fontSize:13, background:'white', cursor:'pointer', fontFamily:'var(--font-body)' }}>
            <option value=''>-- Selecciona {typeName} --</option>
            {variantsByType[typeName].map(v => (
              <option key={v.variantId} value={String(v.variantId)} disabled={v.stock <= 0}>
                {v.value}{v.stock <= 0 ? ' (sin stock)' : ''}
              </option>
            ))}
          </select>
          {hasVariants && !selected[typeName] && (
            <div style={{ marginTop:6, padding:'8px 12px', background:'#fff8e1', border:'1px solid #ffd54f', fontSize:12, color:'#b8860b' }}>
              ⚠️ Por favor selecciona {typeName}
            </div>
          )}
        </div>
      ))}

      <div style={{ display:'flex', gap:'1rem', marginBottom:'1rem', alignItems:'center' }}>
        <div style={{ display:'flex', border:'1px solid #e0e0e0', alignItems:'center' }}>
          <button onClick={() => setQty(q => Math.max(1,q-1))} aria-label="Disminuir cantidad"
            style={{ width:36, height:40, border:'none', background:'none', cursor:'pointer', fontSize:18, color:'#555' }}>−</button>
          <span style={{ width:44, textAlign:'center', fontSize:15, fontWeight:700 }}>{qty}</span>
          <button onClick={() => setQty(q => Math.min(variantStock, q+1))} aria-label="Aumentar cantidad"
            style={{ width:36, height:40, border:'none', background:'none', cursor:'pointer', fontSize:18, color:'#555' }}>+</button>
        </div>
        <div style={{ fontSize:11, color:'#888' }}>
          {!disponible
            ? <span style={{ color:'#ef4444' }}>● No disponible</span>
            : inStock
            ? <span style={{ color:'#22c55e' }}>● En stock ({variantStock} uds)</span>
            : <span style={{ color:'#ef4444' }}>● Sin stock</span>}
        </div>
      </div>

      
      {inStock && variantStock > 0 && variantStock <= 10 && (
        <div style={{background:'#fff5f0',border:'1px solid #fed7aa',borderRadius:6,padding:'8px 12px',marginBottom:8,display:'flex',alignItems:'center',gap:8}}>
          <span style={{fontSize:16}}>⚠️</span>
          <span style={{fontSize:13,fontWeight:700,color:'#c2410c'}}>¡Solo quedan {variantStock} unidades!</span>
        </div>
      )}
      <button
        onClick={handleAdd}
        disabled={!inStock || (hasVariants && !allTypesSelected)}
        style={{ width:'100%', padding:'14px', border:'none', fontFamily:'var(--font-body)', fontSize:14, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.05em', cursor: inStock && allTypesSelected ? 'pointer' : 'not-allowed',
          background: added ? '#22c55e' : inStock && allTypesSelected ? 'var(--red)' : '#ccc', color:'white', transition:'background 0.2s' }}>
        {added ? '✓ Añadido al carrito' : !disponible ? 'No disponible' : !inStock ? 'Sin stock' : !allTypesSelected ? 'Selecciona opciones' : '🛒 AÑADIR AL CARRITO'}
      </button>
      {/* COMPRAR YA — checkout directo con este producto (respeta sabor/formato/cantidad) */}
      <button
        onClick={handleBuyNow}
        disabled={!inStock || (hasVariants && !allTypesSelected)}
        style={{ width:'100%', marginTop:8, padding:'14px', border:'none', fontFamily:'var(--font-body)', fontSize:14, fontWeight:800, textTransform:'uppercase', letterSpacing:'0.05em', cursor: inStock && allTypesSelected ? 'pointer' : 'not-allowed',
          background: inStock && allTypesSelected ? '#111' : '#ccc', color:'white', transition:'background 0.2s', display:'flex', alignItems:'center', justifyContent:'center', gap:8 }}>
        ⚡ COMPRAR YA
      </button>
      <a href={'https://wa.me/?text='+encodeURIComponent('¡Mira este producto! '+product.name+' - '+SITE_URL+'/producto/'+product.id)}
        target="_blank" rel="noopener noreferrer"
        style={{display:'flex',alignItems:'center',justifyContent:'center',gap:8,width:'100%',padding:'10px',border:'1px solid #25d366',borderRadius:4,background:'white',color:'#25d366',fontSize:13,fontWeight:700,textDecoration:'none',marginTop:8}}>
        📱 Compartir en WhatsApp
      </a>
    </div>
  )
}
