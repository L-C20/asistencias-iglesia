const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../database');
const mov = require('../movimientos');
const { verifyToken, verificarSuperadmin, puedeVerTodas } = require('../middleware/auth');
const { nuevoCodigo, SELECT_IGLESIA, ministeriosSQL, configDeIglesia, normalizarGrupos, normalizarDiasCulto, DIAS_CULTO_POR_DEFECTO } = require('../config');
const router = express.Router();

const LARGO_MINIMO_PASSWORD = 6;

// Máximo de usuarios: un entero de 1 a 200, null para quitar el límite; undefined si no vino
function leerMaxUsuarios(valor) {
  if (valor === undefined) return undefined;
  if (valor === null || valor === '') return null;
  const n = Number(valor);
  return Number.isInteger(n) && n >= 1 && n <= 200 ? n : NaN;
}

// Iglesia central de la que depende una filial: null si no es filial; NaN si no vale.
// Una central no puede ser filial de otra ni de sí misma.
async function leerMadre(valor, propiaId) {
  if (valor === undefined) return undefined;
  if (valor === null || valor === '') return null;
  const id = Number(valor);
  if (!Number.isInteger(id) || id === Number(propiaId)) return NaN;
  const r = await db.query('SELECT id FROM iglesias WHERE id = $1 AND es_filial IS NOT TRUE', [id]);
  return r.rows.length ? id : NaN;
}

// Iglesia del usuario logueado: nombre, grupos y, para el super administrador,
// la lista de todas para poder cambiar - GET /api/iglesias/actual
router.get('/actual', verifyToken, async (req, res) => {
  try {
    const actual = await db.query(`${SELECT_IGLESIA} WHERE ig.id = $1`, [req.user.iglesia_id]);
    if (actual.rows.length === 0) {
      return res.status(404).json({ error: 'Iglesia no encontrada' });
    }

    const respuesta = {
      ...configDeIglesia(actual.rows[0]),
      rol: req.user.rol,
      esSuperadmin: req.user.rol === 'superadmin',
      // Permiso de solo lectura sobre la asistencia de las demás iglesias
      verTodas: await puedeVerTodas(req.user.id, req.user.rol)
    };

    if (respuesta.esSuperadmin) {
      const todas = await db.query('SELECT id, nombre, activa, COALESCE(es_filial, false) AS es_filial, madre_id FROM iglesias ORDER BY nombre');
      respuesta.iglesias = todas.rows;
    }

    // Encargado de la iglesia madre: las filiales a las que puede pasar
    if (!respuesta.esSuperadmin) {
      const propio = await db.query('SELECT iglesia_id, rol, COALESCE(ver_filiales, false) AS ver_filiales FROM usuarios WHERE id = $1 AND activo = true', [req.user.id]);
      const p = propio.rows[0];
      if (p) {
        // El admin de una iglesia central ve las filiales que dependen de ella; con el permiso "filiales", todas
        const f = await db.query(
          `SELECT id, nombre FROM iglesias WHERE es_filial = true AND activa <> false AND ($1::boolean OR ($2::text = 'admin' AND madre_id = $3::int)) ORDER BY nombre`,
          [p.ver_filiales, p.rol, p.iglesia_id]);
        if (f.rows.length) {
          respuesta.filiales = f.rows;
          respuesta.enFilial = p.iglesia_id !== req.user.iglesia_id;
        } else if (p.iglesia_id !== req.user.iglesia_id) {
          // Está dentro de una filial: siempre puede volver a la suya
          respuesta.filiales = [];
          respuesta.enFilial = true;
        }
      }
    }

    res.json(respuesta);
  } catch (error) {
    console.error('Error obteniendo iglesia actual:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Todas las iglesias con cuántos usuarios e integrantes tienen - GET /api/iglesias
router.get('/', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const result = await db.query(`
      SELECT i.*,
        ${ministeriosSQL('i')},
        (SELECT COUNT(*) FROM usuarios u WHERE u.iglesia_id = i.id) AS usuarios,
        (SELECT COUNT(*) FROM miembros m WHERE m.iglesia_id = i.id AND m.activo = true) AS integrantes
      FROM iglesias i
      ORDER BY i.nombre
    `);
    res.json(result.rows.map(r => ({
      ...configDeIglesia(r),
      usuarios: Number(r.usuarios),
      integrantes: Number(r.integrantes),
      enlaceInscripcion: r.token_inscripcion || null,
      fecha_creacion: r.fecha_creacion
    })));
  } catch (error) {
    console.error('Error listando iglesias:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Crear iglesia con su primer administrador - POST /api/iglesias
// Body: { nombre, departamento, anciano, grupos: ['orquesta','coro'], admin_usuario, admin_password }
router.post('/', verifyToken, verificarSuperadmin, async (req, res) => {
  const nombre = String(req.body.nombre || '').trim();
  const departamento = String(req.body.departamento || '').trim() || null;
  const anciano = String(req.body.anciano || '').trim() || null;
  const grupos = normalizarGrupos(req.body.grupos);
  // Sin el dato (una pantalla vieja) se usan los días de siempre
  const diasCulto = req.body.dias_culto === undefined
    ? DIAS_CULTO_POR_DEFECTO
    : normalizarDiasCulto(req.body.dias_culto);
  const diasEnsayo = normalizarDiasCulto(req.body.dias_ensayo);
  const maxUsuarios = leerMaxUsuarios(req.body.max_usuarios);
  const madreId = await leerMadre(req.body.madre_id, 0);
  if (Number.isNaN(madreId)) return res.status(400).json({ error: 'La iglesia central elegida no es válida' });
  const adminUsuario = String(req.body.admin_usuario || '').trim();
  const adminPassword = String(req.body.admin_password || '');

  // Filiales que se crean junto con esta iglesia: { nombre, admin_usuario, admin_password }
  const filiales = Array.isArray(req.body.filiales) ? req.body.filiales.map(f => ({
    nombre: String((f && f.nombre) || '').trim(),
    usuario: String((f && f.admin_usuario) || '').trim(),
    password: String((f && f.admin_password) || '')
  })) : [];
  if (filiales.length > 0 && madreId) return res.status(400).json({ error: 'Una filial no puede tener filiales' });
  if (filiales.length > 20) return res.status(400).json({ error: 'Máximo 20 filiales por vez' });
  for (const f of filiales) {
    if (!f.nombre) return res.status(400).json({ error: 'Poné el nombre de cada filial' });
    if (!f.usuario) return res.status(400).json({ error: `Indicá el usuario del referente de ${f.nombre}` });
    if (f.password.length < LARGO_MINIMO_PASSWORD) {
      return res.status(400).json({ error: `La contraseña de ${f.nombre} debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres` });
    }
  }
  const usuariosNuevos = [adminUsuario, ...filiales.map(f => f.usuario)].map(u => u.toLowerCase());
  if (new Set(usuariosNuevos).size !== usuariosNuevos.length) return res.status(400).json({ error: 'Hay usuarios repetidos en el formulario' });
  const nombresNuevos = [nombre, ...filiales.map(f => f.nombre)].map(n => n.toLowerCase());
  if (new Set(nombresNuevos).size !== nombresNuevos.length) return res.status(400).json({ error: 'Hay iglesias con el mismo nombre en el formulario' });

  if (!nombre) return res.status(400).json({ error: 'El nombre de la iglesia es requerido' });
  if (grupos.length === 0) return res.status(400).json({ error: 'Elegí al menos un grupo (orquesta o coro)' });
  if (diasCulto.length === 0) return res.status(400).json({ error: 'Elegí al menos un día de culto' });
  if (Number.isNaN(maxUsuarios)) return res.status(400).json({ error: 'El máximo de usuarios debe ser un número entero de 1 a 200' });
  if (!adminUsuario) return res.status(400).json({ error: 'Indicá el usuario administrador de la iglesia' });
  if (adminPassword.length < LARGO_MINIMO_PASSWORD) {
    return res.status(400).json({ error: `La contraseña debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres` });
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const existente = await client.query('SELECT usuario FROM usuarios WHERE LOWER(usuario) = ANY($1::text[])', [usuariosNuevos]);
    if (existente.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `El usuario ${existente.rows[0].usuario} ya existe` });
    }

    const iglesia = await client.query(
      // Sin el dato, la iglesia nueva arranca con el máximo de siempre (3)
      `INSERT INTO iglesias (nombre, departamento, anciano, grupos, dias_culto, bautismos, dias_ensayo, max_usuarios, es_filial, madre_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [nombre, departamento, anciano, grupos.join(','), diasCulto.join(','), req.body.bautismos === true, diasEnsayo.join(','), maxUsuarios === undefined ? 3 : maxUsuarios, !!madreId, madreId || null]
    );
    const hash = await bcrypt.hash(adminPassword, 10);
    await client.query(
      'INSERT INTO usuarios (usuario, password, rol, nombre_completo, iglesia_id) VALUES ($1, $2, $3, $4, $5)',
      [adminUsuario, hash, 'admin', adminUsuario, iglesia.rows[0].id]
    );

    // Las filiales nacen con los grupos, días y bautismos de la central; después se ajustan una por una
    for (const f of filiales) {
      const fi = await client.query(
        `INSERT INTO iglesias (nombre, departamento, anciano, grupos, dias_culto, bautismos, dias_ensayo, max_usuarios, es_filial, madre_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, $9) RETURNING id`,
        [f.nombre, departamento, anciano, grupos.join(','), diasCulto.join(','), req.body.bautismos === true, diasEnsayo.join(','), maxUsuarios === undefined ? 3 : maxUsuarios, iglesia.rows[0].id]
      );
      await client.query(
        'INSERT INTO usuarios (usuario, password, rol, nombre_completo, iglesia_id) VALUES ($1, $2, $3, $4, $5)',
        [f.usuario, await bcrypt.hash(f.password, 10), 'admin', f.usuario, fi.rows[0].id]
      );
      await mov.registrar({ quien: req.user, iglesiaId: fi.rows[0].id, categoria: 'iglesias', accion: 'Creó una filial', detalle: `${f.nombre} · de ${nombre} · referente: ${f.usuario}` });
    }

    await client.query('COMMIT');
    console.log(`⛪ Iglesia creada: ${nombre} (${grupos.join(', ')}) · admin: ${adminUsuario}`);
    await mov.registrar({ quien: req.user, iglesiaId: iglesia.rows[0].id, categoria: 'iglesias', accion: 'Creó una iglesia', detalle: `${nombre} · administrador: ${adminUsuario}` });
    res.status(201).json({ success: true, iglesia: configDeIglesia(iglesia.rows[0]) });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error creando iglesia:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  } finally {
    client.release();
  }
});

// Suma filiales a una iglesia central que ya existe; nacen con sus grupos y días
// POST /api/iglesias/:id/filiales  Body: { filiales: [{ nombre, admin_usuario, admin_password }] }
router.post('/:id/filiales', verifyToken, verificarSuperadmin, async (req, res) => {
  const lista = Array.isArray(req.body.filiales) ? req.body.filiales.map(f => ({
    nombre: String((f && f.nombre) || '').trim(),
    usuario: String((f && f.admin_usuario) || '').trim(),
    password: String((f && f.admin_password) || '')
  })) : [];
  if (lista.length === 0) return res.status(400).json({ error: 'Agregá al menos una filial' });
  if (lista.length > 20) return res.status(400).json({ error: 'Máximo 20 filiales por vez' });
  for (const f of lista) {
    if (!f.nombre) return res.status(400).json({ error: 'Poné el nombre de cada filial' });
    if (!f.usuario) return res.status(400).json({ error: `Indicá el usuario del referente de ${f.nombre}` });
    if (f.password.length < LARGO_MINIMO_PASSWORD) {
      return res.status(400).json({ error: `La contraseña de ${f.nombre} debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres` });
    }
  }
  const usuarios = lista.map(f => f.usuario.toLowerCase());
  if (new Set(usuarios).size !== usuarios.length) return res.status(400).json({ error: 'Hay usuarios repetidos en el formulario' });
  const nombres = lista.map(f => f.nombre.toLowerCase());
  if (new Set(nombres).size !== nombres.length) return res.status(400).json({ error: 'Hay filiales con el mismo nombre en el formulario' });

  const client = await db.pool.connect();
  try {
    const central = await client.query('SELECT * FROM iglesias WHERE id = $1', [req.params.id]);
    if (central.rows.length === 0) return res.status(404).json({ error: 'Iglesia no encontrada' });
    const c = central.rows[0];
    if (c.es_filial === true) return res.status(400).json({ error: 'Una filial no puede tener filiales' });

    const existente = await client.query('SELECT usuario FROM usuarios WHERE LOWER(usuario) = ANY($1::text[])', [usuarios]);
    if (existente.rows.length > 0) return res.status(400).json({ error: `El usuario ${existente.rows[0].usuario} ya existe` });
    const mismoNombre = await client.query('SELECT nombre FROM iglesias WHERE LOWER(nombre) = ANY($1::text[])', [nombres]);
    if (mismoNombre.rows.length > 0) return res.status(400).json({ error: `Ya existe una iglesia llamada ${mismoNombre.rows[0].nombre}` });

    await client.query('BEGIN');
    const creadas = [];
    for (const f of lista) {
      const fi = await client.query(
        `INSERT INTO iglesias (nombre, departamento, anciano, grupos, dias_culto, bautismos, dias_ensayo, max_usuarios, es_filial, madre_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, $9) RETURNING *`,
        [f.nombre, c.departamento, c.anciano, c.grupos, c.dias_culto, c.bautismos === true, c.dias_ensayo, c.max_usuarios === undefined ? 3 : c.max_usuarios, c.id]
      );
      await client.query(
        'INSERT INTO usuarios (usuario, password, rol, nombre_completo, iglesia_id) VALUES ($1, $2, $3, $4, $5)',
        [f.usuario, await bcrypt.hash(f.password, 10), 'admin', f.usuario, fi.rows[0].id]
      );
      creadas.push(fi.rows[0]);
    }
    await client.query('COMMIT');
    for (const fi of creadas) {
      const f = lista.find(x => x.nombre === fi.nombre);
      await mov.registrar({ quien: req.user, iglesiaId: fi.id, categoria: 'iglesias', accion: 'Creó una filial', detalle: `${fi.nombre} · de ${c.nombre} · referente: ${f ? f.usuario : ''}` });
    }
    res.status(201).json({ success: true, filiales: creadas.map(configDeIglesia) });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Error creando filiales:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  } finally {
    client.release();
  }
});

// Editar datos de una iglesia - PUT /api/iglesias/:id
router.put('/:id', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const nombre = String(req.body.nombre || '').trim();
    const grupos = normalizarGrupos(req.body.grupos);
    // Si no viene el dato (pantallas viejas), la iglesia conserva sus días
    const dias = req.body.dias_culto === undefined ? null : normalizarDiasCulto(req.body.dias_culto);
    const diasEnsayo = req.body.dias_ensayo === undefined ? null : normalizarDiasCulto(req.body.dias_ensayo);
    if (!nombre) return res.status(400).json({ error: 'El nombre de la iglesia es requerido' });
    if (grupos.length === 0) return res.status(400).json({ error: 'Elegí al menos un grupo (orquesta o coro)' });
    if (dias && dias.length === 0) return res.status(400).json({ error: 'Elegí al menos un día de culto' });
    const maxUsuarios = leerMaxUsuarios(req.body.max_usuarios);
    if (Number.isNaN(maxUsuarios)) return res.status(400).json({ error: 'El máximo de usuarios debe ser un número entero de 1 a 200' });

    const madreId = await leerMadre(req.body.madre_id, req.params.id);
    if (Number.isNaN(madreId)) return res.status(400).json({ error: 'La iglesia central elegida no es válida' });

    const result = await db.query(
      `UPDATE iglesias
       SET nombre = $1, departamento = $2, anciano = $3, grupos = $4, activa = $5,
           dias_culto = COALESCE($6, dias_culto),
           bautismos = COALESCE($7, bautismos),
           dias_ensayo = COALESCE($9, dias_ensayo),
           max_usuarios = CASE WHEN $10::boolean THEN $11::int ELSE max_usuarios END,
           es_filial = CASE WHEN $12::boolean THEN $13::int IS NOT NULL ELSE es_filial END,
           madre_id = CASE WHEN $12::boolean THEN $13::int ELSE madre_id END
       WHERE id = $8 RETURNING *`,
      [
        nombre,
        String(req.body.departamento || '').trim() || null,
        String(req.body.anciano || '').trim() || null,
        grupos.join(','),
        req.body.activa !== false,
        dias ? dias.join(',') : null,
        req.body.bautismos === undefined ? null : req.body.bautismos === true,
        req.params.id,
        diasEnsayo ? diasEnsayo.join(',') : null,
        maxUsuarios !== undefined,
        maxUsuarios === undefined ? null : maxUsuarios,
        madreId !== undefined,
        madreId === undefined ? null : madreId
      ]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Iglesia no encontrada' });
    }
    await mov.registrar({ quien: req.user, iglesiaId: result.rows[0].id, categoria: 'iglesias', accion: 'Modificó una iglesia', detalle: result.rows[0].nombre });
    res.json({ success: true, iglesia: configDeIglesia(result.rows[0]) });
  } catch (error) {
    console.error('Error actualizando iglesia:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Genera (o renueva, dejando sin efecto el anterior) el enlace con el que los
// integrantes piden su inscripción - POST /api/iglesias/:id/enlace-inscripcion
router.post('/:id/enlace-inscripcion', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const r = await db.query(
      'UPDATE iglesias SET token_inscripcion = $1 WHERE id = $2 RETURNING token_inscripcion',
      [nuevoCodigo(), req.params.id]
    );
    if (r.rows.length === 0) return res.status(404).json({ error: 'Iglesia no encontrada' });
    await mov.registrar({ quien: req.user, iglesiaId: Number(req.params.id), categoria: 'iglesias', accion: 'Generó el enlace de inscripción' });
    res.json({ success: true, token: r.rows[0].token_inscripcion });
  } catch (error) {
    console.error('Error generando enlace de inscripción:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Desactiva el enlace - DELETE /api/iglesias/:id/enlace-inscripcion
router.delete('/:id/enlace-inscripcion', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const r = await db.query('UPDATE iglesias SET token_inscripcion = NULL WHERE id = $1 RETURNING id', [req.params.id]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'Iglesia no encontrada' });
    await mov.registrar({ quien: req.user, iglesiaId: Number(req.params.id), categoria: 'iglesias', accion: 'Desactivó el enlace de inscripción' });
    res.json({ success: true });
  } catch (error) {
    console.error('Error desactivando enlace de inscripción:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Qué se perdería al eliminar una iglesia - GET /api/iglesias/:id/borrado
router.get('/:id/borrado', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const datos = await contarDatosDe(req.params.id);
    if (!datos) return res.status(404).json({ error: 'Iglesia no encontrada' });
    res.json({ ...datos, ...motivoParaNoBorrar(datos, req.user.iglesia_id) });
  } catch (error) {
    console.error('Error contando datos de la iglesia:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Eliminar una iglesia con todo lo suyo - DELETE /api/iglesias/:id
// Body: { nombre } — el nombre escrito a mano, como confirmación
router.delete('/:id', verifyToken, verificarSuperadmin, async (req, res) => {
  const client = await db.pool.connect();
  try {
    const datos = await contarDatosDe(req.params.id);
    if (!datos) return res.status(404).json({ error: 'Iglesia no encontrada' });

    const impedimento = motivoParaNoBorrar(datos, req.user.iglesia_id);
    if (impedimento.motivo) return res.status(409).json({ error: impedimento.motivo });

    // La confirmación se vuelve a comprobar acá: el botón del panel no alcanza
    const escrito = String(req.body.nombre || '').trim().toLowerCase();
    if (escrito !== datos.nombre.trim().toLowerCase()) {
      return res.status(400).json({ error: 'El nombre escrito no coincide con el de la iglesia' });
    }

    const id = Number(req.params.id);
    await client.query('BEGIN');
    await client.query(
      `DELETE FROM registro_asistencia
       WHERE miembro_id IN (SELECT id FROM miembros WHERE iglesia_id = $1)`, [id]);
    await client.query('DELETE FROM inscripciones WHERE iglesia_id = $1', [id]);
    await client.query('DELETE FROM ministerios WHERE iglesia_id = $1', [id]);
    await client.query('DELETE FROM eventos WHERE iglesia_id = $1', [id]);
    await client.query('DELETE FROM miembros WHERE iglesia_id = $1', [id]);
    await client.query('DELETE FROM usuarios WHERE iglesia_id = $1', [id]);
    // La solicitud que le dio origen queda como registro, sin apuntar a nada
    await client.query('UPDATE solicitudes SET iglesia_id = NULL WHERE iglesia_id = $1', [id]);
    await client.query('DELETE FROM iglesias WHERE id = $1', [id]);
    await client.query('COMMIT');

    console.log(`🗑️ Iglesia eliminada: ${datos.nombre} (${datos.integrantes} integrantes, ${datos.usuarios} usuarios, ${datos.registros} registros)`);
    await mov.registrar({ quien: req.user, iglesiaNombre: datos.nombre, categoria: 'iglesias', accion: 'Eliminó una iglesia', detalle: `${datos.nombre} · ${datos.integrantes} integrantes, ${datos.usuarios} usuarios, ${datos.registros} registros de asistencia` });
    res.json({ success: true, ...datos });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error eliminando iglesia:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  } finally {
    client.release();
  }
});

// Cuánto hay cargado en una iglesia; null si no existe
async function contarDatosDe(id) {
  const r = await db.query(`
    SELECT i.nombre,
      (SELECT COUNT(*) FROM miembros m WHERE m.iglesia_id = i.id) AS integrantes,
      (SELECT COUNT(*) FROM usuarios u WHERE u.iglesia_id = i.id) AS usuarios,
      (SELECT COUNT(*) FROM usuarios u WHERE u.iglesia_id = i.id AND u.rol = 'superadmin') AS superadmins,
      (SELECT COUNT(*) FROM eventos e WHERE e.iglesia_id = i.id) AS eventos,
      (SELECT COUNT(*) FROM registro_asistencia ra
        WHERE ra.miembro_id IN (SELECT id FROM miembros WHERE iglesia_id = i.id)) AS registros
    FROM iglesias i WHERE i.id = $1
  `, [id]);
  if (r.rows.length === 0) return null;
  const f = r.rows[0];
  return {
    id: Number(id),
    nombre: f.nombre,
    integrantes: Number(f.integrantes),
    usuarios: Number(f.usuarios),
    superadmins: Number(f.superadmins),
    eventos: Number(f.eventos),
    registros: Number(f.registros)
  };
}

// Dos iglesias no se pueden borrar: sobre la que se está trabajando y la que
// tiene al super administrador, que si no se borraría a sí mismo
function motivoParaNoBorrar(datos, iglesiaDelUsuario) {
  if (datos.id === Number(iglesiaDelUsuario)) {
    return { motivo: 'No podés eliminar la iglesia sobre la que estás trabajando. Cambiá a otra y volvé a intentarlo.' };
  }
  if (datos.superadmins > 0) {
    return { motivo: 'Esta iglesia tiene al super administrador. Movelo a otra iglesia antes de eliminarla.' };
  }
  return { motivo: null };
}

module.exports = router;
