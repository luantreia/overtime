// services/lodService.js
//
// Alta de una LoD (League of Dodgeball): un certamen cuyas categorías llevan ranking de jugadores. No
// tiene equipos, fases ni temporadas: el ranking va por cuartos del año (utils/periodoRanked.js).
import mongoose from 'mongoose';
import Certamen from '../models/Competencia/Certamen.js';
import Competencia from '../models/Competencia/Competencia.js';
import Organizacion from '../models/Organizacion.js';
import { CertamenError, crearCertamen, exigirCategoriaLibre, exigirOrganizacion, ubicarCategoria } from './certamenService.js';

const MODALIDADES = Competencia.schema.path('modalidad').enumValues;
const CATEGORIAS = Competencia.schema.path('categoria').enumValues;

function leerCategorias(lista) {
  if (!Array.isArray(lista) || !lista.length) throw new CertamenError(400, 'Elegí al menos una modalidad.');
  const unicas = new Map();
  for (const c of lista) {
    if (!MODALIDADES.includes(c?.modalidad) || !CATEGORIAS.includes(c?.categoria)) throw new CertamenError(400, 'Hay una modalidad que no existe.');
    unicas.set(`${c.modalidad} ${c.categoria}`, { modalidad: c.modalidad, categoria: c.categoria });
  }
  return [...unicas.values()];
}

const buscar = async (Modelo, id, campos) => {
  const doc = typeof id === 'string' && mongoose.isObjectIdOrHexString(id) ? await Modelo.findById(id).select(campos).lean() : null;
  if (!doc) throw new CertamenError(404, 'No encontramos esa LoD.');
  return doc;
};

/** A qué se le suma: una LoD con varias modalidades, una que va sola, o una nueva. */
async function leerDestino({ certamenId, competenciaId, organizacion, nombre }) {
  if (certamenId) {
    const certamen = await buscar(Certamen, certamenId, 'organizacion nombre');
    if (await Competencia.exists({ certamen: certamen._id, rankedEnabled: { $ne: true } })) {
      throw new CertamenError(400, 'Esa competencia no es una LoD: tiene categorías sin ranking.');
    }
    return { organizacion: certamen.organizacion, nombre: certamen.nombre, certamen };
  }
  if (competenciaId) {
    const sola = await buscar(Competencia, competenciaId, 'organizacion nombre certamen modalidad categoria rankedEnabled');
    if (sola.certamen || !sola.rankedEnabled) throw new CertamenError(400, 'Esa competencia no es una LoD que vaya sola. Actualizá la página.');
    return { organizacion: sola.organizacion, nombre: sola.nombre, sola };
  }
  if (!mongoose.isObjectIdOrHexString(organizacion) || !(await Organizacion.exists({ _id: organizacion }))) {
    throw new CertamenError(404, 'No encontramos la organización.');
  }
  return { organizacion, nombre };
}

/** Body: { categorias: [{ modalidad, categoria }] } y `certamenId`, `competenciaId` o `organizacion` y `nombre`. */
export async function altaLod({ body = {}, usuario }) {
  const categorias = leerCategorias(body.categorias);
  const destino = await leerDestino(body ?? {});
  await exigirOrganizacion(destino.organizacion, usuario);

  const session = await mongoose.startSession();
  try {
    let salida;
    await session.withTransaction(async () => {
      const certamen = destino.certamen
        ?? await crearCertamen({ organizacion: destino.organizacion, nombre: destino.nombre, tipo: 'liga', creadoPor: usuario.uid }, session);
      // Escribirlo hace chocar a dos pedidos a la vez: el segundo ve lo que creó el primero.
      await Certamen.updateOne({ _id: certamen._id }, { $set: { updatedAt: new Date() } }, { session });
      if (destino.sola) await ubicarCategoria(destino.sola, certamen._id, session);
      const creadas = [];
      for (const c of categorias) {
        await exigirCategoriaLibre({ certamenId: certamen._id, ...c }, session);
        const [nueva] = await Competencia.create([{
          ...c,
          nombre: `${certamen.nombre} ${c.modalidad} ${c.categoria}`,
          organizacion: destino.organizacion,
          certamen: certamen._id,
          tipo: 'liga',
          rankedEnabled: true,
          fechaInicio: new Date(),
          estado: 'en_curso',
          creadoPor: usuario.uid,
          administradores: [usuario.uid],
        }], { session });
        creadas.push({ _id: nueva._id, nombre: nueva.nombre, ...c });
      }
      salida = { certamenId: certamen._id, nombre: certamen.nombre, categorias: creadas };
    });
    return salida;
  } catch (error) {
    if (error?.code === 11000) throw new CertamenError(409, `Ya tenés una competencia que se llama "${String(destino.nombre).trim()}".`);
    throw error;
  } finally {
    await session.endSession();
  }
}
