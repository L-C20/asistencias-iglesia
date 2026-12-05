// ===== SOLICITUDES DE ALTA DE IGLESIA =====
// El super administrador genera un enlace por encargado, o un enlace de reunión
// (con QR) que completan varios. El formulario es público (sin cuenta) e incluye
// el usuario y la contraseña que el encargado quiere usar. La iglesia se crea
// recién cuando el super administrador la aprueba.

const express = require('express');
const bcrypt = require('bcryptjs');
const QRCode = require('qrcode');
const db = require('../database');
const mov = require('../movimientos');
const { verifyToken, verificarSuperadmin } = require('../middleware/auth');
const { nuevoCodigo, normalizarGrupos, normalizarDiasCulto, GRUPOS_DISPONIBLES, NOMBRES_DIA, DIAS_CULTO_POR_DEFECTO } = require('../config');
const router = express.Router();

const ESTADOS = ['pendiente', 'respondida', 'aprobada', 'descartada'];
const LARGO_MINIMO_PASSWORD = 6;
const LARGO_MAXIMO_PASSWORD = 72; // lo que bcrypt llega a leer
const MAXIMO_POR_REUNION = 60;
const DIAS_MAXIMOS_ABIERTO = 90;

const USUARIO_EN_USO = 'Ese usuario ya está en uso. Elija otro.';

// Un nombre ya está tomado si lo tiene una cuenta o una solicitud sin resolver
async function usuarioTomado(consultor, usuario) {
  const r = await consultor.query(
    `SELECT 1 FROM usuarios WHERE LOWER(usuario) = LOWER($1)
     UNION ALL
     SELECT 1 FROM solicitudes WHERE estado = 'respondida' AND LOWER(admin_usuario) = LOWER($1)
     LIMIT 1`,
    [usuario]
  );
  return r.rows.length > 0;
}

// El enlace de reunión con ese código y si todavía recibe respuestas
async function buscarReunion(consultor, token, bloquear = false) {
  const r = await consultor.query(
    `SELECT *, (NOT cerrado AND vence > NOW()) AS abierta
     FROM reuniones_alta WHERE UPPER(token) = UPPER($1)${bloquear ? ' FOR UPDATE' : ''}`,
    [token]
  );
  const reunion = r.rows[0];
  if (!reunion) return null;
  const cuenta = await consultor.query('SELECT COUNT(*) AS n FROM solicitudes WHERE reunion_id = $1', [reunion.id]);
  return { ...reunion, recibidas: Number(cuenta.rows[0].n) };
}

// Por qué no se puede completar; null si se puede
function motivoCerrada(reunion) {
  if (!reunion.abierta) return 'Este enlace ya está cerrado. Solicite uno nuevo a quien se lo compartió.';
  if (reunion.recibidas >= reunion.maximo) return 'Este enlace llegó al máximo de solicitudes. Avise a quien se lo compartió.';
  return null;
}

// Valida lo que mandó el encargado; devuelve { error } o { datos }
function leerFormulario(body) {
  const datos = {
    solicitante: recorte(body.solicitante, 160),
    dni: recorte(body.dni, 30),
    telefono: recorte(body.telefono, 40),
    iglesiaNombre: recorte(body.iglesia_nombre, 120),
    departamento: recorte(body.departamento, 120),
    anciano: recorte(body.anciano, 120),
    comentarios: recorte(body.comentarios, 1000),
    grupos: normalizarGrupos(body.grupos),
    dias: normalizarDiasCulto(body.dias_culto),
    diasEnsayo: normalizarDiasCulto(body.dias_ensayo),
    usuario: String(body.usuario ?? '').replace(/\s+/g, ' ').trim(),
    password: String(body.password ?? '')
  };

  if (!datos.solicitante) return { error: 'Indique su apellido y nombre' };
  if (!datos.dni) return { error: 'Indique su documento de identidad' };
  if (!datos.telefono) return { error: 'Indique su teléfono de contacto' };
  if (!datos.iglesiaNombre) return { error: 'Indique el nombre de la iglesia' };
  if (!datos.departamento) return { error: 'Indique el departamento' };
  if (!datos.anciano) return { error: 'Indique el anciano que autoriza' };
  if (datos.grupos.length === 0) return { error: 'Indique si la iglesia tiene orquesta, coro o ambos' };
  if (datos.dias.length === 0) return { error: 'Señale los días en que la iglesia celebra culto' };
  if (datos.diasEnsayo.length === 0) return { error: 'Señale los días en que la iglesia ensaya' };
  if (datos.usuario.length < 3 || datos.usuario.length > 50) return { error: 'El usuario debe tener entre 3 y 50 caracteres' };
  if (datos.password.length < LARGO_MINIMO_PASSWORD) return { error: `La contraseña debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres` };
  if (datos.password.length > LARGO_MAXIMO_PASSWORD) return { error: `La contraseña no puede superar los ${LARGO_MAXIMO_PASSWORD} caracteres` };
  return { datos };
}

// Valores en el orden de las columnas que completa el formulario
function columnasDe(d, hash) {
  return [d.solicitante, d.dni, d.telefono, d.iglesiaNombre, d.departamento, d.anciano,
    d.grupos.join(','), d.dias.join(','), d.comentarios, d.usuario, hash, d.diasEnsayo.join(',')];
}

async function avisarRecibida(d) {
  console.log(`📝 Solicitud completada: ${d.iglesiaNombre} (${d.solicitante})`);
  await mov.registrar({ quien: 'Formulario de alta', categoria: 'altas', accion: 'Recibió una solicitud de alta', detalle: `${d.iglesiaNombre} · ${d.solicitante}` });
}

function recorte(valor, largo) {
  const texto = String(valor ?? '').trim();
  return texto ? texto.slice(0, largo) : null;
}

// Lo que se le muestra al super administrador
function comoSolicitud(fila) {
  return {
    id: fila.id,
    token: fila.token,
    etiqueta: fila.etiqueta || '',
    estado: fila.estado,
    solicitante: fila.solicitante || '',
    dni: fila.dni || '',
    telefono: fila.telefono || '',
    iglesia_nombre: fila.iglesia_nombre || '',
    departamento: fila.departamento || '',
    anciano: fila.anciano || '',
    grupos: normalizarGrupos(fila.grupos),
    dias_culto: normalizarDiasCulto(fila.dias_culto),
    dias_ensayo: normalizarDiasCulto(fila.dias_ensayo),
    comentarios: fila.comentarios || '',
    iglesia_id: fila.iglesia_id,
    fecha_creacion: fila.fecha_creacion,
    fecha_respuesta: fila.fecha_respuesta,
    fecha_resolucion: fila.fecha_resolucion,
    // Del acceso solo sale el usuario: la contraseña nunca se devuelve
    usuario: fila.admin_usuario || '',
    lista_para_aprobar: fila.estado === 'respondida' && !!fila.admin_password_hash,
    posible_repetida: fila.posible_repetida === true
  };
}

// ---------- Parte pública (sin token de sesión) ----------

// Qué pide el formulario y si el enlace sigue sirviendo - GET /api/solicitudes/formulario/:token
router.get('/formulario/:token', async (req, res) => {
  try {
    const r = await db.query('SELECT * FROM solicitudes WHERE UPPER(token) = UPPER($1)', [req.params.token]);
    let etiqueta;
    if (r.rows.length > 0) {
      if (r.rows[0].estado !== 'pendiente') {
        return res.status(409).json({ error: 'Esta solicitud ya fue enviada', completado: true });
      }
      etiqueta = r.rows[0].etiqueta;
    } else {
      const reunion = await buscarReunion(db, req.params.token);
      if (!reunion) {
        return res.status(404).json({ error: 'Este enlace no es válido o fue dado de baja' });
      }
      const motivo = motivoCerrada(reunion);
      if (motivo) return res.status(410).json({ error: motivo, cerrado: true });
      etiqueta = reunion.nombre;
    }
    res.json({
      etiqueta: etiqueta || '',
      grupos: Object.values(GRUPOS_DISPONIBLES).map(g => ({ id: g.id, nombre: g.nombre })),
      dias: NOMBRES_DIA.map((nombre, i) => ({ valor: i, nombre }))
    });
  } catch (error) {
    console.error('Error abriendo formulario:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// En qué quedó una solicitud enviada, para que el encargado lo vea en su
// teléfono. Solo con el código de su propia solicitud y sin datos personales.
// GET /api/solicitudes/estado/:token
router.get('/estado/:token', async (req, res) => {
  try {
    const r = await db.query(
      `SELECT s.estado, s.admin_usuario,
         EXISTS (SELECT 1 FROM usuarios u
                 WHERE u.iglesia_id = s.iglesia_id AND LOWER(u.usuario) = LOWER(s.admin_usuario)) AS acceso_elegido
       FROM solicitudes s WHERE UPPER(s.token) = UPPER($1) AND s.estado <> 'pendiente'`,
      [req.params.token]
    );
    const s = r.rows[0];
    if (!s) return res.status(404).json({ error: 'No hay una solicitud enviada con este código' });
    res.set('Cache-Control', 'no-store').json({
      estado: s.estado === 'respondida' ? 'en_revision' : s.estado,
      usuario: s.admin_usuario || '',
      // false si se dio de alta a mano con otro usuario
      accesoElegido: s.acceso_elegido
    });
  } catch (error) {
    console.error('Error consultando el estado:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// El encargado envía sus datos - POST /api/solicitudes/formulario/:token
router.post('/formulario/:token', async (req, res) => {
  try {
    const actual = await db.query('SELECT * FROM solicitudes WHERE UPPER(token) = UPPER($1)', [req.params.token]);
    if (actual.rows.length === 0) return await recibirDeReunion(req, res);
    if (actual.rows[0].estado !== 'pendiente') {
      return res.status(409).json({ error: 'Esta solicitud ya fue enviada' });
    }

    const { error, datos } = leerFormulario(req.body);
    if (error) return res.status(400).json({ error });
    if (await usuarioTomado(db, datos.usuario)) return res.status(409).json({ error: USUARIO_EN_USO });

    const hash = await bcrypt.hash(datos.password, 10);
    const r = await db.query(
      `UPDATE solicitudes
       SET estado = 'respondida', solicitante = $1, dni = $2, telefono = $3,
           iglesia_nombre = $4, departamento = $5, anciano = $6,
           grupos = $7, dias_culto = $8, comentarios = $9,
           admin_usuario = $10, admin_password_hash = $11, dias_ensayo = $12,
           fecha_respuesta = CURRENT_TIMESTAMP
       WHERE UPPER(token) = UPPER($13) AND estado = 'pendiente'
       RETURNING token`,
      [...columnasDe(datos, hash), req.params.token]
    );

    if (r.rows.length === 0) {
      return res.status(409).json({ error: 'Esta solicitud ya fue enviada' });
    }

    await avisarRecibida(datos);
    res.json({ success: true, usuario: datos.usuario, seguimiento: r.rows[0].token });
  } catch (error) {
    console.error('Error guardando solicitud:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Con el enlace de reunión cada envío crea una solicitud nueva. La fila del
// enlace queda bloqueada mientras tanto, así dos envíos a la vez no se pisan.
async function recibirDeReunion(req, res) {
  const previa = await buscarReunion(db, req.params.token);
  if (!previa) return res.status(404).json({ error: 'Este enlace no es válido o fue dado de baja' });
  const cerrada = motivoCerrada(previa);
  if (cerrada) return res.status(410).json({ error: cerrada });

  const { error, datos } = leerFormulario(req.body);
  if (error) return res.status(400).json({ error });
  const hash = await bcrypt.hash(datos.password, 10);

  const seguimiento = nuevoCodigo();
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const reunion = await buscarReunion(client, req.params.token, true);
    const motivo = reunion ? motivoCerrada(reunion) : 'Este enlace no es válido o fue dado de baja';
    const ocupado = !motivo && await usuarioTomado(client, datos.usuario);
    if (motivo || ocupado) {
      await client.query('ROLLBACK');
      return res.status(motivo ? 410 : 409).json({ error: motivo || USUARIO_EN_USO });
    }
    await client.query(
      `INSERT INTO solicitudes
         (solicitante, dni, telefono, iglesia_nombre, departamento, anciano, grupos, dias_culto,
          comentarios, admin_usuario, admin_password_hash, dias_ensayo, token, etiqueta, reunion_id, estado, fecha_respuesta)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'respondida', CURRENT_TIMESTAMP)`,
      [...columnasDe(datos, hash), seguimiento, reunion.nombre, reunion.id]
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  await avisarRecibida(datos);
  res.json({ success: true, usuario: datos.usuario, seguimiento });
}

// ---------- Panel del super administrador ----------

// Enlaces de reunión que siguen abiertos - GET /api/solicitudes/reuniones
router.get('/reuniones', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const r = await db.query(`
      SELECT re.id, re.token, re.nombre, re.vence, re.maximo,
        (SELECT COUNT(*) FROM solicitudes s WHERE s.reunion_id = re.id) AS recibidas
      FROM reuniones_alta re
      WHERE NOT re.cerrado AND re.vence > NOW()
      ORDER BY re.vence
    `);
    res.json(r.rows.map(f => ({ ...f, recibidas: Number(f.recibidas) })));
  } catch (error) {
    console.error('Error listando enlaces de reunión:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Abre un enlace de reunión - POST /api/solicitudes/reuniones  Body: { nombre, vence }
router.post('/reuniones', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const nombre = recorte(req.body.nombre, 160);
    const vence = new Date(String(req.body.vence || ''));
    if (!nombre) return res.status(400).json({ error: 'Indique el nombre de la reunión' });
    if (Number.isNaN(vence.getTime()) || vence <= new Date()) {
      return res.status(400).json({ error: 'La fecha de cierre tiene que ser posterior a este momento' });
    }
    if (vence - new Date() > DIAS_MAXIMOS_ABIERTO * 24 * 3600 * 1000) {
      return res.status(400).json({ error: `El enlace puede quedar abierto hasta ${DIAS_MAXIMOS_ABIERTO} días` });
    }

    const r = await db.query(
      `INSERT INTO reuniones_alta (token, nombre, vence, maximo) VALUES ($1, $2, $3, $4)
       RETURNING id, token, nombre, vence, maximo`,
      [nuevoCodigo(), nombre, vence.toISOString(), MAXIMO_POR_REUNION]
    );
    await mov.registrar({ quien: req.user, categoria: 'altas', accion: 'Abrió un enlace de reunión', detalle: nombre });
    res.status(201).json({ ...r.rows[0], recibidas: 0 });
  } catch (error) {
    console.error('Error creando enlace de reunión:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Deja de recibir respuestas; las ya enviadas quedan - POST /api/solicitudes/reuniones/:id/cerrar
router.post('/reuniones/:id/cerrar', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const r = await db.query('UPDATE reuniones_alta SET cerrado = true WHERE id = $1 RETURNING nombre', [Number(req.params.id) || 0]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'Enlace no encontrado' });
    await mov.registrar({ quien: req.user, categoria: 'altas', accion: 'Cerró un enlace de reunión', detalle: r.rows[0].nombre });
    res.json({ success: true });
  } catch (error) {
    console.error('Error cerrando enlace de reunión:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// El QR se dibuja acá, sin mandarle el enlace a ningún otro sitio
// GET /api/solicitudes/reuniones/:id/qr?origen=https://...
router.get('/reuniones/:id/qr', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const origen = String(req.query.origen || '');
    if (!/^https?:\/\/[A-Za-z0-9.:\[\]-]{1,200}$/.test(origen)) return res.status(400).json({ error: 'Dirección inválida' });
    const r = await db.query('SELECT token FROM reuniones_alta WHERE id = $1', [Number(req.params.id) || 0]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'Enlace no encontrado' });
    const svg = await QRCode.toString(`${origen}/alta/${r.rows[0].token}`, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    res.type('image/svg+xml').send(svg);
  } catch (error) {
    console.error('Error generando QR:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Aprobar con un toque: crea la iglesia, su administrador con el acceso que
// eligió y el enlace para que se anoten los integrantes
// POST /api/solicitudes/:id/aprobar  Body: { confirmarRepetida }
router.post('/:id/aprobar', verifyToken, verificarSuperadmin, async (req, res) => {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const rechazar = async (status, cuerpo) => {
      await client.query('ROLLBACK');
      res.status(status).json(cuerpo);
    };

    const r = await client.query('SELECT * FROM solicitudes WHERE id = $1 FOR UPDATE', [Number(req.params.id) || 0]);
    const s = r.rows[0];
    if (!s) return await rechazar(404, { error: 'Solicitud no encontrada' });
    if (s.estado !== 'respondida') return await rechazar(409, { error: 'Esta solicitud ya fue resuelta' });
    if (!s.admin_usuario || !s.admin_password_hash) {
      return await rechazar(409, { error: 'Esta solicitud no trae usuario y contraseña', sinAcceso: true });
    }
    const cuenta = await client.query('SELECT 1 FROM usuarios WHERE LOWER(usuario) = LOWER($1)', [s.admin_usuario]);
    if (cuenta.rows.length > 0) {
      return await rechazar(409, { error: `El usuario "${s.admin_usuario}" ya existe. Dé de alta la iglesia indicando otro.`, sinAcceso: true });
    }
    if (req.body.confirmarRepetida !== true) {
      const igual = await client.query('SELECT 1 FROM iglesias WHERE LOWER(TRIM(nombre)) = LOWER(TRIM($1))', [s.iglesia_nombre]);
      if (igual.rows.length > 0) {
        return await rechazar(409, { error: `Ya existe una iglesia llamada ${s.iglesia_nombre}`, repetida: true });
      }
    }

    const grupos = normalizarGrupos(s.grupos);
    const dias = normalizarDiasCulto(s.dias_culto);
    const enlace = nuevoCodigo();
    const iglesia = await client.query(
      `INSERT INTO iglesias (nombre, departamento, anciano, grupos, dias_culto, bautismos, token_inscripcion, dias_ensayo)
       VALUES ($1, $2, $3, $4, $5, false, $6, $7) RETURNING id, nombre`,
      [s.iglesia_nombre, s.departamento, s.anciano, (grupos.length ? grupos : ['orquesta']).join(','),
        (dias.length ? dias : DIAS_CULTO_POR_DEFECTO).join(','), enlace, normalizarDiasCulto(s.dias_ensayo).join(',')]
    );
    await client.query(
      'INSERT INTO usuarios (usuario, password, rol, nombre_completo, iglesia_id) VALUES ($1, $2, $3, $4, $5)',
      [s.admin_usuario, s.admin_password_hash, 'admin', s.solicitante || s.admin_usuario, iglesia.rows[0].id]
    );
    await client.query(
      `UPDATE solicitudes SET estado = 'aprobada', iglesia_id = $1, admin_password_hash = NULL,
         fecha_resolucion = CURRENT_TIMESTAMP WHERE id = $2`,
      [iglesia.rows[0].id, s.id]
    );
    await client.query('COMMIT');

    await mov.registrar({ quien: req.user, iglesiaId: iglesia.rows[0].id, categoria: 'altas', accion: 'Aprobó una solicitud de alta', detalle: `${iglesia.rows[0].nombre} · administrador: ${s.admin_usuario}` });
    res.status(201).json({ success: true, iglesia: iglesia.rows[0].nombre, usuario: s.admin_usuario, enlaceInscripcion: enlace });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error aprobando solicitud:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  } finally {
    client.release();
  }
});

router.get('/', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const r = await db.query(`
      SELECT s.*, i.nombre AS iglesia_creada,
        (s.estado = 'respondida' AND EXISTS (
          SELECT 1 FROM iglesias x WHERE LOWER(TRIM(x.nombre)) = LOWER(TRIM(s.iglesia_nombre))
        )) AS posible_repetida
      FROM solicitudes s
      LEFT JOIN iglesias i ON i.id = s.iglesia_id
      ORDER BY
        CASE s.estado WHEN 'respondida' THEN 0 WHEN 'pendiente' THEN 1 ELSE 2 END,
        s.fecha_respuesta DESC NULLS LAST,
        s.fecha_creacion DESC
    `);
    res.json(r.rows.map(f => ({ ...comoSolicitud(f), iglesia_creada: f.iglesia_creada || '' })));
  } catch (error) {
    console.error('Error listando solicitudes:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Genera el enlace para un encargado - POST /api/solicitudes
router.post('/', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const etiqueta = recorte(req.body.etiqueta, 160);
    if (!etiqueta) return res.status(400).json({ error: 'Indique el destinatario del enlace' });

    const token = nuevoCodigo();
    const r = await db.query(
      'INSERT INTO solicitudes (token, etiqueta) VALUES ($1, $2) RETURNING *',
      [token, etiqueta]
    );
    await mov.registrar({ quien: req.user, categoria: 'altas', accion: 'Generó un enlace de alta', detalle: etiqueta });
    res.status(201).json(comoSolicitud(r.rows[0]));
  } catch (error) {
    console.error('Error generando enlace:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Marca en qué terminó: aprobada (con la iglesia ya creada) o descartada
router.put('/:id', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const estado = String(req.body.estado || '');
    if (!ESTADOS.includes(estado)) return res.status(400).json({ error: 'Estado inválido' });

    const iglesiaId = estado === 'aprobada' ? Number(req.body.iglesia_id) || null : null;
    if (estado === 'aprobada' && !iglesiaId) {
      return res.status(400).json({ error: 'Falta la iglesia creada' });
    }

    const r = await db.query(
      `UPDATE solicitudes
       SET estado = $1::varchar, iglesia_id = $2, fecha_resolucion = CURRENT_TIMESTAMP,
           admin_password_hash = CASE WHEN $1::varchar IN ('aprobada', 'descartada') THEN NULL ELSE admin_password_hash END
       WHERE id = $3 RETURNING *`,
      [estado, iglesiaId, req.params.id]
    );
    if (r.rows.length === 0) return res.status(404).json({ error: 'Solicitud no encontrada' });
    await mov.registrar({ quien: req.user, iglesiaId: iglesiaId, categoria: 'altas', accion: estado === 'aprobada' ? 'Aprobó una solicitud de alta' : 'Rechazó una solicitud de alta', detalle: r.rows[0].iglesia_nombre || r.rows[0].etiqueta || '' });
    res.json(comoSolicitud(r.rows[0]));
  } catch (error) {
    console.error('Error actualizando solicitud:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// Borra el enlace o la solicitud - DELETE /api/solicitudes/:id
router.delete('/:id', verifyToken, verificarSuperadmin, async (req, res) => {
  try {
    const r = await db.query('DELETE FROM solicitudes WHERE id = $1 RETURNING id, etiqueta, iglesia_nombre', [req.params.id]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'Solicitud no encontrada' });
    await mov.registrar({ quien: req.user, categoria: 'altas', accion: 'Eliminó una solicitud o enlace de alta', detalle: r.rows[0].iglesia_nombre || r.rows[0].etiqueta || '' });
    res.json({ success: true });
  } catch (error) {
    console.error('Error eliminando solicitud:', error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

module.exports = router;
