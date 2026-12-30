// La dirección de la base (Supabase) sale de UNA variable: NEXT_PUBLIC_SUPABASE_URL.
// - Se lee con el acceso LITERAL `process.env.NEXT_PUBLIC_SUPABASE_URL`: es la única forma en que
//   Next la incrusta en el código del navegador (ni process.env[nombre] ni desestructurar).
// - Si falta, falla en claro (en el build y en el navegador), en vez de pedir a "undefined/rest/v1".
// - Sin espacios ni barra final, para poder escribir SUPABASE_URL + '/rest/v1/...'.
// next.config.js (CSP e imágenes) lee la misma variable por su cuenta: es CommonJS y no importa esto.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL
if (!url) throw new Error('Falta la variable NEXT_PUBLIC_SUPABASE_URL (la dirección de Supabase).')
export const SUPABASE_URL: string = url.trim().replace(/\/+$/, '')
