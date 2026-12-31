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

module.exports = { redsysUrl }
