// ===== INSCRIPCIONES DE INTEGRANTES (administradores) =====
// Quien abre el enlace de la iglesia queda acá como pendiente; el encargado lo
// aprueba (pasa al registro) o lo rechaza.

let inscripcionesPendientes = [];
let tokenInscripcion = null;

// 30123456 -> 30.123.456
function formatearDni(dni) {
    return dni ? String(dni).replace(/\B(?=(\d{3})+(?!\d))/g, '.') : '';
}

// 1990-05-12 -> 12/05/1990
function formatearFechaNacimiento(fecha) {
    const [a, m, d] = String(fecha || '').split('-');
    return a && m && d ? `${d}/${m}/${a}` : '';
}

function enlaceDeInscripcion(token) {
    return `${location.origin}/unirse/${token}`;
}

async function cargarInscripciones() {
    const seccion = document.getElementById('seccionInscripciones');
    if (!seccion) return;
    seccion.hidden = !esAdmin;
    if (!esAdmin) return;

    try {
        const r = await fetch(`${API_URL}/inscripciones`, {
            headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
        });
        if (!r.ok) throw new Error('No se pudieron cargar');
        const datos = await r.json();
        inscripcionesPendientes = datos.pendientes;
        tokenInscripcion = datos.token;
        renderizarInscripciones();
    } catch (e) {
        console.error('❌ Error cargando inscripciones:', e);
    }
}

function renderizarInscripciones() {
    const tabla = document.getElementById('tablaInscripciones');
    const tbody = document.getElementById('inscripcionesTableBody');
    const contador = document.getElementById('contadorInscripciones');
    const ayuda = document.getElementById('ayudaInscripciones');
    const copiar = document.getElementById('btnCopiarEnlaceInscripcion');

    copiar.hidden = !tokenInscripcion;
    contador.hidden = inscripcionesPendientes.length === 0;
    contador.textContent = `${inscripcionesPendientes.length} pendiente${inscripcionesPendientes.length === 1 ? '' : 's'}`;
    tabla.hidden = inscripcionesPendientes.length === 0;

    if (!tokenInscripcion) {
        ayuda.textContent = 'La inscripción por enlace no está habilitada para esta iglesia. Solicítela al super administrador.';
    } else if (inscripcionesPendientes.length === 0) {
        ayuda.textContent = 'Comparta el enlace con los integrantes. Sus inscripciones aparecerán aquí para su aprobación.';
    } else {
        ayuda.textContent = 'Al aprobar una inscripción, el integrante se incorpora al registro de asistencia.';
    }

    tbody.innerHTML = inscripcionesPendientes.map(i => `
        <tr>
            <td class="celda-nombre">${escaparHtml(i.nombre)}</td>
            <td class="celda-detalle"><span class="badge badge-grupo">${escaparHtml(grupoInfo(i.grupo).nombre)}</span></td>
            <td class="celda-detalle">${escaparHtml(i.seccion) || '—'}</td>
            <td class="celda-detalle">${formatearDni(i.dni) || '—'}</td>
            <td class="celda-detalle">${formatearFechaNacimiento(i.fecha_nacimiento) || '—'}</td>
            <td class="celda-acciones">
                <button class="btn btn-sm btn-primary" onclick="aprobarInscripcion(${i.id})" title="Aprobar">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="20 6 9 17 4 12"></polyline>
                    </svg>
                </button>
                <button class="btn btn-sm btn-danger" onclick="rechazarInscripcion(${i.id})" title="Rechazar">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                </button>
            </td>
        </tr>`).join('');
}

function copiarEnlaceInscripcion() {
    if (tokenInscripcion) copiar(enlaceDeInscripcion(tokenInscripcion));
}

// Evita que un doble toque mande dos veces la misma acción
const inscripcionesEnCurso = new Set();

async function resolverInscripcion(id, metodo, ruta, exito) {
    if (inscripcionesEnCurso.has(id)) return;
    inscripcionesEnCurso.add(id);
    try {
        const r = await fetch(`${API_URL}/inscripciones/${id}${ruta}`, {
            method: metodo,
            headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'No se pudo completar la acción');
        mostrarToast(exito, 'success');
    } catch (e) {
        mostrarToast(e.message, 'error');
    }
    inscripcionesEnCurso.delete(id);
    refrescarInscripciones();
}

// Después de resolver: la tabla de Configuración, el Inicio y los contadores
async function refrescarInscripciones() {
    await Promise.all([cargarInscripciones(), cargarPrimerosPasos()]);
    cargarResumenInicio();
    cargarConteosMiembros();
}

function aprobarInscripcion(id) {
    resolverInscripcion(id, 'POST', '/aprobar', 'Integrante incorporado al registro');
}

async function rechazarInscripcion(id) {
    const i = inscripcionesPendientes.find(x => x.id === id);
    if (!i) return;
    const ok = await confirmar({
        titulo: 'Rechazar inscripción',
        mensaje: `¿Rechazar la inscripción de ${i.nombre}?`,
        detalle: '<p class="aviso-rojo">Se eliminarán los datos ingresados</p>',
        confirmar: 'Rechazar',
        peligroso: true
    });
    if (!ok) return;
    resolverInscripcion(id, 'DELETE', '', 'Inscripción rechazada');
}

// ---------- Inscripción de integrantes (botón flotante del Inicio) ----------
// Un botón flotante abre una ventana con el QR y el enlace para anotar
// integrantes, y las inscripciones que esperan aprobación. El botón muestra
// cuántas hay pendientes.

const INTERVALO_PASOS = 10000;
let qrIglesia = { token: null, imagen: '' };
let pasosDibujados = '';
let temporizadorPasos = null;
let aprobandoTodas = false;
let pendientesVistos = null;

function abrirInscripcion() {
    document.getElementById('modalInscripcion').classList.add('show');
}

async function cargarPrimerosPasos() {
    const boton = document.getElementById('fabInscripcion');
    if (!boton) return;
    clearTimeout(temporizadorPasos);
    await esperarConfig();
    // Para el super administrador, es la inscripción de la iglesia que tiene elegida
    // El encargado de una central, dentro de una filial, también la maneja (aunque entre como monitor)
    if (!['admin', 'superadmin'].includes(localStorage.getItem('usuarioRol')) && !(APP_CONFIG && APP_CONFIG.enFilial)) {
        boton.hidden = true;
        pasosDibujados = '';
        return;
    }

    try {
        await esperarConfig();
        const r = await fetch(`${API_URL}/inscripciones`, {
            headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
        });
        if (r.status === 401) return;
        if (!r.ok) throw new Error('No se pudieron cargar');
        const datos = await r.json();
        inscripcionesPendientes = datos.pendientes;
        tokenInscripcion = datos.token;
        if (datos.token && qrIglesia.token !== datos.token) await cargarQrIglesia(datos.token);
        dibujarPrimerosPasos(datos);
    } catch (e) {
        console.error('❌ Error cargando primeros pasos:', e);
    }

    // Mientras se mira el Inicio, las inscripciones nuevas aparecen solas
    clearTimeout(temporizadorPasos);
    temporizadorPasos = setTimeout(revisarPrimerosPasos, INTERVALO_PASOS);
}

function revisarPrimerosPasos() {
    const inicio = document.getElementById('inicio');
    if (!localStorage.getItem('token')) return;
    if (!document.hidden && inicio && inicio.style.display !== 'none') return cargarPrimerosPasos();
    temporizadorPasos = setTimeout(revisarPrimerosPasos, INTERVALO_PASOS);
}

async function cargarQrIglesia(token) {
    const r = await fetch(`${API_URL}/inscripciones/qr?origen=${encodeURIComponent(location.origin)}`, {
        headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    });
    if (!r.ok) throw new Error('No se pudo generar el QR');
    qrIglesia = { token, imagen: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(await r.text()) };
}

function dibujarPrimerosPasos(datos) {
    // Sin cambios no se redibuja, para no mover la lista mientras se la revisa
    const firma = JSON.stringify([APP_CONFIG.nombre, datos.token, datos.integrantes === 0, datos.pendientes]);
    if (firma === pasosDibujados) return;
    pasosDibujados = firma;

    const boton = document.getElementById('fabInscripcion');
    const pendientes = datos.pendientes;
    const vacia = datos.integrantes === 0;
    // Sin enlace, solo el super administrador puede habilitarlo
    const esSuper = localStorage.getItem('usuarioRol') === 'superadmin';
    const puedeHabilitar = (esSuper || APP_CONFIG.enFilial) && !datos.token;
    const hayAlgo = !!datos.token || puedeHabilitar || pendientes.length > 0;
    boton.hidden = !hayAlgo;
    if (!hayAlgo) cerrarModal('modalInscripcion');
    // Con el registro vacío el botón lleva su texto, para que se note por dónde empezar
    boton.classList.toggle('fab-nuevo', vacia && !!datos.token);
    boton.classList.toggle('con-pendientes', pendientes.length > 0);
    const contador = document.getElementById('fabContador');
    contador.hidden = pendientes.length === 0;
    contador.textContent = pendientes.length;
    boton.setAttribute('aria-label', pendientes.length
        ? `Inscripción de integrantes, ${pendientes.length} para aprobar`
        : 'Inscripción de integrantes');
    if (pendientesVistos !== null && pendientes.length > pendientesVistos
        && !document.getElementById('modalInscripcion').classList.contains('show')) {
        mostrarToast('Hay una inscripción nueva para aprobar', 'info');
    }
    pendientesVistos = pendientes.length;

    const titulo = vacia && !esSuper ? 'Primeros pasos' : 'Inscripción de integrantes';
    // Como puede cambiar de iglesia, al super administrador se le dice cuál es
    document.getElementById('pasosTitulo').textContent = esSuper ? `${titulo} · ${APP_CONFIG.nombre}` : titulo;
    const texto = document.getElementById('pasosTexto');
    if (puedeHabilitar) {
        texto.textContent = 'Esta iglesia todavía no tiene habilitada la inscripción por enlace.';
    } else if (esSuper) {
        texto.textContent = 'Para sumar integrantes a esta iglesia, compartí el enlace o mostrá el QR.';
    } else {
        texto.textContent = vacia
            ? 'Para armar el registro, compartí el enlace con los integrantes de tu iglesia o mostrales el QR. Cada uno carga sus datos y vos los aprobás acá.'
            : 'Para sumar integrantes, compartí el enlace o mostrá el QR.';
    }
    texto.hidden = !datos.token && !puedeHabilitar;
    document.getElementById('pasosHabilitar').hidden = !puedeHabilitar;

    document.getElementById('pasosEnlace').hidden = !datos.token;
    if (datos.token) {
        document.getElementById('pasosQrImagen').src = qrIglesia.imagen;
        const mensaje = `Para anotarse en el registro de asistencia de ${APP_CONFIG.nombre}, complete sus datos en este enlace: ${enlaceDeInscripcion(datos.token)}`;
        document.getElementById('pasosWhatsapp').href = `https://wa.me/?text=${encodeURIComponent(mensaje)}`;
    }

    document.getElementById('pasosPendientes').hidden = pendientes.length === 0;
    document.getElementById('pasosPendientesTitulo').textContent = `Para aprobar (${pendientes.length})`;
    const todas = document.getElementById('pasosAprobarTodas');
    todas.hidden = pendientes.length < 2;
    todas.textContent = `Aprobar los ${pendientes.length}`;

    document.getElementById('pasosLista').innerHTML = pendientes.map(i => `
        <div class="pasos-fila">
            <div class="pasos-datos">
                <b>${escaparHtml(i.nombre)}</b>
                <span>${[grupoInfo(i.grupo).nombre, i.seccion].filter(Boolean).map(escaparHtml).join(' · ')}</span>
                <span>${[i.dni && `DNI ${formatearDni(i.dni)}`, i.telefono && `Tel. ${i.telefono}`, i.rindio && textoRindio(i.rindio), i.fecha_nacimiento && `Nac. ${formatearFechaNacimiento(i.fecha_nacimiento)}`].filter(Boolean).map(escaparHtml).join(' · ')}</span>
            </div>
            <div class="pasos-acciones">
                <button type="button" class="btn btn-sm btn-secondary" onclick="rechazarInscripcion(${i.id})">Rechazar</button>
                <button type="button" class="btn btn-sm btn-primary" onclick="aprobarInscripcion(${i.id})">Aprobar</button>
            </div>
        </div>`).join('');
}

async function habilitarEnlaceDesdeInicio() {
    // Solo se ofrece sin enlace: generar sobre uno activo lo dejaría sin efecto
    if (tokenInscripcion) return;
    const boton = document.getElementById('pasosHabilitar');
    boton.disabled = true;
    try {
        const ruta = APP_CONFIG.enFilial && localStorage.getItem('usuarioRol') !== 'superadmin' ? '/inscripciones/habilitar' : `/iglesias/${APP_CONFIG.id}/enlace-inscripcion`;
        const r = await fetch(`${API_URL}${ruta}`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'No se pudo habilitar el enlace');
        mostrarToast('Enlace habilitado', 'success');
        await cargarPrimerosPasos();
    } catch (e) {
        mostrarToast(e.message, 'error');
    }
    boton.disabled = false;
}

async function aprobarTodasInscripciones() {
    // Solo las que estaban a la vista al tocar el botón
    const ids = inscripcionesPendientes.map(i => i.id);
    if (aprobandoTodas || ids.length === 0) return;
    const ok = await confirmar({
        titulo: 'Aprobar inscripciones',
        mensaje: `Los ${ids.length} integrantes de la lista se van a sumar al registro. ¿Ya lo revisaste?`,
        confirmar: `Aprobar los ${ids.length}`
    });
    if (!ok) return;

    aprobandoTodas = true;
    try {
        const r = await fetch(`${API_URL}/inscripciones/aprobar-varias`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('token')}` },
            body: JSON.stringify({ ids })
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'No se pudo completar la acción');
        mostrarToast(data.aprobadas === 1 ? 'Se incorporó 1 integrante' : `Se incorporaron ${data.aprobadas} integrantes`, 'success');
    } catch (e) {
        mostrarToast(e.message, 'error');
    }
    aprobandoTodas = false;
    refrescarInscripciones();
}

// Pantalla completa, para mostrarlo en el ensayo
function verQrIglesia() {
    if (!qrIglesia.token) return;
    document.getElementById('qrImagen').src = qrIglesia.imagen;
    document.getElementById('qrNombre').textContent = APP_CONFIG.nombre;
    document.getElementById('qrInstruccion').textContent = 'Escanee el código con la cámara de su teléfono para anotarse en el registro';
    document.getElementById('qrEnlace').textContent = enlaceDeInscripcion(qrIglesia.token);
    document.getElementById('modalQr').classList.add('show');
}

// ---------- Enlace de cada iglesia (super administrador) ----------

async function generarEnlaceInscripcion(iglesiaId) {
    const iglesia = iglesiasCargadas.find(i => i.id === iglesiaId);
    if (!iglesia) return;
    if (iglesia.enlaceInscripcion &&
        !confirm(`Se generará un enlace nuevo para ${iglesia.nombre} y el anterior dejará de funcionar. ¿Continuar?`)) return;

    try {
        const r = await fetch(`${API_URL}/iglesias/${iglesiaId}/enlace-inscripcion`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'No se pudo generar el enlace');
        await cargarIglesias();
        copiar(enlaceDeInscripcion(data.token));
    } catch (e) {
        mostrarToast(e.message, 'error');
    }
}

function copiarEnlaceDeIglesia(iglesiaId) {
    const iglesia = iglesiasCargadas.find(i => i.id === iglesiaId);
    if (iglesia && iglesia.enlaceInscripcion) copiar(enlaceDeInscripcion(iglesia.enlaceInscripcion));
}

async function desactivarEnlaceInscripcion(iglesiaId) {
    const iglesia = iglesiasCargadas.find(i => i.id === iglesiaId);
    if (!iglesia || !confirm(`¿Desactivar el enlace de inscripción de ${iglesia.nombre}? Dejará de funcionar.`)) return;

    try {
        const r = await fetch(`${API_URL}/iglesias/${iglesiaId}/enlace-inscripcion`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
        });
        if (!r.ok) throw new Error('No se pudo desactivar el enlace');
        mostrarToast('Enlace desactivado', 'success');
        cargarIglesias();
    } catch (e) {
        mostrarToast(e.message, 'error');
    }
}

console.log('✅ inscripciones.js CARGADO');
