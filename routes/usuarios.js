const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../database');
const mov = require('../movimientos');
const { verifyToken, verificarAdmin, verificarSuperadmin } = require('../middleware/auth');
const crypto = require('crypto');
const router = express.Router();

const LARGO_MINIMO_PASSWORD = 6;
const ROLES_ASIGNABLES = ['admin', 'operario'];

// Un admin solo maneja usuarios de su iglesia y nunca al super administrador.
// Devuelve el usuario objetivo o responde el error correspondiente.
async function usuarioAlcanzable(req, res, id) {
  const r = await db.query('SELECT id, usuario, rol, activo, iglesia_id FROM usuarios WHERE id = $1', [id]);
  if (r.rows.length === 0) {
    res.status(404).json({ error: 'Usuario no encontrado' });
    return null;
  }
  const objetivo = r.rows[0];
  const esYo = objetivo.id === req.user.id;
  if (objetivo.iglesia_id !== req.user.iglesia_id && !esYo) {
    res.status(404).json({ error: 'Usuario no encontrado' });
    return null;
  }
  if (objetivo.rol === 'superadmin' && !esYo) {
    res.status(403).json({ error: 'No se puede modificar al super administrador' });
    return null;
  }
  return objetivo;
}

// GET /api/usuarios - Usuarios de la iglesia actual (solo admin)
router.get('/', verifyToken, verificarAdmin, async (req, res) => {
  try {
    // El super administrador aparece en la lista solo para sí mismo
    const result = await db.query(
      `SELECT id, usuario, rol, activo, fecha_creacion, COALESCE(ver_todas_iglesias, false) AS ver_todas_iglesias, COALESCE(ver_filiales, false) AS ver_filiales, COALESCE(aprobado, true) AS aprobado
       FROM usuarios
       WHERE iglesia_id = $1 AND (rol <> 'superadmin' OR id = $2)
       ORDER BY fecha_creacion DESC`,
      [req.user.iglesia_id, req.user.id]
    );
    res.json(result.rows);
  } catch (error) {
    console.error('❌ Error en GET /usuarios:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Cuántos usuarios activos tiene la iglesia y cuántos puede tener (null = sin límite).
// El super administrador no ocupa lugar.
async function cupoDeUsuarios(iglesiaId) {
  const [limite, usados] = await Promise.all([
    db.query('SELECT max_usuarios FROM iglesias WHERE id = $1', [iglesiaId]),
    db.query("SELECT COUNT(*) AS n FROM usuarios WHERE iglesia_id = $1 AND activo = true AND rol <> 'superadmin'", [iglesiaId])
  ]);
  const max = limite.rows[0] ? limite.rows[0].max_usuarios : null;
  return { max: max === null || max === undefined ? null : Number(max), usados: Number(usados.rows[0].n) };
}

const mensajeCupo = max => `Esta iglesia ya alcanzó el máximo de ${max} usuarios. Desactivá uno para crear otro.`;

// Filiales de la iglesia del usuario logueado (admin de una central), con sus usuarios
async function filialesDeMiIglesia(req) {
  const f = await db.query('SELECT id, nombre, max_usuarios FROM iglesias WHERE madre_id = $1 AND es_filial = true AND activa <> false ORDER BY nombre', [req.user.iglesia_id]);
  return f.rows;
}

// GET /api/usuarios/filiales - Filiales de mi iglesia y sus monitores (admin de la central)
router.get('/filiales', verifyToken, verificarAdmin, async (req, res) => {
  try {
    const filiales = await filialesDeMiIglesia(req);
    const salida = [];
    for (const f of filiales) {
      const u = await db.query(
        `SELECT id, usuario, rol, activo, COALESCE(aprobado, true) AS aprobado FROM usuarios WHERE iglesia_id = $1 AND rol <> 'superadmin' ORDER BY fecha_creacion`, [f.id]);
      const cupo = await cupoDeUsuarios(f.id);
      salida.push({ id: f.id, nombre: f.nombre, max: cupo.max, usados: cupo.usados, usuarios: u.rows });
    }
    res.json(salida);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/usuarios/filiales/:id/monitores - El encargado de la central crea un monitor en su filial;
// queda pendiente hasta que lo apruebe el super administrador
router.post('/filiales/:id/monitores', verifyToken, verificarAdmin, async (req, res) => {
  try {
    const filial = (await filialesDeMiIglesia(req)).find(f => f.id === Number(req.params.id));
    if (!filial) return res.status(404).json({ error: 'Filial no encontrada' });

    const usuario = String(req.body.usuario || '').trim();
    const password = String(req.body.password || '');
    if (!usuario || !password) return res.status(400).json({ error: 'Usuario y contraseña requeridos' });
    if (password.length < LARGO_MINIMO_PASSWORD) {
      return res.status(400).json({ error: `La contraseña debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres` });
    }
    const cupo = await cupoDeUsuarios(filial.id);
    if (cupo.max !== null && cupo.usados >= cupo.max) return res.status(403).json({ error: mensajeCupo(cupo.max) });
    const existente = await db.query('SELECT id FROM usuarios WHERE LOWER(usuario) = LOWER($1)', [usuario]);
    if (existente.rows.length > 0) return res.status(400).json({ error: 'Usuario ya existe' });

    const hash = await bcrypt.hash(password, 10);
    const r = await db.query(
      `INSERT INTO usuarios (usuario, password, rol, activo, iglesia_id, aprobado, creado_por)
       VALUES ($1, $2, 'operario', true, $3, false, $4)
       RETURNING id, usuario, rol, activo, aprobado`,
      [usuario, hash, filial.id, req.user.usuario]
    );
    await mov.registrar({ quien: req.user, iglesiaId: filial.id, categoria: 'usuarios', accion: 'Creó un usuario (pendiente de aprobación)', detalle: `${usuario} · Monitor · ${filial.nombre}` });
    res.status(201).json(r.rows[0]);
  } catch (error) {
    console.error('❌ Error creando monitor de filial:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// DELETE /api/usuarios/filiales/:id/monitores/:uid - Quita un monitor de una filial de mi iglesia
router.delete('/filiales/:id/monitores/:uid', verifyToken, verificarAdmin, async (req, res) => {
  try {
    const filial = (await filialesDeMiIglesia(req)).find(f => f.id === Number(req.params.id));
    if (!filial) return res.status(404).json({ error: 'Filial no encontrada' });
    const r = await db.query("DELETE FROM usuarios WHERE id = $1 AND iglesia_id = $2 AND rol = 'operario' RETURNING usuario", [req.params.uid, filial.id]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'Monitor no encontrado' });
    await mov.registrar({ quien: req.user, iglesiaId: filial.id, categoria: 'usuarios', accion: 'Eliminó un usuario', detalle: `${r.rows[0].usuario} · ${filial.nombre}` });
    res.json({ mensaje: 'Monitor eliminado' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// En una filial solo se crean monitores (salvo el super administrador)
async function soloMonitoresEnFilial(req, res, rol) {
  if (rol !== 'admin' || req.user.rol === 'superadmin') return true;
  const r = await db.query('SELECT es_filial FROM iglesias WHERE id = $1', [req.user.iglesia_id]);
  if (r.rows[0] && r.rows[0].es_filial === true) {
    res.status(403).json({ error: 'En una filial solo se pueden crear monitores' });
    return false;
  }
  return true;
}

// GET /api/usuarios/pendientes - Usuarios esperando aprobación, de todas las iglesias (solo super administrador)
router.get('/pendientes', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT u.id, u.usuario, u.rol, u.fecha_creacion, u.creado_por, i.nombre AS iglesia
       FROM usuarios u
       LEFT JOIN iglesias i ON i.id = u.iglesia_id
       WHERE u.aprobado = false
       ORDER BY u.fecha_creacion ASC`
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/usuarios/:id/aprobar - Habilita a un usuario pendiente (solo super administrador)
router.post('/:id/aprobar', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const r = await db.query(
      'UPDATE usuarios SET aprobado = true WHERE id = $1 AND aprobado = false RETURNING id, usuario, iglesia_id', [req.params.id]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'No hay un usuario pendiente con ese número' });
    await mov.registrar({ quien: req.user, iglesiaId: r.rows[0].iglesia_id, categoria: 'usuarios', accion: 'Aprobó un usuario', detalle: r.rows[0].usuario });
    res.json({ mensaje: 'Usuario aprobado', usuario: r.rows[0].usuario });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/usuarios/:id/rechazar - Descarta a un usuario pendiente (solo super administrador)
router.post('/:id/rechazar', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const r = await db.query(
      'DELETE FROM usuarios WHERE id = $1 AND aprobado = false RETURNING id, usuario, iglesia_id', [req.params.id]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'No hay un usuario pendiente con ese número' });
    await mov.registrar({ quien: req.user, iglesiaId: r.rows[0].iglesia_id, categoria: 'usuarios', accion: 'Rechazó un usuario', detalle: r.rows[0].usuario });
    res.json({ mensaje: 'Usuario rechazado', usuario: r.rows[0].usuario });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/usuarios/cupo - Usuarios activos y máximo de la iglesia actual
router.get('/cupo', verifyToken, verificarAdmin, async (req, res) => {
  try {
    res.json(await cupoDeUsuarios(req.user.iglesia_id));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/usuarios/perfil/actual - Perfil del usuario logueado
router.get('/perfil/actual', verifyToken, async (req, res) => {
  try {
    const result = await db.query(
      `SELECT id, usuario, rol, activo, fecha_creacion, iglesia_id,
              COALESCE(ver_todas_iglesias, false) AS ver_todas_iglesias
       FROM usuarios WHERE id = $1`,
      [req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    // Dentro de una filial el rol y la iglesia son los del token (monitor), no los propios
    res.json({ ...result.rows[0], rol: req.user.rol, iglesia_id: req.user.iglesia_id });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/usuarios/crear - Crear usuario en la iglesia actual (solo admin)
router.post('/crear', verifyToken, verificarAdmin, async (req, res) => {
  try {
    const usuario = String(req.body.usuario || '').trim();
    const { password, rol } = req.body;

    if (!usuario || !password) {
      return res.status(400).json({ error: 'Usuario y contraseña requeridos' });
    }

    if (password.length < LARGO_MINIMO_PASSWORD) {
      return res.status(400).json({ error: `La contraseña debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres` });
    }

    if (!ROLES_ASIGNABLES.includes(rol)) {
      return res.status(400).json({ error: 'Rol inválido' });
    }

    if (!(await soloMonitoresEnFilial(req, res, rol))) return;

    const cupo = await cupoDeUsuarios(req.user.iglesia_id);
    if (cupo.max !== null && cupo.usados >= cupo.max) {
      return res.status(403).json({ error: mensajeCupo(cupo.max) });
    }

    // Los usuarios son únicos en todo el sistema (con el usuario entra directo a su iglesia)
    const existente = await db.query('SELECT id FROM usuarios WHERE LOWER(usuario) = LOWER($1)', [usuario]);
    if (existente.rows.length > 0) {
      return res.status(400).json({ error: 'Usuario ya existe' });
    }

    // El permiso de ver otras iglesias solo lo puede dar el super administrador
    const verTodas = req.user.rol === 'superadmin' && req.body.ver_todas_iglesias === true;
    const verFiliales = req.user.rol === 'superadmin' && req.body.ver_filiales === true;

    // Lo que crea un admin de iglesia queda pendiente de aprobación (salvo iglesias exentas)
    let aprobado = true;
    if (req.user.rol !== 'superadmin') {
      const ig = await db.query('SELECT requiere_aprobacion FROM iglesias WHERE id = $1', [req.user.iglesia_id]);
      aprobado = !(ig.rows[0] && ig.rows[0].requiere_aprobacion !== false);
    }

    const hash = await bcrypt.hash(password, 10);
    const result = await db.query(
      `INSERT INTO usuarios (usuario, password, rol, activo, iglesia_id, ver_todas_iglesias, aprobado, creado_por, ver_filiales)
       VALUES ($1, $2, $3, true, $4, $5, $6, $7, $8)
       RETURNING id, usuario, rol, activo, fecha_creacion, ver_todas_iglesias, ver_filiales, aprobado`,
      [usuario, hash, rol, req.user.iglesia_id, verTodas, aprobado, req.user.usuario, verFiliales]
    );

    console.log('✅ Usuario creado:', usuario);
    await mov.registrar({ quien: req.user, iglesiaId: req.user.iglesia_id, categoria: 'usuarios', accion: aprobado ? 'Creó un usuario' : 'Creó un usuario (pendiente de aprobación)', detalle: `${usuario} · ${rol === 'admin' ? 'Admin' : 'Monitor'}` });
    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error('❌ Error en POST /crear:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// PUT /api/usuarios/:id - Actualizar usuario (solo admin)
router.put('/:id', verifyToken, verificarAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, rol, activo } = req.body;

    const objetivo = await usuarioAlcanzable(req, res, id);
    if (!objetivo) return;

    // Nadie se cambia el rol a sí mismo (ni se baja el super administrador)
    if (objetivo.id === req.user.id && rol !== undefined && rol !== objetivo.rol) {
      return res.status(403).json({ error: 'No puedes cambiar tu propio rol' });
    }

    const cambios = [];
    const values = [];

    if (usuario !== undefined) {
      const nombre = String(usuario).trim();
      if (!nombre) return res.status(400).json({ error: 'El nombre de usuario no puede quedar vacío' });
      const repetido = await db.query('SELECT id FROM usuarios WHERE LOWER(usuario) = LOWER($1) AND id <> $2', [nombre, id]);
      if (repetido.rows.length > 0) return res.status(400).json({ error: 'Ese nombre de usuario ya está en uso' });
      values.push(nombre);
      cambios.push(`usuario = $${values.length}`);
    }

    if (rol !== undefined && objetivo.id !== req.user.id) {
      if (!ROLES_ASIGNABLES.includes(rol)) {
        return res.status(400).json({ error: 'Rol inválido' });
      }
      if (!(await soloMonitoresEnFilial(req, res, rol))) return;
      values.push(rol);
      cambios.push(`rol = $${values.length}`);
    }

    if (activo !== undefined) {
      if (objetivo.id === req.user.id && activo === false) {
        return res.status(403).json({ error: 'No puedes desactivar tu propia cuenta' });
      }
      // Reactivar a alguien también ocupa un lugar
      if (activo === true && objetivo.activo === false && objetivo.rol !== 'superadmin') {
        const cupo = await cupoDeUsuarios(objetivo.iglesia_id);
        if (cupo.max !== null && cupo.usados >= cupo.max) {
          return res.status(403).json({ error: mensajeCupo(cupo.max) });
        }
      }
      values.push(activo);
      cambios.push(`activo = $${values.length}`);
    }

    // El permiso de ver otras iglesias solo lo puede dar o quitar el super administrador
    if (req.body.ver_todas_iglesias !== undefined && req.user.rol === 'superadmin') {
      values.push(req.body.ver_todas_iglesias === true);
      cambios.push(`ver_todas_iglesias = $${values.length}`);
    }

    if (req.body.ver_filiales !== undefined && req.user.rol === 'superadmin') {
      values.push(req.body.ver_filiales === true);
      cambios.push(`ver_filiales = $${values.length}`);
    }

    if (cambios.length === 0) {
      return res.json({ id: objetivo.id, usuario: objetivo.usuario, rol: objetivo.rol });
    }

    values.push(id);
    const result = await db.query(
      `UPDATE usuarios SET ${cambios.join(', ')} WHERE id = $${values.length}
       RETURNING id, usuario, rol, activo, ver_todas_iglesias, ver_filiales`,
      values
    );

    console.log('✅ Usuario actualizado');
    const partes = [];
    if (usuario !== undefined && usuario !== objetivo.usuario) partes.push(`nuevo nombre: ${result.rows[0].usuario}`);
    if (rol !== undefined && rol !== objetivo.rol && objetivo.id !== req.user.id) partes.push(`rol: ${rol === 'admin' ? 'Admin' : 'Monitor'}`);
    if (activo !== undefined) partes.push(activo ? 'activado' : 'desactivado');
    if (req.body.ver_todas_iglesias !== undefined && req.user.rol === 'superadmin') partes.push(req.body.ver_todas_iglesias === true ? 'supervisión general: sí' : 'supervisión general: no');
    if (req.body.ver_filiales !== undefined && req.user.rol === 'superadmin') partes.push(req.body.ver_filiales === true ? 'filiales: sí' : 'filiales: no');
    await mov.registrar({ quien: req.user, iglesiaId: req.user.iglesia_id, categoria: 'usuarios', accion: 'Modificó un usuario', detalle: `${objetivo.usuario}${partes.length ? ' · ' + partes.join(' · ') : ''}` });
    res.json(result.rows[0]);
  } catch (error) {
    console.error('❌ Error en PUT /:id:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// DELETE /api/usuarios/:id - Eliminar usuario (solo admin)
router.delete('/:id', verifyToken, verificarAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    if (req.user.id == id) {
      return res.status(403).json({ error: 'No puedes eliminar tu propia cuenta' });
    }

    const objetivo = await usuarioAlcanzable(req, res, id);
    if (!objetivo) return;

    const result = await db.query('DELETE FROM usuarios WHERE id = $1 RETURNING id, usuario', [id]);

    console.log('✅ Usuario eliminado');
    await mov.registrar({ quien: req.user, iglesiaId: req.user.iglesia_id, categoria: 'usuarios', accion: 'Eliminó un usuario', detalle: result.rows[0].usuario });
    res.json({ mensaje: 'Usuario eliminado', usuario: result.rows[0].usuario });
  } catch (error) {
    console.error('❌ Error en DELETE /:id:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// POST /api/usuarios/:id/resetear-password - Contraseña aleatoria nueva (solo admin)
router.post('/:id/resetear-password', verifyToken, verificarAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const objetivo = await usuarioAlcanzable(req, res, id);
    if (!objetivo) return;

    const nuevaPassword = crypto.randomBytes(6).toString('hex');
    const hash = await bcrypt.hash(nuevaPassword, 10);

    await db.query('UPDATE usuarios SET password = $1 WHERE id = $2', [hash, id]);

    console.log('✅ Contraseña reseteada');
    await mov.registrar({ quien: req.user, iglesiaId: req.user.iglesia_id, categoria: 'usuarios', accion: 'Reseteó una contraseña', detalle: objetivo.usuario });
    res.json({
      mensaje: 'Contraseña reseteada',
      usuario: objetivo.usuario,
      nueva_password: nuevaPassword,
      aviso: '⚠️ Comparte esta contraseña de forma segura con el usuario'
    });
  } catch (error) {
    console.error('❌ Error en POST /resetear-password:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// PUT /api/usuarios/:id/password - El admin define una contraseña nueva para un usuario
router.put('/:id/password', verifyToken, verificarAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { password } = req.body;

    if (!password || password.length < LARGO_MINIMO_PASSWORD) {
      return res.status(400).json({ error: `La contraseña debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres` });
    }

    const objetivo = await usuarioAlcanzable(req, res, id);
    if (!objetivo) return;

    const hash = await bcrypt.hash(password, 10);
    await db.query('UPDATE usuarios SET password = $1 WHERE id = $2', [hash, id]);

    console.log('🔑 Contraseña definida por admin para:', objetivo.usuario);
    await mov.registrar({ quien: req.user, iglesiaId: req.user.iglesia_id, categoria: 'usuarios', accion: 'Cambió una contraseña', detalle: objetivo.usuario });
    res.json({ success: true });
  } catch (error) {
    console.error('❌ Error en PUT /:id/password:', error.message);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
