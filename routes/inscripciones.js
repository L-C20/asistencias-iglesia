// ===== INSCRIPCIÓN DE INTEGRANTES POR ENLACE =====
// Cada iglesia tiene un enlace (lo genera el super administrador). Quien lo abre
// deja su nombre, grupo y sección sin necesidad de cuenta; queda pendiente hasta
// que el encargado de la iglesia lo aprueba y recién ahí entra al registro.

const express = require('express');
const QRCode = require('qrcode');
const db = require('../database');
const mov = require('../movimientos');
const { verifyToken, ROLES_ADMIN } = require('../middleware/auth');
const { nuevoCodigo, configDeIglesia, SELECT_IGLESIA, columnaSeccion, normalizarDni, normalizarTelefono, normalizarRindio, normalizarFechaNacimiento } = require('../config');
const router = express.Router();

// Tope de pendientes por iglesia, para que un enlace filtrado no llene la tabla
const MAXIMO_PENDIENTES = 300;

function limpiarNombre(valor) {
  return String(valor ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

async function iglesiaDelEnlace(token) {
  const r = await db.query(
    `${SELECT_IGLESIA} WHERE ig.token_inscripcion IS NOT NULL AND UPPER(ig.token_inscripcion) = UPPER($1)`,
    [token]
  );
  const fila = r.rows[0];
  return fila && fila.activa !== false ? fila : null;
}

// ---------- Parte pública ----------

// Qué pide el formulario - GET /api/inscripciones/formulario/:token
router.get('/formulario/:token', async (req, res) => {
  try {
    const fila = await iglesiaDelEnlace(req.params.token);
    if (!fila) return res.status(404).json({ error: 'Este enlace no es válido o fue dado de baja' });
    const config = configDeIglesia(fila);
    res.json({
      iglesia: config.nombre,
      grupos: config.grupos.map(g => ({ id: g.id, nombre: g.nombre, categoria: g.categoria, secciones: g.secciones }))
    });
  } catch (error) {
    console.error('Error abriendo formulario de inscripción:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// El integrante envía sus datos - POST /api/inscripciones/formulario/:token
router.post('/formulario/:token', async (req, res) => {
  try {
    const fila = await iglesiaDelEnlace(req.params.token);
    if (!fila) return res.status(404).json({ error: 'Este enlace no es válido o fue dado de baja' });

    const config = configDeIglesia(fila);
    const nombre = limpiarNombre(req.body.nombre);
    const grupo = config.grupos.find(g => g.id === req.body.grupo);
    const seccion = grupo && grupo.secciones.find(s => s === req.body.seccion);

    const dni = normalizarDni(req.body.dni);
    const telefono = normalizarTelefono(req.body.telefono);
    const rindio = normalizarRindio(req.body.rindio);
    const fechaNacimiento = normalizarFechaNacimiento(req.body.fecha_nacimiento);

    if (nombre.split(' ').length < 2) return res.status(400).json({ error: 'Indique su apellido y nombre' });
    if (!grupo) return res.status(400).json({ error: 'Seleccione el grupo en el que participa' });
    // Un ministerio sin subgrupos no pide nada más
    if (grupo.secciones.length && !seccion) return res.status(400).json({ error: `Seleccione su ${grupo.categoria.toLowerCase()}` });
    if (!dni) return res.status(400).json({ error: 'Indique su documento de identidad (entre 6 y 9 dígitos, sin puntos)' });
    if (!telefono) return res.status(400).json({ error: 'Indique un número de teléfono válido (al menos 8 dígitos)' });
    if (!fechaNacimiento) return res.status(400).json({ error: 'Indique una fecha de nacimiento válida' });
    // El examen de ingreso se pregunta solo a la orquesta
    const pideExamen = grupo.id === 'orquesta';
    if (pideExamen && !rindio) return res.status(400).json({ error: 'Indique si rindió examen y en qué año' });

    const repetido = await db.query(
      `SELECT 1 FROM miembros WHERE iglesia_id = $1 AND grupo = $2 AND activo = true AND LOWER(nombre) = LOWER($3)
       UNION ALL
       SELECT 1 FROM inscripciones WHERE iglesia_id = $1 AND grupo = $2 AND LOWER(nombre) = LOWER($3)
       UNION ALL
       SELECT 1 FROM miembros WHERE iglesia_id = $1 AND grupo = $2 AND activo = true AND dni = $4
       UNION ALL
       SELECT 1 FROM inscripciones WHERE iglesia_id = $1 AND grupo = $2 AND dni = $4`,
      [fila.id, grupo.id, nombre, dni]
    );
    if (repetido.rows.length > 0) {
      return res.status(409).json({ error: 'Ya figura una inscripción con ese nombre o documento en este grupo. No es necesario volver a enviarla.' });
    }

    const pendientes = await db.query('SELECT COUNT(*) AS n FROM inscripciones WHERE iglesia_id = $1', [fila.id]);
    if (Number(pendientes.rows[0].n) >= MAXIMO_PENDIENTES) {
      return res.status(429).json({ error: 'Hay demasiadas inscripciones pendientes. Comuníquese con el encargado de su iglesia.' });
    }

    await db.query(
      'INSERT INTO inscripciones (iglesia_id, nombre, grupo, seccion, dni, telefono, fecha_nacimiento, rindio) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [fila.id, nombre, grupo.id, seccion || null, dni, telefono, fechaNacimiento, pideExamen ? rindio : null]
    );
    console.log(`🙋 Inscripción: ${nombre} (${grupo.nombre}) en ${fila.nombre}`);
    await mov.registrar({ quien: 'Inscripción por enlace', iglesiaId: fila.id, categoria: 'inscripciones', accion: 'Recibió una inscripción', detalle: `${nombre} · ${grupo.nombre}${seccion ? ' · ' + seccion : ''}` });
    res.json({ success: true, iglesia: fila.nombre });
  } catch (error) {
    console.error('Error guardando inscripción:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// ---------- Panel del encargado ----------

// El encargado de una iglesia central, mientras está dentro de una de sus filiales
// (entra como monitor), también maneja las inscripciones de esa filial.
async function esEncargadoDeLaFilial(req) {
  const r = await db.query(
    `SELECT 1 FROM usuarios u JOIN iglesias f ON f.madre_id = u.iglesia_id
     WHERE u.id = $1 AND u.activo = true AND u.rol = 'admin' AND f.id = $2 AND f.es_filial = true`,
    [req.user.id, req.user.iglesia_id]
  );
  return r.rows.length > 0;
}

async function verificarAdmin(req, res, next) {
  try {
    if (ROLES_ADMIN.includes(req.user.rol) || await esEncargadoDeLaFilial(req)) return next();
    res.status(403).json({ error: 'Acceso denegado: Solo administradores' });
  } catch (error) {
    res.status(500).json({ error: 'Error en el servidor' });
  }
}

// Habilita el enlace de la filial en la que está el encargado de la central - POST /api/inscripciones/habilitar
router.post('/habilitar', verifyToken, async (req, res) => {
  try {
    if (!(await esEncargadoDeLaFilial(req))) return res.status(403).json({ error: 'Solo el encargado de la iglesia central puede habilitarlo' });
    const r = await db.query(
      'UPDATE iglesias SET token_inscripcion = COALESCE(token_inscripcion, $1) WHERE id = $2 RETURNING token_inscripcion',
      [nuevoCodigo(), req.user.iglesia_id]
    );
    await mov.registrar({ quien: req.user, iglesiaId: req.user.iglesia_id, categoria: 'iglesias', accion: 'Generó el enlace de inscripción' });
    res.json({ success: true, token: r.rows[0].token_inscripcion });
  } catch (error) {
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Pendientes de la iglesia y su enlace - GET /api/inscripciones
router.get('/', verifyToken, verificarAdmin, async (req, res) => {
  try {
    const [pendientes, iglesia, integrantes] = await Promise.all([
      db.query(
        `SELECT id, nombre, grupo, seccion, dni, telefono, rindio, TO_CHAR(fecha_nacimiento, 'YYYY-MM-DD') AS fecha_nacimiento, fecha_creacion FROM inscripciones
         WHERE iglesia_id = $1 ORDER BY fecha_creacion`,
        [req.user.iglesia_id]
      ),
      db.query('SELECT token_inscripcion FROM iglesias WHERE id = $1', [req.user.iglesia_id]),
      db.query('SELECT COUNT(*) AS n FROM miembros WHERE iglesia_id = $1 AND activo = true', [req.user.iglesia_id])
    ]);
    res.json({
      token: iglesia.rows[0]?.token_inscripcion || null,
      integrantes: Number(integrantes.rows[0].n),
      pendientes: pendientes.rows
    });
  } catch (error) {
    console.error('Error listando inscripciones:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// QR del enlace de la iglesia, dibujado acá - GET /api/inscripciones/qr?origen=https://...
router.get('/qr', verifyToken, verificarAdmin, async (req, res) => {
  try {
    const origen = String(req.query.origen || '');
    if (!/^https?:\/\/[A-Za-z0-9.:\[\]-]{1,200}$/.test(origen)) return res.status(400).json({ error: 'Dirección inválida' });
    const r = await db.query('SELECT token_inscripcion FROM iglesias WHERE id = $1', [req.user.iglesia_id]);
    const token = r.rows[0]?.token_inscripcion;
    if (!token) return res.status(404).json({ error: 'La inscripción por enlace no está habilitada' });
    const svg = await QRCode.toString(`${origen}/unirse/${token}`, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    res.type('image/svg+xml').send(svg);
  } catch (error) {
    console.error('Error generando QR de inscripción:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Saca la inscripción de pendientes y la suma al registro. Va dentro de una
// transacción; devuelve null si ya no estaba (otro la resolvió antes).
async function incorporar(client, id, iglesiaId) {
  const r = await client.query(
    'DELETE FROM inscripciones WHERE id = $1 AND iglesia_id = $2 RETURNING nombre, grupo, seccion, dni, telefono, rindio, fecha_nacimiento::text AS fecha_nacimiento',
    [id, iglesiaId]
  );
  if (r.rows.length === 0) return null;
  const { nombre, grupo, seccion, dni, telefono, rindio, fecha_nacimiento } = r.rows[0];
  const miembro = await client.query(
    `INSERT INTO miembros (nombre, grupo, ${columnaSeccion(grupo)}, iglesia_id, dni, telefono, fecha_nacimiento, rindio)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, nombre, grupo`,
    [nombre, grupo, seccion, iglesiaId, dni, telefono, fecha_nacimiento, rindio]
  );
  return { miembro: miembro.rows[0], seccion };
}

// Aprueba de una vez las que el encargado tenía a la vista: las que lleguen
// mientras tanto siguen pendientes - POST /api/inscripciones/aprobar-varias  Body: { ids }
router.post('/aprobar-varias', verifyToken, verificarAdmin, async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number))]
    .filter(n => Number.isInteger(n) && n > 0 && n <= 2147483647);
  if (ids.length === 0 || ids.length > MAXIMO_PENDIENTES) return res.status(400).json({ error: 'No hay inscripciones para aprobar' });

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const nombres = [];
    for (const id of ids) {
      const hecho = await incorporar(client, id, req.user.iglesia_id);
      if (hecho) nombres.push(hecho.miembro.nombre);
    }
    await client.query('COMMIT');
    if (nombres.length) {
      await mov.registrar({ quien: req.user, iglesiaId: req.user.iglesia_id, categoria: 'inscripciones', accion: 'Aprobó varias inscripciones', detalle: `${nombres.length}: ${nombres.join(', ')}`.slice(0, 500) });
    }
    res.json({ success: true, aprobadas: nombres.length });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error aprobando inscripciones:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  } finally {
    client.release();
  }
});

// Pasa la inscripción al registro - POST /api/inscripciones/:id/aprobar
router.post('/:id/aprobar', verifyToken, verificarAdmin, async (req, res) => {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const hecho = await incorporar(client, req.params.id, req.user.iglesia_id);
    if (!hecho) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'La inscripción ya no existe' });
    }
    const { miembro: { nombre, grupo }, seccion } = hecho;
    await client.query('COMMIT');
    await mov.registrar({ quien: req.user, iglesiaId: req.user.iglesia_id, categoria: 'inscripciones', accion: 'Aprobó una inscripción', detalle: `${nombre} · ${await mov.nombreGrupo(grupo)}${seccion ? ' · ' + seccion : ''}` });
    res.json({ success: true, miembro: hecho.miembro });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error aprobando inscripción:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  } finally {
    client.release();
  }
});

// Rechaza una inscripción - DELETE /api/inscripciones/:id
router.delete('/:id', verifyToken, verificarAdmin, async (req, res) => {
  try {
    const r = await db.query(
      'DELETE FROM inscripciones WHERE id = $1 AND iglesia_id = $2 RETURNING id, nombre',
      [req.params.id, req.user.iglesia_id]
    );
    if (r.rows.length === 0) return res.status(404).json({ error: 'La inscripción ya no existe' });
    await mov.registrar({ quien: req.user, iglesiaId: req.user.iglesia_id, categoria: 'inscripciones', accion: 'Rechazó una inscripción', detalle: r.rows[0].nombre });
    res.json({ success: true });
  } catch (error) {
    console.error('Error rechazando inscripción:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

module.exports = router;
