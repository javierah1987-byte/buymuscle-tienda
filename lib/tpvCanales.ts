// Los canales de las ventas de la caja de la tienda: los que cuentan el cierre Z (/api/tpv-caja) y las ventas del turno (/api/tpv-stats).
// La venta (/api/tpv-order) solo escribe uno de estos: con otro quedaría pagada y bajaría el stock, pero ningún Z la contaría.
export const CANALES_DE_LA_CAJA: string[] = ['tpv_retail', 'tpv_distributor']
