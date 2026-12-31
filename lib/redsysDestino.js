// El destino de Redsys, en un solo sitio: lo usan lib/redsys.ts (adónde va el formulario del pago) y
// next.config.js (la CSP, form-action), para que los dos apunten siempre al mismo TPV.
// REDSYS_ENV=prod → el TPV real; cualquier otro valor, o ninguno → el de pruebas.
// Va en CommonJS para que next.config.js lo pueda cargar. La CSP se calcula al compilar: si cambia
// REDSYS_ENV, hace falta una subida nueva (como con cualquier otra variable).
const REDSYS_URLS = {
  prod: 'https://sis.redsys.es/sis/realizarPago',
  test: 'https://sis-t.redsys.es:25443/sis/realizarPago',
}

const redsysUrl = (env) => (env === 'prod' ? REDSYS_URLS.prod : REDSYS_URLS.test)

// ¿Se puede cobrar con Redsys? Con comercio y clave; y en producción (VERCEL_ENV=production), solo con REDSYS_ENV=prod exacto:
// con cualquier otro valor, el pago iría al TPV de pruebas sin avisar. Lo usan el pago al ejecutar (redsysConfigured: si no,
// 503) y la CSP al compilar (Redsys solo entra en form-action si está listo).
const redsysListo = (e) =>
  Boolean(e.REDSYS_MERCHANT_CODE && e.REDSYS_SECRET) && (e.VERCEL_ENV !== 'production' || e.REDSYS_ENV === 'prod')

// En producción, con Redsys configurado, un REDSYS_ENV que no sea «prod» exacto para la compilación (next.config.js).
const REDSYS_ENV_MAL = 'En producción, REDSYS_ENV tiene que ser «prod».'
const redsysEnvMal = (e) => e.VERCEL_ENV === 'production' && Boolean(e.REDSYS_MERCHANT_CODE) && e.REDSYS_ENV !== 'prod'

module.exports = { redsysUrl, redsysListo, redsysEnvMal, REDSYS_ENV_MAL }
