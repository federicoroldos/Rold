// The rows of grid.html, shared with the test that checks the answer.
const CLIENTS = ['Ferretería Sur', 'Distribuidora Norte', 'Panadería La Espiga', 'Kiosco Central', 'Almacén Don Luis', 'Corralón Oeste', 'Mayorista Delta'];
const STATES = ['Pendiente', 'Preparando', 'Despachado'];

export const ROWS = Array.from({ length: 240 }, (_, k) => {
  const i = k + 1;
  return {
    nro: 70000 + i * 7,
    cliente: CLIENTS[(i * 5) % CLIENTS.length],
    estado: i % 17 === 0 ? 'Bloqueado' : STATES[i % 3],
    importe: 10000 + ((i * 7919) % 90000),
  };
});
