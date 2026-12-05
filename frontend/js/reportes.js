console.log('✅ reportes.js CARGANDO - VERSIÓN FUNCIONAL');

var grupoReporte = 'orquesta';
var datosReporte = [];
var semanaMostrada = new Date(); // Semana actual por defecto
var tipoEventoActual = 'santo_culto'; // Track current event type

// Días de culto: 2 (martes), 6 (sábado), 0 (domingo)

// Cuando se consulta otra iglesia, todas las lecturas llevan su id
function paramIglesia(primero = false) {
    if (!iglesiaConsultada) return '';
    return `${primero ? '?' : '&'}iglesia_id=${iglesiaConsultada.id}`;
}

// Aviso de que lo que se ve es de otra iglesia (y no se puede modificar)
function mostrarAvisoOtraIglesia() {
    const aviso = document.getElementById('avisoOtraIglesia');
    if (!aviso) return;
    aviso.hidden = !iglesiaConsultada;
    if (iglesiaConsultada) {
        aviso.querySelector('.aviso-iglesia-nombre').textContent = iglesiaConsultada.nombre;
    }
}

// ===== CARGAR CONTEOS DEL GRUPO =====
window.cargarReporteGrupo = function(grupo) {
    console.log('🔵 cargarReporteGrupo:', grupo);

    grupoReporte = grupo;

    // Los grupos son los de la iglesia que se está mirando
    const gruposVisibles = iglesiaConsultada ? iglesiaConsultada.grupos : APP_CONFIG.grupos;
    mostrarAvisoOtraIglesia();

    // Con más de un grupo: botonera Orquesta | Coro y subtítulo con el elegido
    renderSelectorGrupo('selectorGrupoReportes', grupoReporte, g => {
        // Al pasar entre un ministerio y orquesta o coro cambia el tipo de evento
        if (esMinisterio(g)) tipoEventoActual = 'reunion';
        else if (tipoEventoActual === 'reunion') tipoEventoActual = 'santo_culto';
        cargarReporteGrupo(g);
        const detalle = document.getElementById('vistaDetalle');
        if (detalle && detalle.style.display !== 'none') abrirReporteEvento(tipoEventoActual);
    }, gruposVisibles);
    // Un ministerio solo tiene reuniones
    const ministerio = esMinisterio(grupoReporte);
    const visibles = {
        tarjetaCulto: !ministerio,
        tarjetaEnsayo: !ministerio,
        tarjetaBautismo: !ministerio && registraBautismos(),
        tarjetaReunion: ministerio
    };
    Object.entries(visibles).forEach(([id, visible]) => {
        const tarjeta = document.getElementById(id);
        if (tarjeta) tarjeta.hidden = !visible;
    });

    const sub = document.getElementById('reportesSubtitulo');
    if (sub) sub.textContent = hayVariosGrupos(gruposVisibles) ? `Análisis de asistencia · ${grupoInfo(grupoReporte).nombre}` : 'Análisis de asistencia';

    const token = localStorage.getItem('token');
    if (!token) {
        console.error('❌ Sin token');
        return;
    }

    console.log('📡 Fetch conteos:', grupo);

    fetch(`/api/reportes/conteos/${grupo}${paramIglesia(true)}`, {
        headers: {'Authorization': `Bearer ${token}`}
    })
    .then(r => r.json())
    .then(d => {
        console.log('📊 Conteos recibidos:', d);
        
        const el1 = document.getElementById('countSantoCulto');
        const el2 = document.getElementById('countEnsayo');
        const el3 = document.getElementById('countBautismo');
        
        if (el1) el1.textContent = d.santo_culto || 0;
        if (el2) el2.textContent = d.ensayo || 0;
        if (el3) el3.textContent = d.bautismo || 0;
        const el4 = document.getElementById('countReunion');
        if (el4) el4.textContent = d.reunion || 0;
        
        console.log('✅ Conteos mostrados');
    })
    .catch(e => console.error('❌ Error conteos:', e));
};

// ===== ABRIR EVENTO =====
window.abrirReporteEvento = function(tipo) {
    console.log('🟢 abrirReporteEvento:', tipo);

    tipoEventoActual = tipo;

    const nombres = {
        'santo_culto': 'Santo Culto',
        'ensayo': 'Ensayos',
        'bautismo': 'Bautismo',
        'reunion': 'Reuniones'
    };
    
    const vT = document.getElementById('vistaTarjetas');
    const vD = document.getElementById('vistaDetalle');
    
    if (vT) vT.style.display = 'none';
    if (vD) vD.style.display = 'block';
    
    const tit = document.getElementById('detalleEventoTitulo');
    if (tit) tit.textContent = nombres[tipo] || tipo;

    mostrarSemanaEnCabecera();

    // Cargar datos
    const token = localStorage.getItem('token');
    if (!token) {
        console.error('❌ Sin token');
        return;
    }
    
    // Notas de los eventos ("Santa Cena"...) para mostrarlas bajo cada fecha
    fetch(`/api/reportes/fechas/${grupoReporte}${paramIglesia(true)}`, { headers: { 'Authorization': `Bearer ${token}` } })
        .then(r => r.ok ? r.json() : {})
        .then(d => {
            window.descripcionesReporte = (d && d.descripciones) || {};
            // Solo llega para el super administrador
            window.cargasReporte = (d && d.cargas) || null;
            if (window.actualizarHeaderTabla) window.actualizarHeaderTabla();
        })
        .catch(() => { window.descripcionesReporte = {}; });

    const url = `/api/reportes/evento/${grupoReporte}?tipo_evento=${tipo}${paramIglesia()}`;
    console.log('📡 Fetch evento:', url);

    fetch(url, {
        headers: {'Authorization': `Bearer ${token}`}
    })
    .then(r => {
        if (!r.ok) {
            console.error('❌ Response no OK:', r.status, r.statusText);
            throw new Error(`Error HTTP ${r.status}`);
        }
        return r.json();
    })
    .then(d => {
        console.log('✅ Datos recibidos:', d ? d.length : 0, 'registros');

        if (!d || !Array.isArray(d)) {
            console.error('❌ Datos inválidos:', d);
            mostrarMensajeTabla('Error al cargar datos');
            return;
        }

        datosReporte = d;
        aplicarFiltrosDetalle();
        console.log('✅ Tabla renderizada');
    })
    .catch(e => {
        console.error('❌ Error evento:', e);
        mostrarMensajeTabla('Error: ' + e.message);
    });
};

// Reemplaza el cuerpo de la tabla (todo salvo la cabecera)
function pintarTabla(html) {
    const tabla = document.getElementById('tablaDetalle');
    if (!tabla) return;
    tabla.querySelectorAll('tbody, tfoot').forEach(e => e.remove());
    tabla.insertAdjacentHTML('beforeend', html);
}

function mostrarMensajeTabla(msg) {
    if (window.actualizarHeaderTabla) window.actualizarHeaderTabla();
    pintarTabla(`<tbody><tr><td colspan="10" class="tabla-vacia">${msg}</td></tr></tbody>`);
}

// ===== ELIMINAR UN EVENTO COMPLETO =====
window.eliminarEvento = async function(fecha) {
    const nombres = { santo_culto: 'Santo Culto', ensayo: 'Ensayo', bautismo: 'Bautismo', reunion: 'Reunión' };
    const registros = datosReporte.filter(d => d.fecha && d.fecha.split('T')[0] === fecha).length;
    const [y, m, d] = fecha.split('-');

    const ok = await confirmar({
        titulo: 'Eliminar evento',
        mensaje: `¿Eliminar el ${nombres[tipoEventoActual] || tipoEventoActual} del ${d}/${m}/${y}?\n\nSe borrarán ${registros} registros de asistencia. Esta acción no se puede deshacer.`,
        confirmar: 'Eliminar',
        peligroso: true
    });
    if (!ok) return;

    try {
        const token = localStorage.getItem('token');
        const r = await fetch(`/api/asistencia/evento/${grupoReporte}/${fecha}/${tipoEventoActual}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error || `Error HTTP ${r.status}`);

        mostrarToast(`Evento eliminado (${data.eliminados} registros)`, 'success');
        abrirReporteEvento(tipoEventoActual);
        cargarReporteGrupo(grupoReporte);
    } catch (e) {
        console.error('❌ Error eliminando evento:', e);
        mostrarError('No se pudo eliminar el evento');
    }
};

// ===== EDITAR LA ASISTENCIA DE UNA FECHA =====
// Abre la misma pantalla de "Registrar asistencia", con lo que ya estaba
// cargado en esa fecha; al guardar o tocar Atrás se vuelve a Reportes.
window.editarAsistenciaFecha = function(fecha) {
    const descripcion = ((window.descripcionesReporte || {})[tipoEventoActual] || {})[fecha] || '';
    editarAsistenciaGuardada(grupoReporte, tipoEventoActual, fecha, descripcion);
};

// ===== DESCARGAR EXCEL / PDF DE LA SEMANA MOSTRADA =====
let descargando = false;

// ===== ELEGIR LAS SEMANAS A DESCARGAR =====
// La ventana lista las semanas (lunes a domingo) con asistencia registrada, más la
// que se está viendo; esa viene marcada. Sirve para toda la planilla o para un integrante.
let descargaIntegrante = null;

function semanasParaDescargar() {
    const semanas = new Map(); // lunes (ISO) -> { lunes, domingo, fechas }
    const agregar = fecha => {
        const s = window.calcularSemana(new Date(fecha + 'T12:00:00'));
        const clave = window.fechaLocalISO(s.lunes);
        if (!semanas.has(clave)) semanas.set(clave, { clave, semana: s, fechas: [] });
        return semanas.get(clave);
    };
    fechasConRegistros().forEach(f => agregar(f).fechas.push(f));
    const mostrada = window.calcularSemana(semanaMostrada);
    agregar(window.fechaLocalISO(mostrada.lunes));
    return { lista: [...semanas.values()].sort((a, b) => b.clave.localeCompare(a.clave)), claveMostrada: window.fechaLocalISO(mostrada.lunes) };
}

window.abrirDescarga = function(miembroId = null, nombre = '') {
    descargaIntegrante = miembroId;
    document.getElementById('descargaIntegranteNombre').textContent = miembroId ? nombre : 'Todo el reporte';
    document.getElementById('descargaIntegranteAyuda').textContent = miembroId
        ? 'Solo la asistencia de este integrante.'
        : 'Todos los integrantes, con secciones y totales.';

    const { lista, claveMostrada } = semanasParaDescargar();
    document.getElementById('descargaSemanas').innerHTML = lista.map(s => `
        <label class="descarga-semana">
            <input type="checkbox" value="${s.clave}" ${s.clave === claveMostrada ? 'checked' : ''}>
            <span class="descarga-semana-rango">${window.formatearRangoSemana(s.semana)}</span>
            <span class="descarga-semana-n">${s.fechas.length ? `${s.fechas.length} fecha${s.fechas.length === 1 ? '' : 's'}` : 'sin registros'}${s.clave === claveMostrada ? ' · la que estás viendo' : ''}</span>
        </label>`).join('');
    document.getElementById('modalDescargaIntegrante').classList.add('show');
};

window.abrirDescargaIntegrante = function(boton) {
    window.abrirDescarga(boton.dataset.id, boton.dataset.nombre);
};

window.marcarSemanasDescarga = function(marcar) {
    document.querySelectorAll('#descargaSemanas input').forEach(c => { c.checked = marcar; });
};

// Fechas de las semanas marcadas: las que tienen asistencia y, en el culto, también los días de culto
function fechasDeSemanasElegidas() {
    const registradas = fechasConRegistros();
    const fechas = new Set();
    document.querySelectorAll('#descargaSemanas input:checked').forEach(c => {
        const lunes = new Date(c.value + 'T12:00:00');
        for (let i = 0; i < 7; i++) {
            const d = new Date(lunes);
            d.setDate(lunes.getDate() + i);
            const iso = window.fechaLocalISO(d);
            if (registradas.has(iso) || (tipoEventoActual === 'santo_culto' && diasCultoActivos().includes(d.getDay()))) fechas.add(iso);
        }
    });
    return [...fechas].sort();
}

window.descargarReporte = async function(formato) {
    if (descargando) return;
    const miembroId = descargaIntegrante;
    const fechas = fechasDeSemanasElegidas();
    if (fechas.length === 0) {
        mostrarToast('Elegí al menos una semana con asistencia registrada', 'error');
        return;
    }
    const botones = document.querySelectorAll('#modalDescargaIntegrante .btn');
    descargando = true;
    botones.forEach(b => { b.disabled = true; });

    try {
        const token = localStorage.getItem('token');
        const url = `/api/exportar/${grupoReporte}?tipo_evento=${tipoEventoActual}&fechas=${fechas.join(',')}&formato=${formato}${miembroId ? `&miembro=${encodeURIComponent(miembroId)}` : ''}${paramIglesia()}`;
        const r = await fetch(url, { headers: { 'Authorization': `Bearer ${token}` } });
        if (!r.ok) {
            const data = await r.json().catch(() => ({}));
            throw new Error(data.error || `Error HTTP ${r.status}`);
        }

        // El nombre del archivo lo decide el servidor
        const disposicion = r.headers.get('Content-Disposition') || '';
        const nombre = (disposicion.match(/filename="([^"]+)"/) || [])[1] || `asistencia.${formato}`;
        const blob = await r.blob();
        const enlace = document.createElement('a');
        enlace.href = URL.createObjectURL(blob);
        enlace.download = nombre;
        document.body.appendChild(enlace);
        enlace.click();
        enlace.remove();
        setTimeout(() => URL.revokeObjectURL(enlace.href), 10000);
        cerrarModal('modalDescargaIntegrante');
        mostrarToast(`${formato === 'pdf' ? 'PDF' : 'Excel'} descargado`, 'success');
    } catch (e) {
        console.error('❌ Error descargando:', e);
        mostrarError('No se pudo generar el archivo');
    } finally {
        descargando = false;
        botones.forEach(b => { b.disabled = false; });
    }
};

// ===== VOLVER =====
window.volverATarjetas = function() {
    console.log('🔙 Volver a tarjetas');
    
    const vT = document.getElementById('vistaTarjetas');
    const vD = document.getElementById('vistaDetalle');
    
    if (vT) vT.style.display = 'block';
    if (vD) vD.style.display = 'none';
    
    window.limpiarFiltrosDetalle();
};

// ===== FILTROS =====
window.aplicarFiltrosDetalle = function() {
    console.log('🔍 Aplicar filtros por semana');

    const estado = document.getElementById('filtroEstado');

    if (!estado) {
        console.error('❌ No existen elementos de filtro');
        return;
    }

    const fechasCulto = window.obtenerFechasCultoDeSemana();

    // Las filas son todos los integrantes (el LEFT JOIN los trae aunque no
    // tengan registros); las celdas se llenan con los registros de la semana.
    const integrantes = [];
    const vistos = new Set();
    datosReporte.forEach(d => {
        if (vistos.has(d.id)) return;
        vistos.add(d.id);
        integrantes.push({ id: d.id, nombre: d.nombre, apellido: d.apellido, seccion: d.seccion, rindio: d.rindio });
    });

    const registrosSemana = datosReporte.filter(i => i.fecha && fechasCulto.includes(i.fecha.split('T')[0]));

    // El filtro por estado sí reduce filas: "mostrame los ausentes"
    let filas = integrantes;
    if (estado.value) {
        const cumple = r =>
            estado.value === 'true'      ? (r.presente && !r.justified) :
            estado.value === 'false'     ? (!r.presente && !r.justified) :
            estado.value === 'justified' ? r.justified : true;
        const idsQueCumplen = new Set(registrosSemana.filter(cumple).map(r => r.id));
        filas = integrantes.filter(m => idsQueCumplen.has(m.id));
    }

    // Búsqueda por nombre o sección, sin distinguir mayúsculas ni acentos
    const busqueda = document.getElementById('filtroBusqueda');
    const texto = busqueda ? normalizar(busqueda.value) : '';
    if (texto) {
        filas = filas.filter(m => normalizar(`${m.nombre} ${m.apellido || ''} ${m.seccion || ''}`).includes(texto));
    }

    console.log('📅 Semana:', fechasCulto, '| filas:', filas.length, '| registros:', registrosSemana.length);

    if (filas.length === 0) {
        mostrarMensajeTabla(
            texto ? 'Ningún integrante coincide con la búsqueda'
            : estado.value ? 'Nadie con ese estado esta semana'
            : 'No hay integrantes cargados'
        );
        return;
    }

    pintarTabla(window.generarTablaHorizontal({
        filas,
        registros: registrosSemana,
        integrantes,
        busqueda: !!texto
    }));
};

window.limpiarFiltrosDetalle = function() {
    console.log('🧹 Limpiar filtros');

    const estado = document.getElementById('filtroEstado');
    const busqueda = document.getElementById('filtroBusqueda');

    if (estado) estado.value = '';
    if (busqueda) busqueda.value = '';

    aplicarFiltrosDetalle();
};

// "Rodríguez" y "rodriguez" deben coincidir
function normalizar(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
}

// ===== NAVEGACIÓN DE SEMANAS =====

// "YYYY-MM-DD" en hora local. toISOString() pasa a UTC y de noche
// (Argentina es UTC-3) ya cae en el día siguiente.
window.fechaLocalISO = function(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
};

window.calcularSemana = function(fecha) {
    // Calcula lunes-domingo de la semana. Se fija al mediodía para que
    // ningún cambio de horario mueva el día.
    const d = new Date(fecha);
    d.setHours(12, 0, 0, 0);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1); // Lunes
    const lunes = new Date(d.setDate(diff));
    const domingo = new Date(lunes);
    domingo.setDate(lunes.getDate() + 6);

    return { lunes, domingo };
};

window.formatearRangoSemana = function(semana) {
    const opciones = { month: 'short', day: 'numeric' };
    const lunesStr = semana.lunes.toLocaleDateString('es-ES', opciones);
    const domingoStr = semana.domingo.toLocaleDateString('es-ES', opciones);
    return `${lunesStr} - ${domingoStr}`;
};

window.irASemanaAnterior = function() {
    semanaMostrada.setDate(semanaMostrada.getDate() - 7);
    actualizarVisibleSemana();
};

window.irASemanaProxima = function() {
    semanaMostrada.setDate(semanaMostrada.getDate() + 7);
    actualizarVisibleSemana();
};

window.irAEstaSemana = function() {
    semanaMostrada = new Date();
    actualizarVisibleSemana();
}

// "Esta semana", "Semana pasada", "Semana próxima" o, más lejos, "Semana seleccionada"
function etiquetaSemana(semana) {
    const lunesActual = window.calcularSemana(new Date()).lunes;
    const diferenciaSemanas = Math.round((semana.lunes - lunesActual) / (7 * 24 * 60 * 60 * 1000));
    if (diferenciaSemanas === 0) return 'Esta semana';
    if (diferenciaSemanas === -1) return 'Semana pasada';
    if (diferenciaSemanas === 1) return 'Semana próxima';
    return 'Semana seleccionada';
}

// Etiqueta y rango de fechas de la semana mostrada (se usa al abrir y al navegar)
function mostrarSemanaEnCabecera() {
    const semana = window.calcularSemana(semanaMostrada);
    const labelEl = document.getElementById('labelSemana');
    const fechasEl = document.getElementById('fechasSemana');
    if (labelEl) labelEl.textContent = etiquetaSemana(semana);
    if (fechasEl) fechasEl.textContent = window.formatearRangoSemana(semana);
}

window.actualizarVisibleSemana = function() {
    mostrarSemanaEnCabecera();
    console.log('📅 Nueva semana:', semanaMostrada);

    // ACTUALIZAR HEADER Y FILTRO
    if (window.actualizarHeaderTabla) window.actualizarHeaderTabla();
    aplicarFiltrosDetalle();
};

// Fechas que ya tienen asistencia cargada, según lo que trajo el reporte
function fechasConRegistros() {
    return new Set((window.datosReporte || []).filter(d => d.fecha).map(d => d.fecha.split('T')[0]));
}

window.obtenerFechasCultoDeSemana = function() {
    const semana = window.calcularSemana(semanaMostrada);
    const fechas = [];

    for (let i = 0; i < 7; i++) {
        const fecha = new Date(semana.lunes);
        fecha.setDate(semana.lunes.getDate() + i);
        const diaSemana = fecha.getDay();

        // Si es santo_culto, solo los días de culto de la iglesia; si es
        // ensayo o bautismo, todos los días
        if (tipoEventoActual === 'santo_culto') {
            const iso = window.fechaLocalISO(fecha);
            // Un día que dejó de ser de culto pero tiene asistencia cargada
            // se sigue mostrando: si no, esos registros desaparecerían
            if (diasCultoActivos().includes(diaSemana) || fechasConRegistros().has(iso)) {
                fechas.push(iso);
            }
        } else {
            // Todos los días para ensayo y bautismo
            fechas.push(window.fechaLocalISO(fecha));
        }
    }

    return fechas;
};

// ===== OBTENER DÍA DEL CULTO =====
window.obtenerDiaCulto = function(fechaStr) {
    if (!fechaStr) return '-';

    const fechaParts = fechaStr.split('T')[0];
    const fecha = new Date(fechaParts);
    const diaSemana = fecha.getDay();

    const nombreDia = NOMBRES_DIA[diaSemana] || '-';
    const opciones = { day: 'numeric', month: 'short' };
    const fechaFormato = fecha.toLocaleDateString('es-ES', opciones);

    return `${nombreDia} ${fechaFormato}`;
};
