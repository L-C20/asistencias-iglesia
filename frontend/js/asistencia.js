// Variables globales
var miembrosActuales = [];
var grupoActual = null;
var asistenciasParaGuardar = {};
var tipoEventoAsistencia = null;
var fechaEventoActual = null;
var descripcionEvento = '';
// Verdadero cuando la pantalla se abrió desde Reportes para corregir una fecha
var editandoDesdeReportes = false;

console.log('🚀 asistencia-v12.js iniciando');

// ===== IR A ASISTENCIA =====
async function irAAsistencia(grupo) {
    if (!APP_CONFIG.grupos.some(g => g.id === grupo)) {
        mostrarError('Grupo inválido');
        return;
    }
    grupoActual = grupo;
    editandoDesdeReportes = false;

    const modal = document.getElementById('modalConfigurarEvento');
    if (!modal) {
        mostrarError('Error: Modal no encontrado');
        return;
    }

    document.getElementById('formConfigurarEvento').reset();
    mostrarTiposDeEvento(grupo);
    aplicarTemaGrupo(modal, grupo);
    modal.classList.add('show');

    // Qué fechas ya tienen asistencia cargada (para marcarlas en los botones) y sus notas
    fechasConDatos = {};
    try {
        const r = await fetch(`${API_URL}/reportes/fechas/${grupo}`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (r.ok) fechasConDatos = await r.json();
    } catch (e) { /* sin esto los botones igual funcionan */ }
    renderOpcionesFecha();
}

// Un ministerio toma asistencia en reuniones; orquesta y coro, en cultos,
// ensayos y bautismos (estos solo si la iglesia los registra)
function mostrarTiposDeEvento(grupo) {
    const ministerio = esMinisterio(grupo);
    document.querySelectorAll('input[name="tipoEvento"]').forEach(radio => {
        const opcion = radio.closest('.radio-option');
        const esReunion = radio.value === 'reunion';
        opcion.hidden = esReunion !== ministerio || (radio.value === 'bautismo' && !APP_CONFIG.bautismos);
    });
    document.querySelector(`input[name="tipoEvento"][value="${ministerio ? 'reunion' : 'santo_culto'}"]`).checked = true;
}

// Nota ya guardada (o en borrador) para un evento y fecha
function descripcionGuardada(tipo, fecha) {
    const guardada = ((fechasConDatos.descripciones || {})[tipo] || {})[fecha];
    if (guardada) return guardada;
    const borrador = leerBorradorDe(grupoActual, tipo, fecha);
    return (borrador && borrador._descripcion) || '';
}

// El campo "Evento" es para ocasiones especiales del culto; en ensayos y
// bautismos no hay nada que anotar, así que no se muestra
const TIPOS_SIN_NOTA = ['bautismo', 'ensayo', 'reunion'];

// El campo "Evento" del modal sigue a la fecha elegida
function actualizarDescripcionModal() {
    const input = document.getElementById('descripcionEventoModal');
    if (!input) return;
    const tipo = document.querySelector('input[name="tipoEvento"]:checked')?.value || 'santo_culto';
    const bloque = document.getElementById('bloqueDescripcionEvento');
    if (bloque) bloque.hidden = TIPOS_SIN_NOTA.includes(tipo);
    const chip = document.querySelector('input[name="fechaChip"]:checked');
    const fecha = chip && chip.value ? chip.value : document.getElementById('fechaEventoModal')?.value;
    input.value = fecha ? descripcionGuardada(tipo, fecha) : '';
}

// ===== OPCIONES DE FECHA: BOTONES CON LOS ÚLTIMOS DÍAS =====
let fechasConDatos = {};
const ABREV_DIA = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function fechaISOLocal(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Para culto: los últimos 3 días de culto (hoy incluido si lo es). Para el resto: hoy y ayer.
function fechasSugeridas(tipo) {
    const hoy = new Date(); hoy.setHours(12, 0, 0, 0);
    const lista = [];
    if (tipo === 'santo_culto') {
        // Los días de culto los define cada iglesia
        const dias = diasCultoActivos();
        for (let i = 0; i < 21 && lista.length < 3; i++) {
            const d = new Date(hoy); d.setDate(hoy.getDate() - i);
            if (dias.includes(d.getDay())) lista.push(d);
        }
    } else {
        for (let i = 0; i < 2; i++) {
            const d = new Date(hoy); d.setDate(hoy.getDate() - i);
            lista.push(d);
        }
    }
    // Se muestran en orden cronológico (la más antigua primero)
    return lista.reverse();
}

function renderOpcionesFecha() {
    const cont = document.getElementById('opcionesFecha');
    const inputFecha = document.getElementById('fechaEventoModal');
    if (!cont || !inputFecha) return;

    const tipo = document.querySelector('input[name="tipoEvento"]:checked')?.value || 'santo_culto';
    const hoyISO = fechaISOLocal(new Date());
    const cargadas = new Set(fechasConDatos[tipo] || []);

    // Con más de un grupo, el modal dice para cuál se está registrando
    const subtituloModal = document.querySelector('#modalConfigurarEvento .modal-subtitle');
    if (subtituloModal) {
        subtituloModal.textContent = hayVariosGrupos()
            ? `${grupoInfo(grupoActual).nombre} · Selecciona el tipo de evento y la fecha`
            : 'Selecciona el tipo de evento y la fecha';
    }

    const bloqueOtra = document.getElementById('bloqueOtraFecha');
    const ocultarOtra = () => { if (bloqueOtra) bloqueOtra.hidden = true; inputFecha.value = ''; };
    // Aparece ya cargada con hoy: en el teléfono un calendario vacío se ve como un recuadro en blanco
    const mostrarOtra = () => {
        if (bloqueOtra) bloqueOtra.hidden = false;
        if (!inputFecha.value) inputFecha.value = hoyISO;
        inputFecha.focus();
        try { if (inputFecha.showPicker) inputFecha.showPicker(); } catch (e) { /* el navegador decide */ }
    };

    cont.innerHTML = '';
    ocultarOtra();
    let hayLeyenda = false;

    const sugeridas = fechasSugeridas(tipo);
    sugeridas.forEach((d, i) => {
        const iso = fechaISOLocal(d);
        const esMasReciente = i === sugeridas.length - 1;
        const ddmm = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
        const etiqueta = (iso === hoyISO ? 'Hoy · ' : '') + `${ABREV_DIA[d.getDay()]} ${ddmm}`;
        const tieneDatos = cargadas.has(iso);
        const tieneBorrador = hayBorrador(grupoActual, tipo, iso);
        hayLeyenda = hayLeyenda || tieneDatos || tieneBorrador;

        const chip = document.createElement('label');
        chip.className = 'chip-fecha' + (tieneDatos ? ' con-datos' : '') + (tieneBorrador ? ' con-borrador' : '');
        chip.innerHTML = `
            <input type="radio" name="fechaChip" value="${iso}" ${esMasReciente ? 'checked' : ''}>
            <span>${etiqueta}</span>
            ${tieneDatos ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>' : ''}
            ${tieneBorrador ? '<i class="chip-punto" aria-hidden="true"></i>' : ''}
        `;
        chip.title = [tieneDatos && 'Ya tiene asistencia guardada', tieneBorrador && 'Tenés asistencias sin guardar'].filter(Boolean).join(' · ');
        chip.querySelector('input').addEventListener('change', ocultarOtra);
        cont.appendChild(chip);
    });

    const otra = document.createElement('label');
    otra.className = 'chip-fecha chip-otra';
    otra.innerHTML = '<input type="radio" name="fechaChip" value=""><span>Otra fecha…</span>';
    otra.querySelector('input').addEventListener('change', mostrarOtra);
    cont.appendChild(otra);

    const leyenda = document.getElementById('leyendaFechas');
    if (leyenda) leyenda.hidden = !hayLeyenda;

    // Resaltado del elegido (respaldo para navegadores sin :has())
    const marcarActivo = () => cont.querySelectorAll('.chip-fecha').forEach(c => c.classList.toggle('activo', c.querySelector('input').checked));
    cont.querySelectorAll('input').forEach(i => i.addEventListener('change', () => { marcarActivo(); actualizarDescripcionModal(); }));
    inputFecha.onchange = actualizarDescripcionModal;
    marcarActivo();
    actualizarDescripcionModal();
}

// ===== GUARDAR CONFIGURACIÓN DEL EVENTO =====
function guardarConfiguracionEvento(e) {
    e.preventDefault();

    const tipoEvento = document.querySelector('input[name="tipoEvento"]:checked')?.value;
    const chip = document.querySelector('input[name="fechaChip"]:checked');
    const fecha = chip && chip.value ? chip.value : document.getElementById('fechaEventoModal')?.value;

    if (!tipoEvento || !fecha) {
        mostrarError('Elegí una fecha');
        return;
    }
    
    tipoEventoAsistencia = tipoEvento;
    fechaEventoActual = fecha;
    descripcionEvento = TIPOS_SIN_NOTA.includes(tipoEvento)
        ? ''
        : (document.getElementById('descripcionEventoModal')?.value || '').trim();
    
    // Cerrar modal de evento y cargar miembros
    cerrarModalEvento();
    
    // Pequeño delay para que se cierre el modal
    setTimeout(() => {
        cargarMiembrosParaAsistencia(grupoActual);
    }, 100);
}

// ===== EDITAR UNA FECHA YA REGISTRADA (desde Reportes) =====
function editarAsistenciaGuardada(grupo, tipoEvento, fecha, descripcion) {
    grupoActual = grupo;
    tipoEventoAsistencia = tipoEvento;
    fechaEventoActual = fecha;
    descripcionEvento = descripcion || '';
    editandoDesdeReportes = true;
    cargarMiembrosParaAsistencia(grupo);
}

// Atrás: a Reportes si se estaba corrigiendo una fecha; si no, a Inicio
function salirDeAsistencia() {
    const volverA = editandoDesdeReportes ? 'reportes' : 'inicio';
    editandoDesdeReportes = false;
    cambiarTab(volverA);
}

// ===== CARGAR MIEMBROS PARA ASISTENCIA =====
async function cargarMiembrosParaAsistencia(grupo) {
    try {
        console.log('📋 [cargarMiembrosParaAsistencia] Cargando para:', grupo);
        
        if (!API_URL || !token) {
            console.error('❌ Sin API_URL o token');
            mostrarError('Error: No autenticado');
            return;
        }
        
        const url = `${API_URL}/asistencia/miembros/${grupo}`;
        console.log('📡 Fetch a:', url);
        
        const response = await fetch(url, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        
        console.log('📊 Response status:', response.status);
        
        if (!response.ok) {
            throw new Error('Error al cargar miembros');
        }
        
        miembrosActuales = await response.json();
        console.log('✅ Miembros cargados:', miembrosActuales.length);

        // Cada evento arranca limpio: lo guardado en la base, y encima el borrador local si lo hay
        asistenciasParaGuardar = {};
        await cargarRegistrosExistentes(grupo);
        // Al corregir una fecha no se mezcla con borradores de un registro nuevo
        const borrador = editandoDesdeReportes ? null : leerBorrador();
        if (borrador) {
            const { _descripcion, ...marcas } = borrador;
            Object.assign(asistenciasParaGuardar, marcas);
            if (_descripcion && !descripcionEvento && !TIPOS_SIN_NOTA.includes(tipoEventoAsistencia)) descripcionEvento = _descripcion;
            mostrarToast('Se recuperó lo que habías marcado sin guardar', 'info');
        }

        mostrarEncabezadoEvento();
        renderizarListaAsistencia(grupo);
        cambiarTab('asistencia');
        
    } catch (error) {
        console.error('❌ Error:', error);
        mostrarError('Error al cargar miembros');
    }
}

// ===== BORRADOR LOCAL =====
// Lo marcado se guarda en el teléfono por evento y fecha, para retomar
// aunque se cierre la app sin tocar Guardar.
function claveBorrador(grupo = grupoActual, tipo = tipoEventoAsistencia, fecha = fechaEventoActual) {
    return `borrador-asistencia:${APP_CONFIG.id}:${grupo}:${tipo}:${fecha}`;
}

// Claves de versiones anteriores (sin iglesia, y antes sin grupo); se siguen
// leyendo para no perder lo que ya estaba marcado en los teléfonos
function clavesBorradorViejas(grupo, tipo, fecha) {
    const viejas = [`borrador-asistencia:${grupo}:${tipo}:${fecha}`];
    if (grupo === 'orquesta') viejas.push(`borrador-asistencia:${tipo}:${fecha}`);
    return viejas;
}

function leerBorradorDe(grupo, tipo, fecha) {
    try {
        let raw = localStorage.getItem(claveBorrador(grupo, tipo, fecha));
        for (const k of clavesBorradorViejas(grupo, tipo, fecha)) raw = raw || localStorage.getItem(k);
        const datos = raw ? JSON.parse(raw) : null;
        return datos && Object.keys(datos).length ? datos : null;
    } catch (e) { return null; }
}

function hayBorrador(grupo, tipo, fecha) {
    return !!leerBorradorDe(grupo, tipo, fecha);
}

function guardarBorrador() {
    if (editandoDesdeReportes) return;
    try {
        const marcados = Object.fromEntries(
            Object.entries(asistenciasParaGuardar).filter(([, a]) => a.presente === true || a.presente === false)
        );
        if (Object.keys(marcados).length) {
            if (descripcionEvento) marcados._descripcion = descripcionEvento;
            localStorage.setItem(claveBorrador(), JSON.stringify(marcados));
        } else borrarBorrador();
    } catch (e) { /* sin almacenamiento disponible: se sigue sin borrador */ }
}

function leerBorrador() {
    return leerBorradorDe(grupoActual, tipoEventoAsistencia, fechaEventoActual);
}

function borrarBorrador() {
    try {
        localStorage.removeItem(claveBorrador());
        clavesBorradorViejas(grupoActual, tipoEventoAsistencia, fechaEventoActual).forEach(k => localStorage.removeItem(k));
    } catch (e) { /* nada */ }
}

// ===== ENCABEZADO: QUÉ EVENTO Y QUÉ DÍA SE ESTÁ REGISTRANDO =====
function mostrarEncabezadoEvento() {
    aplicarTemaGrupo(document.getElementById('asistencia'), grupoActual);
    const nombres = { santo_culto: 'Santo Culto', ensayo: 'Ensayo', bautismo: 'Bautismo', reunion: 'Reunión' };
    const sobre = document.getElementById('sobretituloAsistencia');
    const titulo = document.getElementById('tituloAsistencia');
    const sub = document.getElementById('fechaAsistencia');
    if (sobre) sobre.textContent = `${editandoDesdeReportes ? 'Editando asistencia' : 'Registrando asistencia'} · ${grupoInfo(grupoActual).nombre}`;
    if (titulo) titulo.textContent = nombres[tipoEventoAsistencia] || 'Asistencia';
    if (sub && fechaEventoActual) {
        const f = new Date(fechaEventoActual + 'T00:00:00');
        const texto = f.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        sub.textContent = texto.charAt(0).toUpperCase() + texto.slice(1);
    }
    const nota = document.getElementById('descripcionAsistencia');
    if (nota) {
        nota.textContent = descripcionEvento;
        nota.hidden = !descripcionEvento;
    }
}

// ===== CARGAR REGISTROS EXISTENTES =====
async function cargarRegistrosExistentes(grupo) {
    try {
        const url = `${API_URL}/asistencia/${grupo}/${fechaEventoActual}/${tipoEventoAsistencia}`;
        console.log('📡 [cargarRegistrosExistentes] Fetch:', url);
        
        const response = await fetch(url, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        
        if (response.ok) {
            const registros = await response.json();
            console.log('✅ Registros existentes:', registros.length);
            
            // Guardar en objeto para acceso rápido
            registros.forEach(reg => {
                asistenciasParaGuardar[reg.miembro_id] = {
                    presente: reg.presente,
                    justificado: reg.justificado || false,
                    nota: reg.nota || ''
                };
            });
        }
    } catch (error) {
        console.error('⚠️ Error cargando registros existentes:', error);
        // No es crítico si no encuentra registros previos
    }
}

// ===== RENDERIZAR LISTA DE ASISTENCIA =====
function renderizarListaAsistencia(grupo) {
    console.log('🎨 [renderizarListaAsistencia] Grupo:', grupo);
    
    const container = document.getElementById('listaMiembrosAsistencia');
    if (!container) {
        console.error('❌ Contenedor listaMiembrosAsistencia no encontrado');
        return;
    }

    container.innerHTML = '';

    if (miembrosActuales.length === 0) {
        container.innerHTML = '<p class="lista-vacia">No hay integrantes en este grupo</p>';
        return;
    }

    // Agrupar por sección (instrumento o cuerda), en el orden del grupo
    const { grupos: porInstrumento, orden } = agruparPorSeccion(grupo, miembrosActuales);

    orden.forEach(instrumento => {
        const seccion = document.createElement('details');
        seccion.className = 'seccion-instrumento';

        const cabecera = document.createElement('summary');
        cabecera.className = 'seccion-cabecera';
        cabecera.innerHTML = `
            <svg class="seccion-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="9 18 15 12 9 6"></polyline>
            </svg>
            <span class="seccion-nombre">${instrumento}</span>
            <span class="seccion-contador"><b>0</b> / ${porInstrumento[instrumento].length}</span>
        `;

        const cuerpo = document.createElement('div');
        cuerpo.className = 'seccion-cuerpo';

        porInstrumento[instrumento].forEach(miembro => cuerpo.appendChild(crearFilaMiembro(miembro)));

        seccion.append(cabecera, cuerpo);
        container.appendChild(seccion);
        actualizarContadorSeccion(seccion);
    });

    console.log('✅ Lista renderizada con', miembrosActuales.length, 'miembros en', orden.length, 'secciones');
}

// Motivos frecuentes de una ausencia justificada; "Otro" abre el campo libre
const MOTIVOS_AJ = ['Enfermedad', 'Trabajo', 'Viaje', 'Estudio', 'Familiar'];

function crearFilaMiembro(miembro) {
        const registro = asistenciasParaGuardar[miembro.id] || { presente: null, justificado: false, nota: '' };

        const miembroDiv = document.createElement('div');
        miembroDiv.className = 'miembro-row';
        miembroDiv.id = `asistencia-${miembro.id}`;

        const esPresente = registro.presente === true && !registro.justificado;
        const esAusente = registro.presente === false && !registro.justificado;
        const esJustificado = !!registro.justificado;

        // Motivo ya cargado: si no es uno de los frecuentes, quedó escrito a mano
        const motivo = registro.nota || '';
        const motivoEscrito = motivo !== '' && !MOTIVOS_AJ.includes(motivo);
        const chipsMotivo = MOTIVOS_AJ.map(m => `
                    <button type="button" class="motivo-chip ${motivo === m ? 'activo' : ''}"
                        data-motivo="${m}" onclick="elegirMotivo(this, ${miembro.id})">${m}</button>`).join('') + `
                    <button type="button" class="motivo-chip ${motivoEscrito ? 'activo' : ''}"
                        data-motivo="otro" onclick="elegirMotivo(this, ${miembro.id})">Otro…</button>`;

        miembroDiv.innerHTML = `
            <div class="miembro-info">
                <div class="miembro-nombre">${miembro.nombre}</div>
            </div>
            <div class="miembro-switches">
                <label class="toggle-switch presente ${esPresente ? 'on' : ''}">
                    <input type="radio" name="asistencia-${miembro.id}" value="present"
                        onchange="cambiarAsistencia(this)" ${esPresente ? 'checked' : ''} />
                    <span class="toggle-icon">P</span>
                    <span class="toggle-label">Presente</span>
                </label>
                <label class="toggle-switch ausente ${esAusente ? 'on' : ''}">
                    <input type="radio" name="asistencia-${miembro.id}" value="absent"
                        onchange="cambiarAsistencia(this)" ${esAusente ? 'checked' : ''} />
                    <span class="toggle-icon">A</span>
                    <span class="toggle-label">Ausente</span>
                </label>
                <label class="toggle-switch justificado ${esJustificado ? 'on' : ''}">
                    <input type="radio" name="asistencia-${miembro.id}" value="justified"
                        onchange="cambiarAsistencia(this)" ${esJustificado ? 'checked' : ''} />
                    <span class="toggle-icon">AJ</span>
                    <span class="toggle-label">Justificado</span>
                </label>
            </div>
            <div class="motivo-aj" id="motivo-${miembro.id}" ${esJustificado ? '' : 'hidden'}>
                <span class="motivo-aj-titulo">Motivo</span>
                <div class="motivo-aj-chips">${chipsMotivo}</div>
                <input type="text" class="motivo-aj-texto" maxlength="80" placeholder="Escribí el motivo"
                    value="${escaparHtml(motivo)}" oninput="escribirMotivo(this, ${miembro.id})" ${motivoEscrito ? '' : 'hidden'}>
            </div>
        `;

        return miembroDiv;
}

// ===== MOTIVO DE LA AUSENCIA JUSTIFICADA =====
function elegirMotivo(boton, miembroId) {
    const bloque = boton.closest('.motivo-aj');
    const campo = bloque.querySelector('.motivo-aj-texto');
    const esOtro = boton.dataset.motivo === 'otro';
    const yaEstaba = boton.classList.contains('activo');

    bloque.querySelectorAll('.motivo-chip').forEach(b => b.classList.remove('activo'));

    // Volver a tocar el mismo motivo lo desmarca
    if (yaEstaba) {
        campo.value = '';
        campo.hidden = true;
        guardarMotivo(miembroId, '');
        return;
    }

    boton.classList.add('activo');
    campo.hidden = !esOtro;

    if (esOtro) {
        campo.focus();
        guardarMotivo(miembroId, campo.value.trim());
    } else {
        campo.value = '';
        guardarMotivo(miembroId, boton.dataset.motivo);
    }
}

function escribirMotivo(campo, miembroId) {
    guardarMotivo(miembroId, campo.value.trim());
}

function guardarMotivo(miembroId, motivo) {
    const registro = asistenciasParaGuardar[miembroId];
    if (!registro) return;
    registro.nota = motivo;
    guardarBorrador();
}

// Al dejar de ser justificado, el motivo se descarta
function limpiarMotivo(miembroId) {
    const bloque = document.getElementById(`motivo-${miembroId}`);
    if (!bloque) return;
    bloque.querySelectorAll('.motivo-chip').forEach(b => b.classList.remove('activo'));
    const campo = bloque.querySelector('.motivo-aj-texto');
    campo.value = '';
    campo.hidden = true;
}

// Cuántos integrantes de la sección ya tienen algo marcado
function actualizarContadorSeccion(seccion) {
    const filas = seccion.querySelectorAll('.miembro-row');
    const marcados = [...filas].filter(f => f.querySelector('input:checked')).length;
    const contador = seccion.querySelector('.seccion-contador b');
    if (contador) contador.textContent = marcados;
    seccion.classList.toggle('completa', filas.length > 0 && marcados === filas.length);
    actualizarResumenMarcados();
}

// Texto de la barra fija de guardar: cuántos van marcados del total
function actualizarResumenMarcados() {
    const resumen = document.getElementById('resumenMarcados');
    if (!resumen) return;
    const total = miembrosActuales.length;
    const marcados = document.querySelectorAll('#listaMiembrosAsistencia .miembro-row input:checked').length;
    resumen.textContent = total ? `${marcados} de ${total} marcados` : '';
}

function expandirTodo(abrir) {
    document.querySelectorAll('#listaMiembrosAsistencia .seccion-instrumento').forEach(s => { s.open = abrir; });
}

// ===== CAMBIAR ASISTENCIA =====
function cambiarAsistencia(checkbox) {
    const name = checkbox.name; // "asistencia-{miembro_id}"
    const miembroId = parseInt(name.split('-')[1]);

    const presente = checkbox.value === 'present';
    const justificado = checkbox.value === 'justified';

    asistenciasParaGuardar[miembroId] = {
        presente: presente,
        justificado: justificado,
        // El motivo solo acompaña a un AJ
        nota: justificado ? (asistenciasParaGuardar[miembroId]?.nota || '') : ''
    };

    // El motivo se pide únicamente cuando la ausencia es justificada
    const bloqueMotivo = document.getElementById(`motivo-${miembroId}`);
    if (bloqueMotivo) {
        bloqueMotivo.hidden = !justificado;
        if (!justificado) limpiarMotivo(miembroId);
    }

    // Respaldo del resaltado para navegadores sin soporte de :has()
    document.querySelectorAll(`input[name="${name}"]`).forEach(input => {
        const toggle = input.closest('.toggle-switch');
        if (toggle) toggle.classList.toggle('on', input.checked);
    });

    const seccion = checkbox.closest('.seccion-instrumento');
    if (seccion) actualizarContadorSeccion(seccion);

    guardarBorrador();

    console.log('✏️ Asistencia actualizada:', { miembroId, presente, justificado });
}

// ===== GUARDAR TODAS LAS ASISTENCIAS =====
let guardandoAsistencias = false;

async function guardarTodasAsistencias() {
    if (guardandoAsistencias) return;

    const registros = Object.entries(asistenciasParaGuardar)
        .filter(([, a]) => a.presente === true || a.presente === false)
        .map(([miembroId, a]) => ({
            miembro_id: parseInt(miembroId),
            presente: a.presente,
            justificado: a.justificado || false,
            nota: a.nota || null
        }));

    if (registros.length === 0) {
        mostrarError('Marcá al menos una asistencia');
        return;
    }

    const boton = document.querySelector('#asistencia .tab-footer .btn');
    const textoOriginal = boton ? boton.innerHTML : '';
    guardandoAsistencias = true;
    if (boton) {
        boton.disabled = true;
        boton.innerHTML = '<span class="spinner"></span> Guardando…';
    }

    try {
        const response = await fetch(`${API_URL}/asistencia/registrar-lote`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({
                grupo: grupoActual,
                tipo_evento: tipoEventoAsistencia,
                fecha: fechaEventoActual,
                descripcion: descripcionEvento,
                registros
            })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `Error HTTP ${response.status}`);

        const volverA = editandoDesdeReportes ? 'reportes' : 'inicio';
        mostrarToast(editandoDesdeReportes ? 'Asistencia corregida' : `${data.guardados} asistencias guardadas`, 'success');
        borrarBorrador();
        limpiarAsistencia();
        cambiarTab(volverA);
    } catch (error) {
        console.error('❌ Error guardando asistencias:', error);
        mostrarError('No se pudieron guardar las asistencias. Intentá de nuevo.');
    } finally {
        guardandoAsistencias = false;
        if (boton) {
            boton.disabled = false;
            boton.innerHTML = textoOriginal;
        }
    }
}

// ===== LIMPIAR ASISTENCIA =====
function limpiarAsistencia() {
    miembrosActuales = [];
    grupoActual = null;
    asistenciasParaGuardar = {};
    tipoEventoAsistencia = null;
    fechaEventoActual = null;
    descripcionEvento = '';
    editandoDesdeReportes = false;
}

// ===== CERRAR MODAL DE EVENTO =====
function cerrarModalEvento() {
    const modal = document.getElementById('modalConfigurarEvento');
    if (modal) {
        modal.classList.remove('show');
    }
    const form = document.getElementById('formConfigurarEvento');
    if (form) {
        form.reset();
    }
    console.log('❌ Modal de evento cerrado');
}

console.log('✅ asistencia-v12.js CARGADO - Todas las funciones disponibles');
console.log('   - irAAsistencia ✅');
console.log('   - guardarConfiguracionEvento ✅');
console.log('   - cargarMiembrosParaAsistencia ✅');
console.log('   - guardarTodasAsistencias ✅');