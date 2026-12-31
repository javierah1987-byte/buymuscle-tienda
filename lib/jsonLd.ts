// El texto de un <script type="application/ld+json">: cada «<» va con su escape unicode de JSON, así que ningún dato (una
// descripción con «</script>», también la que llega como &lt;/script&gt; y textoPlano decodifica) cierra la etiqueta.
// JSON.parse devuelve lo mismo. Es el escape de la guía de JSON-LD de Next.js.
export function jsonLdSeguro(datos: unknown): string {
  return JSON.stringify(datos).replace(/</g, '\\u003c')
}
