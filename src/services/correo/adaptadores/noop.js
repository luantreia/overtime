// Adaptador "noop": descarta el correo sin registrarlo. Útil en tests o en
// entornos donde no se quiere ni enviar ni loguear correos.
export const crearAdaptadorNoop = () => ({
  nombre: 'noop',
  async enviar() {
    return { enviado: false, adaptador: 'noop' };
  },
});
