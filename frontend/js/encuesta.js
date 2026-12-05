// ===== FORMULARIO PÚBLICO DE ALTA DE IGLESIA =====
// Se abre con /encuesta/<codigo>. No hay sesión ni datos de nadie: solo se
// manda una solicitud que después el super administrador aprueba o descarta.

const TOKEN_ENCUESTA = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() || '');

const el = id => document.getElementById(id);

function mostrarCerrada(mensaje) {
    el('encuestaCargando').hidden = true;
    el('encuestaForm').hidden = true;
    const aviso = el('encuestaCerrada');
    aviso.textContent = mensaje;
    aviso.hidden = false;
}

function mostrarError(mensaje) {
    const caja = el('encuestaError');
    caja.textContent = mensaje;
    caja.style.display = 'block';
    caja.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// ---------- Seguimiento de la solicitud enviada ----------
// El teléfono recuerda su envío: si cierra la página y vuelve a abrir el
// enlace, ve en qué quedó en lugar del formulario vacío.

const CLAVE_SEGUIMIENTO = 'alta:' + TOKEN_ENCUESTA.toUpperCase();
const INTERVALO_SEGUIMIENTO = 5000;
let codigoSeguimiento = null;
let temporizador = null;

function leerGuardado() {
    try { return localStorage.getItem(CLAVE_SEGUIMIENTO); } catch (e) { return null; }
}

function guardarSeguimiento(codigo) {
    try {
        if (codigo) localStorage.setItem(CLAVE_SEGUIMIENTO, codigo);
        else localStorage.removeItem(CLAVE_SEGUIMIENTO);
    } catch (e) { /* sin almacenamiento: sigue mientras la página esté abierta */ }
}

// null si la solicitud ya no existe; lanza si no se pudo consultar
async function consultarEstado(codigo) {
    const r = await fetch(`/api/solicitudes/estado/${encodeURIComponent(codigo)}`, { cache: 'no-store' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('Sin respuesta');
    return r.json();
}

const TEXTOS_SEGUIMIENTO = {
    en_revision: {
        titulo: 'Esperando aprobación',
        texto: 'Sus datos fueron recibidos. Puede dejar esta página abierta, o cerrarla y volver a abrir el enlace desde este teléfono.'
    },
    aprobada: { titulo: 'Su iglesia fue aprobada', texto: 'Ya puede ingresar al sistema.' },
    descartada: { titulo: 'La solicitud no fue aprobada', texto: 'Comuníquese con quien le compartió el enlace.' }
};

function mostrarSeguimiento(datos) {
    const estado = TEXTOS_SEGUIMIENTO[datos.estado] ? datos.estado : 'en_revision';
    el('encuestaCargando').hidden = true;
    el('encuestaForm').hidden = true;
    el('encuestaCerrada').hidden = true;

    el('seguimiento').className = `encuesta-aviso seguimiento seguimiento-${estado}`;
    el('seguimiento').hidden = false;
    el('segIconoEspera').toggleAttribute('hidden', estado !== 'en_revision');
    el('segIconoOk').toggleAttribute('hidden', estado !== 'aprobada');
    el('segIconoNo').toggleAttribute('hidden', estado !== 'descartada');
    el('segTitulo').textContent = TEXTOS_SEGUIMIENTO[estado].titulo;
    el('segTexto').textContent = TEXTOS_SEGUIMIENTO[estado].texto;
    el('segVivo').hidden = estado !== 'en_revision';
    el('segIngresar').hidden = estado !== 'aprobada';

    const acceso = el('segAcceso');
    acceso.hidden = estado === 'descartada';
    acceso.textContent = '';
    const linea = (...partes) => {
        const p = document.createElement('p');
        p.append(...partes);
        acceso.append(p);
    };
    const destacado = texto => {
        const b = document.createElement('b');
        b.textContent = texto;
        return b;
    };
    if (estado === 'en_revision') {
        linea('Cuando la aprueben, ingrese en ', destacado(location.host), ' con el usuario ', destacado(datos.usuario), ' y la contraseña que eligió.');
    } else if (estado === 'aprobada') {
        if (datos.accesoElegido) linea('Su usuario es ', destacado(datos.usuario), '. La contraseña es la que eligió.');
        else linea('Quien aprobó la solicitud le informará sus datos de acceso.');
    }

    // Con el enlace de reunión, un teléfono prestado puede cargar otra iglesia
    el('segOtra').hidden = estado === 'en_revision' ? true : codigoSeguimiento.toUpperCase() === TOKEN_ENCUESTA.toUpperCase();
}

function seguir(codigo, datos) {
    codigoSeguimiento = codigo;
    mostrarSeguimiento(datos);
    clearTimeout(temporizador);
    if (datos.estado === 'en_revision') temporizador = setTimeout(actualizarSeguimiento, INTERVALO_SEGUIMIENTO);
}

let consultando = false;

async function actualizarSeguimiento() {
    clearTimeout(temporizador);
    if (consultando || !codigoSeguimiento) return;
    // Con la pantalla apagada no se consulta; al volver se actualiza enseguida
    if (document.hidden) return;
    consultando = true;
    try {
        const datos = await consultarEstado(codigoSeguimiento);
        if (!datos) {
            guardarSeguimiento(null);
            location.reload();
            return;
        }
        seguir(codigoSeguimiento, datos);
    } catch (e) {
        temporizador = setTimeout(actualizarSeguimiento, INTERVALO_SEGUIMIENTO);
    } finally {
        consultando = false;
    }
}

async function abrirFormulario() {
    try {
        const guardado = leerGuardado();
        if (guardado) {
            const estado = await consultarEstado(guardado);
            if (estado) return seguir(guardado, estado);
            guardarSeguimiento(null);
        }

        const r = await fetch(`/api/solicitudes/formulario/${encodeURIComponent(TOKEN_ENCUESTA)}`);
        const datos = await r.json().catch(() => ({}));

        if (!r.ok) {
            // El enlace individual ya usado muestra en qué quedó esa solicitud
            if (datos.completado) {
                const estado = await consultarEstado(TOKEN_ENCUESTA);
                if (estado) return seguir(TOKEN_ENCUESTA, estado);
            }
            if (datos.cerrado) return mostrarCerrada(datos.error);
            return mostrarCerrada(datos.completado
                ? 'Esta solicitud ya fue enviada. Si necesita modificar algún dato, solicite un nuevo enlace.'
                : 'Este enlace no es válido o fue dado de baja. Solicite uno nuevo a quien se lo envió.');
        }

        if (datos.etiqueta) {
            el('encuestaPara').textContent = datos.etiqueta;
            el('encuestaPara').hidden = false;
        }

        el('encuestaGrupos').innerHTML = datos.grupos.map(g => `
            <label class="casilla">
                <input type="checkbox" name="grupo" value="${g.id}"> <span>${g.nombre}</span>
            </label>`).join('');

        el('encuestaDias').innerHTML = datos.dias.map(d => `
            <label class="casilla casilla-dia">
                <input type="checkbox" name="dia" value="${d.valor}"> <span>${d.nombre}</span>
            </label>`).join('');
        el('encuestaDiasEnsayo').innerHTML = datos.dias.map(d => `
            <label class="casilla casilla-dia">
                <input type="checkbox" name="diaEnsayo" value="${d.valor}"> <span>${d.nombre}</span>
            </label>`).join('');

        el('encuestaCargando').hidden = true;
        el('encuestaForm').hidden = false;
    } catch (e) {
        mostrarCerrada('No fue posible abrir el formulario. Vuelva a intentarlo en unos minutos.');
    }
}

function marcados(nombre) {
    return [...document.querySelectorAll(`input[name="${nombre}"]:checked`)].map(i => i.value);
}

let enviando = false;

async function enviarEncuesta(evento) {
    evento.preventDefault();
    if (enviando) return;

    const datos = {
        solicitante: el('solicitante').value.trim(),
        dni: el('dni').value.trim(),
        telefono: el('telefono').value.trim(),
        iglesia_nombre: el('iglesiaNombre').value.trim(),
        departamento: el('departamento').value.trim(),
        anciano: el('anciano').value.trim(),
        grupos: marcados('grupo'),
        dias_culto: marcados('dia'),
        dias_ensayo: marcados('diaEnsayo'),
        comentarios: el('comentarios').value.trim(),
        usuario: el('usuario').value.trim(),
        password: el('password').value
    };

    if (!datos.solicitante) return mostrarError('Indique su apellido y nombre');
    if (!datos.dni) return mostrarError('Indique su documento de identidad');
    if (!datos.telefono) return mostrarError('Indique su teléfono de contacto');
    if (!datos.iglesia_nombre) return mostrarError('Indique el nombre de la iglesia');
    if (!datos.departamento) return mostrarError('Indique el departamento');
    if (!datos.anciano) return mostrarError('Indique el anciano que autoriza');
    if (datos.grupos.length === 0) return mostrarError('Indique si la iglesia tiene orquesta, coro o ambos');
    if (datos.dias_culto.length === 0) return mostrarError('Señale los días en que la iglesia celebra culto');
    if (datos.dias_ensayo.length === 0) return mostrarError('Señale los días en que la iglesia ensaya');
    if (datos.usuario.length < 3) return mostrarError('Elija un usuario de 3 caracteres o más');
    if (datos.password.length < 6) return mostrarError('La contraseña debe tener al menos 6 caracteres');
    if (datos.password !== el('password2').value) return mostrarError('Las contraseñas no coinciden');

    const boton = el('encuestaEnviar');
    enviando = true;
    boton.disabled = true;
    boton.innerHTML = '<span class="spinner"></span> Enviando…';

    try {
        const r = await fetch(`/api/solicitudes/formulario/${encodeURIComponent(TOKEN_ENCUESTA)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(datos)
        });
        const respuesta = await r.json().catch(() => ({}));

        if (!r.ok) throw new Error(respuesta.error || 'No fue posible enviar la solicitud');

        el('encuestaForm').reset();
        guardarSeguimiento(respuesta.seguimiento);
        seguir(respuesta.seguimiento || TOKEN_ENCUESTA,
            { estado: 'en_revision', usuario: respuesta.usuario || datos.usuario });
        window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
        mostrarError(e.message);
        boton.disabled = false;
        boton.textContent = 'Enviar solicitud';
    } finally {
        enviando = false;
    }
}

document.getElementById('encuestaForm').addEventListener('submit', enviarEncuesta);
el('verPassword').addEventListener('change', e => {
    el('password').type = el('password2').type = e.target.checked ? 'text' : 'password';
});
el('segOtra').addEventListener('click', () => {
    guardarSeguimiento(null);
    location.reload();
});
document.addEventListener('visibilitychange', () => {
    if (!document.hidden && el('seguimiento').classList.contains('seguimiento-en_revision')) actualizarSeguimiento();
});
abrirFormulario();
