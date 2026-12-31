// @ts-nocheck
// El texto de la ficha para los buscadores: la meta descripción y la description del JSON-LD, sin HTML ni entidades y cortados sin
// partir palabras. Un inactivo lleva siempre el texto R, porque una descripción vieja puede decir «cómpralo ya»; un activo sin
// descripción, el A. Ni precio ni impuestos: Google guarda el fragmento días, y el precio ya va en el JSON-LD.
const ENTIDADES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó',
  uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü',
  iexcl: '¡', iquest: '¿', ordf: 'ª', ordm: 'º', deg: '°', middot: '·', laquo: '«', raquo: '»', hellip: '…', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', euro: '€', reg: '®', trade: '™', copy: '©', times: '×', micro: 'µ', sup2: '²', sup3: '³' }
const letra = (n) => (n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' ')
const entidades = (s) => s.replace(/&#(\d+);/g, (_, n) => letra(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => letra(parseInt(h, 16)))
  .replace(/&([a-z][a-z0-9]*);/gi, (_, e) => ENTIDADES[e] ?? ' ')

// Como `plain` del feed (sin etiquetas y con los espacios juntos), y además sin entidades (dos pasadas, por si vienen dobles).
export function textoPlano(html){
  const sinEtiquetas = String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/<[a-z!/][^>]*$/i, ' ')   // y una etiqueta cortada al final
  // Sin el espacio que deja una etiqueta delante de la puntuación («<b>suero</b>.» → «suero.»).
  return entidades(entidades(sinEtiquetas)).replace(/\s+/g, ' ').replace(/ ([.,;:!?)»])/g, '$1').trim()
}

// Corta en el último espacio antes de max (si queda al menos el 60 %), sin puntuación colgando, y marca el corte con «…».
export function cortar(texto, max){
  if(texto.length <= max) return texto
  const i = texto.slice(0, max + 1).lastIndexOf(' ')
  return (i >= max * 0.6 ? texto.slice(0, i) : texto.slice(0, max)).replace(/[\s,;:.·–—-]+$/, '') + '…'
}

// Para comparar el nombre y la marca: en minúsculas, sin tildes, y cada tramo que no sea letra ni cifra, un espacio.
const plano = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^0-9a-z]+/).filter(Boolean).join(' ')

// «{Nombre} de {Marca}», salvo que no haya marca, que el nombre ya la lleve (como palabras enteras) o que sea BuyMuscle, se escriba
// como se escriba: la frase ya acaba en «en BuyMuscle Canarias», y esa marca la llevan también productos de otras.
export function conMarca(p){
  const m = plano(p.brand)
  const sobra = !m || m.replace(/ /g, '') === 'buymuscle' || (' ' + plano(p.name) + ' ').includes(' ' + m + ' ')
  return sobra ? p.name : p.name + ' de ' + p.brand
}

// p: la fila de products con categories(name). Inactivo = active false, el mismo criterio que la ficha y la caja.
export function metaDescripcion(p){
  const quien = conMarca(p)
  if(p.active === false){
    const cat = p.categories?.name
    return quien + ': ahora no está disponible. Mira otros productos ' + (cat ? 'de ' + cat + ' ' : '') + 'en BuyMuscle Canarias.'
  }
  const d = textoPlano(p.description)
  return d ? cortar(d, 155) : quien + ': consulta su ficha y su precio en BuyMuscle Canarias, tienda de suplementación deportiva.'
}
