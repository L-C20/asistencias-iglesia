// Grupos que puede tener una iglesia y cómo se organiza cada uno. Qué grupos
// tiene cada iglesia se guarda en la tabla `iglesias` (columna `grupos`).

const GRUPOS_DISPONIBLES = {
  orquesta: {
    id: 'orquesta',
    nombre: 'Orquesta',
    // Cómo se llama la sección de cada integrante y en qué orden se listan
    categoria: 'Instrumento',
    secciones: [
      'Violín 1', 'Violín 2', 'Viola', 'Cello',
      'Flauta', 'Oboe', 'Clarinete', 'Fagot',
      'Sx. Alto', 'Sx. Tenor', 'Sx. Barítono',
      'Trompeta', 'Corno', 'Trombón', 'Eufonio', 'Tuba',
      'Órgano', 'Bajo', 'Acordeón', 'Bandoneón'
    ]
  },
  coro: {
    id: 'coro',
    nombre: 'Coro',
    categoria: 'Cuerda',
    secciones: ['Soprano', 'Contralto', 'Tenor', 'Bajo']
  }
};

const ORDEN_GRUPOS = Object.keys(GRUPOS_DISPONIBLES);

// Días de la semana en que la iglesia hace culto (0 = domingo … 6 = sábado).
// Los ensayos y bautismos caen cualquier día, así que esto solo rige el culto;
// los días de ensayo que declara la iglesia son informativos.
const DIAS_CULTO_POR_DEFECTO = [0, 2, 6]; // domingo, martes y sábado
const NOMBRES_DIA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

// "0,2,6" (como se guarda en la base) -> [0, 2, 6] sin repetidos y ordenados
function normalizarDiasCulto(valor) {
  const crudos = Array.isArray(valor) ? valor : String(valor ?? '').split(',');
  const dias = crudos
    .map(d => Number(String(d).trim()))
    .filter(d => Number.isInteger(d) && d >= 0 && d <= 6);
  return [...new Set(dias)].sort((a, b) => a - b);
}

// "orquesta,coro" (como se guarda en la base) -> ['orquesta', 'coro'] válidos y ordenados
function normalizarGrupos(valor) {
  const ids = Array.isArray(valor) ? valor : String(valor || '').split(',');
  const limpios = ids.map(g => String(g).trim().toLowerCase()).filter(g => GRUPOS_DISPONIBLES[g]);
  return ORDEN_GRUPOS.filter(g => limpios.includes(g));
}

// Consulta de iglesias que incluye sus ministerios; todo lo que use
// configDeIglesia para validar o mostrar grupos tiene que partir de acá
function ministeriosSQL(alias) {
  return `(SELECT COALESCE(json_agg(json_build_object('id', mi.id, 'nombre', mi.nombre, 'secciones', mi.secciones, 'color', mi.color) ORDER BY mi.nombre), '[]'::json)
           FROM ministerios mi WHERE mi.iglesia_id = ${alias}.id) AS ministerios`;
}
const SELECT_IGLESIA = `SELECT ig.*, ${ministeriosSQL('ig')} FROM iglesias ig`;

// Colores para distinguir ministerios (la misma lista que ofrece la pantalla)
const COLORES_MINISTERIO = ['#7C3AED', '#DB2777', '#EA580C', '#059669', '#0891B2', '#CA8A04', '#DC2626', '#4F46E5', '#65A30D', '#92400E'];

// El elegido; si no tiene, uno fijo según su número
function colorDeMinisterio(m) {
  return m.color || COLORES_MINISTERIO[m.id % COLORES_MINISTERIO.length];
}

// Orquesta y Coro forman Alabanza y comparten su color
const COLOR_ALABANZA = '#0284C7';

// Un ministerio visto como un grupo más
function grupoDeMinisterio(m) {
  return {
    id: `m${m.id}`,
    nombre: m.nombre,
    categoria: 'Subgrupo',
    secciones: Array.isArray(m.secciones) ? m.secciones : [],
    ministerio: true,
    color: colorDeMinisterio(m)
  };
}

// Lo que el frontend necesita saber de una iglesia para armar sus pantallas
function configDeIglesia(fila) {
  const grupos = normalizarGrupos(fila.grupos);
  const dias = normalizarDiasCulto(fila.dias_culto);
  const colorAlabanza = fila.color_alabanza || COLOR_ALABANZA;
  return {
    id: fila.id,
    nombre: fila.nombre,
    departamento: fila.departamento || '',
    anciano: fila.anciano || '',
    activa: fila.activa !== false,
    grupos: [
      ...(grupos.length ? grupos : ['orquesta']).map(id => ({ ...GRUPOS_DISPONIBLES[id], color: colorAlabanza })),
      ...(fila.ministerios || []).map(grupoDeMinisterio)
    ],
    diasCulto: dias.length ? dias : DIAS_CULTO_POR_DEFECTO,
    diasEnsayo: normalizarDiasCulto(fila.dias_ensayo),
    // No todas las iglesias registran bautismos
    bautismos: fila.bautismos === true,
    esFilial: fila.es_filial === true,
    madreId: fila.madre_id === undefined || fila.madre_id === null ? null : Number(fila.madre_id),
    // Máximo de usuarios activos; null = sin límite
    maxUsuarios: fila.max_usuarios === undefined || fila.max_usuarios === null ? null : Number(fila.max_usuarios)
  };
}

function grupoValidoEn(fila, grupoId) {
  return configDeIglesia(fila).grupos.some(g => g.id === grupoId);
}

// En la base, la sección va en `instrumento` (orquesta) o en `voz` (coro)
function columnaSeccion(grupoId) {
  return grupoId === 'coro' ? 'voz' : 'instrumento';
}

// Alfabeto sin I, L, O ni U: así ningún código se confunde al leerlo o dictarlo
const ALFABETO_CODIGO = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

// Diez caracteres alcanzan de sobra (más de mil billones de combinaciones) y
// dejan un enlace corto para mandar por mensaje
function nuevoCodigo() {
  return Array.from(require('crypto').randomBytes(10), b => ALFABETO_CODIGO[b % 32]).join('');
}

// DNI: solo los dígitos, entre 6 y 9 ("30.123.456" -> "30123456"); null si no sirve
function normalizarDni(valor) {
  const digitos = String(valor ?? '').replace(/[.\s-]/g, '');
  return /^\d{6,9}$/.test(digitos) ? digitos : null;
}

// Cuándo rindió el examen de ingreso: '2026' o 'antes' (2025 o antes); 'no' solo se conserva
// si ya estaba cargado. Los valores de antes ('2025', 'YYYY-MM') se pasan a estos. null si no sirve.
const RINDIO_VALORES = ['no', '2026', 'antes'];
function normalizarRindio(valor) {
  let v = String(valor ?? '').trim();
  const m = /^(\d{4})(-(0[1-9]|1[0-2]))?$/.exec(v);
  if (m) v = m[1] >= '2026' ? '2026' : 'antes';
  return RINDIO_VALORES.includes(v) ? v : null;
}

// Teléfono con 8 a 15 dígitos; admite +, espacios, guiones y paréntesis. null si no sirve
function normalizarTelefono(valor) {
  const texto = String(valor ?? '').trim();
  const digitos = texto.replace(/\D/g, '');
  return /^[\d\s+()-]+$/.test(texto) && digitos.length >= 8 && digitos.length <= 15 ? texto.slice(0, 30) : null;
}

// "YYYY-MM-DD" real, no futura y no anterior a 1900; null si no sirve
function normalizarFechaNacimiento(valor) {
  const texto = String(valor ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return null;
  const fecha = new Date(texto + 'T00:00:00Z');
  if (Number.isNaN(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== texto) return null;
  if (fecha > new Date() || fecha.getUTCFullYear() < 1900) return null;
  return texto;
}

module.exports = {
  ministeriosSQL, SELECT_IGLESIA, colorDeMinisterio, COLOR_ALABANZA, normalizarDni, normalizarTelefono, normalizarRindio, normalizarFechaNacimiento, nuevoCodigo, GRUPOS_DISPONIBLES, normalizarGrupos, configDeIglesia, grupoValidoEn, columnaSeccion,
  DIAS_CULTO_POR_DEFECTO, NOMBRES_DIA, normalizarDiasCulto
};
