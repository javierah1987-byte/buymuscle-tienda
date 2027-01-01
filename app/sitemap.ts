import { SUPABASE_URL } from '@/lib/supabaseUrl'
import { createClient } from '@supabase/supabase-js'
import { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/site'

const S=SUPABASE_URL
const K=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

const BASE = SITE_URL

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const db = createClient(S, K)
  
  // Páginas estáticas
  const staticPages = [
    { url: BASE, lastModified: new Date(), changeFrequency: 'daily' as const, priority: 1 },
    { url: BASE + '/tienda', lastModified: new Date(), changeFrequency: 'daily' as const, priority: 0.9 },
    { url: BASE + '/carrito', lastModified: new Date(), changeFrequency: 'weekly' as const, priority: 0.5 },
    { url: BASE + '/blog', lastModified: new Date(), changeFrequency: 'weekly' as const, priority: 0.7 },
    { url: BASE + '/sport-wear', lastModified: new Date(), changeFrequency: 'weekly' as const, priority: 0.7 },
    { url: BASE + '/veganos', lastModified: new Date(), changeFrequency: 'weekly' as const, priority: 0.7 },
    { url: BASE + '/distribuidores', lastModified: new Date(), changeFrequency: 'monthly' as const, priority: 0.6 },
    { url: BASE + '/sobre-nosotros', lastModified: new Date(), changeFrequency: 'monthly' as const, priority: 0.5 },
    { url: BASE + '/politica-privacidad', lastModified: new Date(), changeFrequency: 'monthly' as const, priority: 0.3 },
    { url: BASE + '/politica-cookies', lastModified: new Date(), changeFrequency: 'monthly' as const, priority: 0.3 },
    { url: BASE + '/aviso-legal', lastModified: new Date(), changeFrequency: 'monthly' as const, priority: 0.3 },
    { url: BASE + '/politica-envios', lastModified: new Date(), changeFrequency: 'monthly' as const, priority: 0.4 },
    { url: BASE + '/devoluciones', lastModified: new Date(), changeFrequency: 'monthly' as const, priority: 0.4 },
    { url: BASE + '/faq', lastModified: new Date(), changeFrequency: 'monthly' as const, priority: 0.5 },
  ]

  // Productos activos, también sin stock (siguen a la venta: es el mismo producto cuando vuelva a entrar), y todos: sin tope de
  // 500. De 1000 en 1000, que es lo que devuelve la API de una vez. Los inactivos siguen fuera.
  const products = []
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await db.from('products').select('id, updated_at').eq('active', true)
      .order('id', { ascending: false }).range(desde, desde + 999)
    if (error) break   // como antes: un error de la base no tumba el sitemap (sale con lo que haya)
    products.push(...(data || []))
    if (!data || data.length < 1000) break
  }

  const productPages = (products || []).map(p => ({
    url: `${BASE}/producto/${p.id}`,
    lastModified: new Date(p.updated_at || new Date()),
    changeFrequency: 'weekly' as const,
    priority: 0.8,
  }))

  // Blog posts. blog_posts no tiene updated_at: pedirlo hacía fallar la consulta (400) y el sitemap salía sin el blog.
  // La fecha es la de publicación o, si no la hay, la de creación.
  const { data: posts } = await db.from('blog_posts')
    .select('slug, published_at, created_at')
    .eq('published', true)
    .order('created_at', { ascending: false })
    .limit(100)

  const blogPages = (posts || []).map(p => ({
    url: `${BASE}/blog/${p.slug}`,
    lastModified: new Date(p.published_at || p.created_at || new Date()),
    changeFrequency: 'monthly' as const,
    priority: 0.6,
  }))

  return [...staticPages, ...productPages, ...blogPages]
}
