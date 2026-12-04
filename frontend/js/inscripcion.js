// ===== FORMULARIO PÚBLICO DE INSCRIPCIÓN DE INTEGRANTES =====
// Se abre con /unirse/<codigo>. No hay sesión: la inscripción queda pendiente
// hasta que el encargado de la iglesia la aprueba.

const TOKEN_INSCRIPCION = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() || '');

const el = id => document.getElementById(id);
const escapar = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let gruposIglesia = [];

function mostrarCerrada(mensaje) {
    el('inscripcionCargando').hidden = true;
    el('inscripcionForm').hidden = true;
    const aviso = el('inscripcionCerrada');
    aviso.textContent = mensaje;
    aviso.hidden = false;
}

function mostrarError(mensaje) {
    const caja = el('inscripcionError');
    caja.textContent = mensaje;
    caja.style.display = 'block';
    caja.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function grupoElegido() {
    const marcado = document.querySelector('input[name="grupo"]:checked');
    return gruposIglesia.find(g => g.id === (marcado && marcado.value));
}

// Las opciones de sección dependen del grupo (instrumentos o cuerdas)
function cargarSecciones() {
    const grupo = grupoElegido();
    if (!grupo) return;
    const select = el('inscripcionSeccion');
    const tieneSecciones = grupo.secciones.length > 0;
    select.closest('.form-group').hidden = !tieneSecciones;
    select.required = tieneSecciones;
    el('etiquetaSeccion').textContent = grupo.categoria;
    // El examen de ingreso se pregunta solo a la orquesta
    const esOrquesta = grupo.id === 'orquesta';
    el('bloqueRindio').hidden = !esOrquesta;
    el('inscripcionRindio').required = esOrquesta;
    if (!esOrquesta) el('bloqueRindioMes').hidden = true;
    else el('bloqueRindioMes').hidden = el('inscripcionRindio').value !== 'si';
    select.innerHTML = '';
    select.add(new Option('Seleccione…', ''));
    grupo.secciones.forEach(s => select.add(new Option(s, s)));
}

async function abrirFormulario() {
    try {
        const r = await fetch(`/api/inscripciones/formulario/${encodeURIComponent(TOKEN_INSCRIPCION)}`);
        const datos = await r.json().catch(() => ({}));
        if (!r.ok) {
            return mostrarCerrada('Este enlace no es válido o fue dado de baja. Solicite uno nuevo al encargado de su iglesia.');
        }

        gruposIglesia = datos.grupos;
        el('inscripcionIglesia').textContent = datos.iglesia;
        el('inscripcionIglesia').hidden = false;

        // Con un solo grupo no hay nada que elegir
        el('bloqueGrupo').hidden = gruposIglesia.length === 1;
        el('inscripcionGrupos').innerHTML = gruposIglesia.map((g, i) => `
            <label class="casilla">
                <input type="radio" name="grupo" value="${g.id}" ${i === 0 ? 'checked' : ''}> <span>${escapar(g.nombre)}</span>
            </label>`).join('');
        el('inscripcionGrupos').addEventListener('change', cargarSecciones);
        cargarSecciones();

        el('inscripcionCargando').hidden = true;
        el('inscripcionForm').hidden = false;
    } catch (e) {
        mostrarCerrada('No fue posible abrir el formulario. Vuelva a intentarlo en unos minutos.');
    }
}

let enviando = false;

async function enviarInscripcion(evento) {
    evento.preventDefault();
    if (enviando) return;

    const grupo = grupoElegido();
    const datos = {
        nombre: el('inscripcionNombre').value.trim(),
        grupo: grupo && grupo.id,
        seccion: el('inscripcionSeccion').value,
        dni: el('inscripcionDni').value.replace(/[.\s-]/g, ''),
        telefono: el('inscripcionTelefono').value.trim(),
        fecha_nacimiento: el('inscripcionNacimiento').value,
        rindio: grupo.id !== 'orquesta' ? '' : el('inscripcionRindio').value === 'si' ? el('inscripcionRindioMes').value : el('inscripcionRindio').value
    };

    if (datos.nombre.split(/\s+/).length < 2) return mostrarError('Indique su nombre y apellido');
    if (grupo.secciones.length && !datos.seccion) return mostrarError(`Seleccione su ${grupo.categoria.toLowerCase()}`);

    if (!/^\d{6,9}$/.test(datos.dni)) return mostrarError('Indique su documento de identidad (entre 6 y 9 dígitos, sin puntos)');
    if (!/^[\d\s+()-]+$/.test(datos.telefono) || datos.telefono.replace(/\D/g, '').length < 8) return mostrarError('Indique su número de teléfono (al menos 8 dígitos)');
    if (!datos.fecha_nacimiento) return mostrarError('Indique su fecha de nacimiento');
    if (grupo.id === 'orquesta' && !datos.rindio) return mostrarError(el('inscripcionRindio').value === 'si' ? 'Indique el mes y el año en que rindió' : 'Indique si rindió el examen de ingreso');
    if (datos.rindio && datos.rindio !== 'no' && datos.rindio > new Date().toISOString().slice(0, 7)) return mostrarError('El mes en que rindió no puede ser futuro');
    if (datos.fecha_nacimiento > new Date().toISOString().slice(0, 10)) return mostrarError('La fecha de nacimiento no puede ser futura');

    const boton = el('inscripcionEnviar');
    enviando = true;
    boton.disabled = true;
    boton.innerHTML = '<span class="spinner"></span> Enviando…';

    try {
        const r = await fetch(`/api/inscripciones/formulario/${encodeURIComponent(TOKEN_INSCRIPCION)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(datos)
        });
        const respuesta = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(respuesta.error || 'No fue posible enviar la inscripción');

        el('inscripcionForm').hidden = true;
        el('inscripcionGracias').hidden = false;
        window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
        mostrarError(e.message);
        boton.disabled = false;
        boton.textContent = 'Enviar inscripción';
    } finally {
        enviando = false;
    }
}

el('inscripcionForm').addEventListener('submit', enviarInscripcion);

// Si rindió, se pide el mes y el año (no puede ser futuro)
el('inscripcionRindioMes').max = new Date().toISOString().slice(0, 7);
el('inscripcionRindio').addEventListener('change', () => {
    el('bloqueRindioMes').hidden = el('inscripcionRindio').value !== 'si';
});
abrirFormulario();
