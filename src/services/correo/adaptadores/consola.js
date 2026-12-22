// Adaptador de correo "consola": no envía nada, escribe el correo en el logger.
// Es el default (CORREO_PROVEEDOR no definida o "consola"). Sirve en desarrollo
// y mientras no haya un proveedor real configurado.
//
// Ojo: el texto de un correo puede contener enlaces de recuperación (tokens).
// Por eso no se loguea el html completo. Ver decisión pendiente en el informe 96.
export const crearAdaptadorConsola = ({ logger }) => ({
  nombre: 'consola',
  async enviar({ para, asunto, html, texto }) {
    logger.info({
      message: 'Correo (adaptador consola, no enviado)',
      para,
      asunto,
      texto,
      htmlBytes: html ? Buffer.byteLength(html, 'utf8') : 0,
    });
    return { enviado: false, adaptador: 'consola' };
  },
});
