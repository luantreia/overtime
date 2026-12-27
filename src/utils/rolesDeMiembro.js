/**
 * Una persona puede tener varios roles en un equipo u organización: `roles` los guarda todos y
 * `rol` es el primero, para las pantallas y consultas que miran uno solo. Los miembros cargados
 * antes de que existiera `roles` sólo tienen `rol`.
 */
export const rolesDe = (miembro) => {
  if (Array.isArray(miembro?.roles) && miembro.roles.length) return [...miembro.roles];
  return miembro?.rol ? [miembro.rol] : [];
};

/** Deja `rol` y `roles` de acuerdo. Si cambiaron los dos, manda la lista. */
export function sincronizarRoles(doc) {
  if (doc.isModified('roles') && doc.roles?.length) {
    doc.roles = [...new Set(doc.roles)];
    [doc.rol] = doc.roles;
  } else if (doc.rol && (doc.isModified('rol') || !doc.roles?.length)) {
    doc.roles = [doc.rol];
  }
}
