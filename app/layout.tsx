import type { Metadata } from 'next'
import { Heebo } from 'next/font/google'
import './globals.css'
import StoreWrapper from '@/components/StoreWrapper'
import { CartProvider } from '@/lib/cart'
import { AuthProvider } from '@/lib/auth'
import PWAInstallBanner from '@/components/PWAInstallBanner'
import { CookieConsentManager } from '@/components/CookieConsentManager'
import { jsonLdSeguro } from '@/lib/jsonLd'
import { SITE_URL } from '@/lib/site'

const heebo = Heebo({ subsets: ['latin'], variable: '--font-heebo' })

export const metadata: Metadata = {
  title: { default: 'BUYMUSCLE | Tienda Online de Suplementación Deportiva', template: '%s | BuyMuscle' },
  description: 'Tienda de suplementación deportiva en Canarias. Proteínas, creatinas, pre-entrenos y más. Envío 24-48h · Precios garantizados · Marca oficial.',
  keywords: ['suplementación', 'proteínas', 'creatina', 'musculación', 'Canarias', 'Gran Canaria'],
  authors: [{ name: 'BuyMuscle', url: 'https://tienda.buymuscle.es' }],
  creator: 'BuyMuscle',
  metadataBase: new URL('https://tienda.buymuscle.es'),
  manifest: '/manifest.json',
  appleWebApp: { capable: true, statusBarStyle: 'black-translucent', title: 'BuyMuscle' },
  formatDetection: { telephone: false },
  viewport: { width: 'device-width', initialScale: 1, maximumScale: 1, userScalable: false, viewportFit: 'cover', themeColor: '#111111' },
  icons: { apple: [{ url: '/icon?size=180', sizes: '180x180', type: 'image/png' }] },
  openGraph: { title: 'BUYMUSCLE | Suplementación Deportiva', description: 'Tu tienda de suplementación en Canarias', locale: 'es_ES', type: 'website' },
  alternates: { canonical: '/' },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className={heebo.variable}>
      <body className={heebo.className}>
        {/* Registro del SW + AUTO-RECARGA al entrar un SW nuevo (controllerchange). `wc` = la
            página ya estaba controlada (es una actualización, no la 1ª instalación) → recarga
            UNA vez para servir la versión nueva sin recargar a mano. Guarda __bmR evita bucle. */}
        <script dangerouslySetInnerHTML={{__html: "if('serviceWorker' in navigator){window.addEventListener('load',function(){var wc=!!navigator.serviceWorker.controller;navigator.serviceWorker.register('/sw.js').catch(function(e){console.log('SW error:',e)});navigator.serviceWorker.addEventListener('controllerchange',function(){if(wc&&!window.__bmR){window.__bmR=1;window.location.reload()}})})}"}} />
        {/* Datos estructurados (SEO): negocio + buscador del sitio */}
        <script type="application/ld+json" dangerouslySetInnerHTML={{__html: jsonLdSeguro({"@context":"https://schema.org","@type":"Store","name":"BuyMuscle","image":SITE_URL+"/icon?size=180","url":SITE_URL,"telephone":"+34828048310","email":"tienda@buymuscle.es","priceRange":"€€","address":{"@type":"PostalAddress","streetAddress":"Alcalde Manuel Amador Rodríguez 23","addressLocality":"Telde","addressRegion":"Las Palmas","postalCode":"35200","addressCountry":"ES"}})}} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{__html: jsonLdSeguro({"@context":"https://schema.org","@type":"WebSite","name":"BuyMuscle","url":SITE_URL,"potentialAction":{"@type":"SearchAction","target":{"@type":"EntryPoint","urlTemplate":SITE_URL+"/tienda?q={search_term_string}"},"query-input":"required name=search_term_string"}})}} />
        <AuthProvider>
          <CartProvider>
            <StoreWrapper>{children}</StoreWrapper>
          </CartProvider>
        </AuthProvider>
        <CookieConsentManager />
        <PWAInstallBanner />
      </body>
    </html>
  )
}
