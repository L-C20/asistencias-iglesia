// Grupo que se está viendo en la pestaña Integrantes (orquesta o coro)
var grupoMiembros = 'orquesta';

// Cuándo rindió el examen, como se muestra en pantalla
const ETIQUETA_RINDIO = { '2026': 'Rindió en 2026', antes: 'Rindió en 2025 o antes', no: 'Todavía no rindió' };

// Texto de lo que rindió; '' si no hay dato. Los valores de antes ('2025', 'YYYY-MM') se pasan a las opciones actuales.
// Con corto = true sale para la tabla de reportes.
function textoRindio(valor, corto) {
    const m = /^(\d{4})(-\d{2})?$/.exec(valor || '');
    if (m) valor = m[1] >= '2026' ? '2026' : 'antes';
    return (corto ? ETIQUETA_RINDIO_CORTA : ETIQUETA_RINDIO)[valor] || '';
}

// Formulario de integrante: los valores de antes ('2025', 'YYYY-MM') se pasan a las opciones actuales
function cargarRindioEnFormulario(valor) {
    const m = /^(\d{4})(-\d{2})?$/.exec(valor || '');
    document.getElementById('rindioNuevo').value = m ? (m[1] >= '2026' ? '2026' : 'antes') : (valor === 'antes' ? 'antes' : '');
}
function valorRindioDelFormulario() {
    return document.getElementById('rindioNuevo').value;
}

// Variables globales para editar
// Versión corta para la tabla de reportes
const ETIQUETA_RINDIO_CORTA = { '2026': '2026', antes: '2025 o antes', no: 'No rindió' };

let miembroEnEdicion = null;

// Qué secciones dejó abiertas el usuario; sobrevive a recargas de la lista
const seccionesAbiertasMiembros = new Set();

function expandirSeccionesMiembros(abrir) {
    document.querySelectorAll('#listaMiembros .seccion-instrumento').forEach(s => { s.open = abrir; });
}

// Cambia el grupo de la pestaña Integrantes y arma su cabecera
function mostrarGrupoMiembros(grupo) {
    grupoMiembros = grupoInfo(grupo).id;
    aplicarTemaGrupo(document.getElementById('miembros'), grupoMiembros);
    const titulo = document.getElementById('tituloMiembros');
    if (titulo) titulo.textContent = `Integrantes - ${grupoInfo(grupoMiembros).nombre}`;
    renderSelectorGrupo('selectorGrupoMiembros', grupoMiembros, g => {
        seccionesAbiertasMiembros.clear();
        mostrarGrupoMiembros(g);
    });
    // Si la pestaña está a la vista, el menú resalta el grupo elegido
    const pestana = document.getElementById('miembros');
    if (pestana && pestana.style.display !== 'none') {
        document.querySelectorAll('.sidebar-menu-item[data-tab="miembros"]').forEach(i => {
            i.classList.toggle('active', i.dataset.grupo === grupoMiembros);
        });
    }
    recargarMiembros();
}

// Recarga la lista respetando lo que haya escrito en el buscador
function recargarMiembros() {
    const buscador = document.getElementById('buscarMiembro');
    cargarMiembrosPorFiltro(grupoMiembros, buscador ? buscador.value : '');
}

// ===== CARGAR MIEMBROS CON FILTRO =====
async function cargarMiembrosPorFiltro(grupo, filtro = '') {
    try {
        console.log('🔍 INICIO cargarMiembrosPorFiltro:', { grupo, filtro, API_URL, token: !!token });
        
        if (!API_URL || !token) {
            console.error('❌ Faltan variables:', { API_URL, token: !!token });
            mostrarError('Error: Sesión no inicializada');
            return;
        }
        
        const url = `${API_URL}/asistencia/miembros/${grupo}`;
        console.log('📡 Fetch a:', url);
        
        const response = await fetch(url, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        
        console.log('📊 Response status:', response.status);
        
        if (!response.ok) {
            console.error('❌ Error en response:', response.status, response.statusText);
            throw new Error(`Error: ${response.status}`);
        }
        
        const miembros = await response.json();
        console.log('✅ Miembros recibidos (cantidad):', miembros.length);

        const container = document.getElementById('listaMiembros');
        if (!container) {
            console.error('❌ Contenedor listaMiembros no encontrado');
            return;
        }

        // Búsqueda por nombre o sección, sin distinguir mayúsculas ni acentos
        const texto = normalizar(filtro);
        const visibles = texto
            ? miembros.filter(m => normalizar(`${m.nombre} ${m.seccion || ''}`).includes(texto))
            : miembros;

        container.innerHTML = '';

        // Total del ministerio; con búsqueda, cuántos coinciden
        const total = document.getElementById('totalMiembros');
        if (total) {
            const n = miembros.length;
            total.innerHTML = texto
                ? `<b>${visibles.length}</b> de ${n} ${n === 1 ? 'integrante' : 'integrantes'}`
                : `<b>${n}</b> ${n === 1 ? 'integrante' : 'integrantes'}`;
            total.hidden = n === 0;
        }

        if (visibles.length === 0) {
            container.innerHTML = `<p class="lista-vacia">${texto ? 'Ningún integrante coincide con la búsqueda' : 'No hay integrantes registrados'}</p>`;
            return;
        }

        // Agrupar por sección (instrumento o cuerda) en el orden del grupo
        const { grupos: porInstrumento, orden } = agruparPorSeccion(grupo, visibles);

        orden.forEach(instrumento => {
            const seccion = document.createElement('details');
            seccion.className = 'seccion-instrumento';
            seccion.dataset.instrumento = instrumento;
            // Con búsqueda activa se abren las secciones que coinciden
            seccion.open = !!texto || seccionesAbiertasMiembros.has(instrumento);
            seccion.addEventListener('toggle', () => {
                if (seccion.open) seccionesAbiertasMiembros.add(instrumento);
                else seccionesAbiertasMiembros.delete(instrumento);
            });

            const cabecera = document.createElement('summary');
            cabecera.className = 'seccion-cabecera';
            cabecera.innerHTML = `
                <svg class="seccion-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <polyline points="9 18 15 12 9 6"></polyline>
                </svg>
                <span class="seccion-nombre">${escaparHtml(instrumento)}</span>
                <span class="seccion-contador">${porInstrumento[instrumento].length}</span>
            `;

            const cuerpo = document.createElement('div');
            cuerpo.className = 'seccion-cuerpo';

            porInstrumento[instrumento].forEach(miembro => {
                const fila = document.createElement('div');
                fila.className = 'miembro-row';
                fila.id = `miembro-row-${miembro.id}`;
                fila.innerHTML = `
                    <div class="miembro-info">
                        <div class="miembro-nombre">${miembro.nombre || 'Sin nombre'}</div>
                        <div class="miembro-datos">
                            <span><b>DNI</b> ${formatearDni(miembro.dni) || '<em>sin cargar</em>'}</span>
                            <span><b>Nacimiento</b> ${formatearFechaNacimiento(miembro.fecha_nacimiento) || '<em>sin cargar</em>'}</span>
                            <span><b>Teléfono</b> ${miembro.telefono ? escaparHtml(miembro.telefono) : '<em>sin cargar</em>'}</span>
                            <span><b>Examen de ingreso</b> ${textoRindio(miembro.rindio) || '<em>sin cargar</em>'}</span>
                        </div>
                    </div>
                    <div class="celda-acciones solo-admin">
                        <button class="btn btn-sm btn-secondary" type="button" onclick="editarMiembroFunc(${miembro.id}); return false;" title="Editar">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path>
                            </svg>
                        </button>
                        <button class="btn btn-sm btn-danger" type="button" onclick="eliminarMiembroConfirm(${miembro.id}); return false;" title="Eliminar">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <polyline points="3 6 5 6 21 6"></polyline>
                                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                            </svg>
                        </button>
                    </div>
                `;
                cuerpo.appendChild(fila);
            });

            seccion.append(cabecera, cuerpo);
            container.appendChild(seccion);
        });

        console.log('✨ Lista cargada:', visibles.length, 'integrantes en', orden.length, 'secciones');
        
    } catch (error) {
        console.error('❌ Error en cargarMiembrosPorFiltro:', error);
        mostrarError('Error al cargar integrantes: ' + error.message);
    }
}

// Etiqueta y opciones del select según el grupo: instrumentos o cuerdas
function armarSelectSeccion(grupo, seleccionada = '') {
    const info = grupoInfo(grupo);
    // El examen de ingreso se pregunta solo a la orquesta
    document.getElementById('bloqueRindio').hidden = grupo !== 'orquesta';
    if (grupo !== 'orquesta') cargarRindioEnFormulario('');
    const label = document.getElementById('labelSeccion');
    if (label) label.textContent = `${info.categoria}:`;

    const select = document.getElementById('seccionNuevo');
    // Un ministerio sin subgrupos no tiene nada que elegir
    select.closest('.form-group').hidden = !info.secciones.length && !seleccionada;
    select.innerHTML = `<option value="">-- Seleccionar ${info.categoria.toLowerCase()} --</option>`;
    info.secciones.forEach(s => {
        const option = document.createElement('option');
        option.value = s;
        option.textContent = s;
        if (s === seleccionada) option.selected = true;
        select.appendChild(option);
    });
    // Una sección que ya no está en la lista se conserva para no perderla al editar
    if (seleccionada && !info.secciones.includes(seleccionada)) {
        const option = document.createElement('option');
        option.value = seleccionada;
        option.textContent = seleccionada;
        option.selected = true;
        select.appendChild(option);
    }
}

// ===== AVISO DE DNI YA CARGADO =====
// Una persona puede estar en varios grupos (orquesta y coro): cada grupo tiene su ficha.
// Al escribir un DNI que ya existe se avisa y se ofrece copiar sus datos.
let coincidenciasDni = [];

function mostrarAvisoDni(coincidencias) {
    coincidenciasDni = coincidencias;
    const aviso = document.getElementById('avisoDniRepetido');
    if (!aviso) return;
    if (coincidencias.length === 0) { aviso.hidden = true; aviso.innerHTML = ''; return; }
    const mismoGrupo = coincidencias.find(c => c.grupo === grupoMiembros);
    if (mismoGrupo) {
        aviso.innerHTML = `Ya está cargado en este grupo: <strong>${escaparHtml(mismoGrupo.nombre)}</strong>.`;
        aviso.style.color = '#c0392b';
    } else {
        const c = coincidencias[0];
        const donde = coincidencias.map(x => grupoInfo(x.grupo).nombre).join(' y ');
        aviso.innerHTML = `Ya está cargado en ${escaparHtml(donde)} como <strong>${escaparHtml(c.nombre)}</strong>. Se agregará también a este grupo. <button type="button" class="btn btn-sm" onclick="usarDatosDeOtroGrupo()">Usar sus datos</button>`;
        aviso.style.color = '';
    }
    aviso.hidden = false;
}

function usarDatosDeOtroGrupo() {
    const c = coincidenciasDni[0];
    if (!c) return;
    document.getElementById('nombreNuevo').value = c.nombre;
    document.getElementById('telefonoNuevo').value = c.telefono || '';
    document.getElementById('nacimientoNuevo').value = c.fecha_nacimiento || '';
}

async function buscarDniRepetido() {
    if (miembroEnEdicion) return;
    const dni = document.getElementById('dniNuevo').value.replace(/\D/g, '');
    if (dni.length < 6) { mostrarAvisoDni([]); return; }
    try {
        const r = await fetch(`${API_URL}/asistencia/buscar-dni/${dni}`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (r.ok) mostrarAvisoDni(await r.json());
    } catch (e) { /* sin conexión: el servidor igual valida */ }
}

document.addEventListener('DOMContentLoaded', () => {
    const campo = document.getElementById('dniNuevo');
    if (campo) campo.addEventListener('input', () => { clearTimeout(campo._t); campo._t = setTimeout(buscarDniRepetido, 400); });
});

// ===== ABRIR MODAL AGREGAR MIEMBRO =====
function abrirModalAgregarMiembro() {
    const modal = document.getElementById('modalAgregarMiembro');
    if (!modal) return;

    miembroEnEdicion = null;

    // Actualizar título y botón
    document.getElementById('modalTitulo').textContent = `Agregar integrante · ${grupoInfo(grupoMiembros).nombre}`;
    document.getElementById('btnGuardarTexto').textContent = 'Agregar';

    document.getElementById('nombreNuevo').value = '';
    document.getElementById('dniNuevo').value = '';
    mostrarAvisoDni([]);
    document.getElementById('telefonoNuevo').value = '';
    cargarRindioEnFormulario('');
    document.getElementById('nacimientoNuevo').value = '';
    armarSelectSeccion(grupoMiembros);

    aplicarTemaGrupo(modal, grupoMiembros);
    modal.classList.add('show');
}

// ===== EDITAR MIEMBRO =====
async function editarMiembroFunc(miembroId) {
    try {
        console.log('✏️ Editando miembro:', miembroId);

        // Cargar datos del miembro
        const response = await fetch(`${API_URL}/asistencia/miembro/${miembroId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        
        if (!response.ok) {
            throw new Error('No se pudo cargar el miembro');
        }
        
        const miembro = await response.json();
        console.log('📋 Datos del miembro:', miembro);
        
        miembroEnEdicion = miembro;

        // Actualizar título y botón
        document.getElementById('modalTitulo').textContent = 'Editar Integrante';
        document.getElementById('btnGuardarTexto').textContent = 'Guardar Cambios';

        // Abrir modal en modo edición
        const modal = document.getElementById('modalAgregarMiembro');
        if (!modal) return;

        document.getElementById('nombreNuevo').value = miembro.nombre;
        document.getElementById('dniNuevo').value = miembro.dni || '';
        mostrarAvisoDni([]);
        document.getElementById('telefonoNuevo').value = miembro.telefono || '';
        cargarRindioEnFormulario(miembro.rindio || '');
        document.getElementById('nacimientoNuevo').value = miembro.fecha_nacimiento || '';
        armarSelectSeccion(miembro.grupo, miembro.seccion || '');

        aplicarTemaGrupo(modal, miembro.grupo);
        modal.classList.add('show');
        
    } catch (error) {
        console.error('❌ Error al editar:', error);
        mostrarError('Error al cargar datos del integrante');
    }
}

// ===== GUARDAR NUEVO MIEMBRO O EDITAR =====
async function guardarNuevoMiembro(e) {
    e.preventDefault();
    
    const nombre = document.getElementById('nombreNuevo').value.trim();
    const seccion = document.getElementById('seccionNuevo').value;
    const dni = document.getElementById('dniNuevo').value.trim();
    const fecha_nacimiento = document.getElementById('nacimientoNuevo').value;
    const telefono = document.getElementById('telefonoNuevo').value.trim();
    const rindio = valorRindioDelFormulario();
    const infoGrupoMiembro = grupoInfo(miembroEnEdicion ? miembroEnEdicion.grupo : grupoMiembros);
    const categoria = infoGrupoMiembro.categoria.toLowerCase();

    if (!nombre) {
        mostrarError('El nombre es requerido');
        return;
    }

    if (!seccion && infoGrupoMiembro.secciones.length) {
        mostrarError(`Elegí ${categoria === 'cuerda' ? 'la cuerda' : 'el ' + categoria}`);
        return;
    }

    // Todos los datos son obligatorios
    if (!/^\d{6,9}$/.test(dni.replace(/[.\s-]/g, ''))) {
        mostrarError('Indicá el DNI (entre 6 y 9 dígitos, sin puntos)');
        return;
    }
    if (!fecha_nacimiento) {
        mostrarError('Indicá la fecha de nacimiento');
        return;
    }
    if (!/^[\d\s+()-]+$/.test(telefono) || telefono.replace(/\D/g, '').length < 8) {
        mostrarError('Indicá el teléfono (al menos 8 dígitos)');
        return;
    }
    if ((miembroEnEdicion ? miembroEnEdicion.grupo : grupoMiembros) === 'orquesta' && !rindio) {
        mostrarError('Indicá si rindió el examen de ingreso');
        return;
    }

    try {
        // Si está editando
        if (miembroEnEdicion) {
            console.log('🔄 Actualizando miembro:', miembroEnEdicion.id);
            
            const response = await fetch(`${API_URL}/asistencia/miembro/${miembroEnEdicion.id}`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ nombre, seccion, dni, telefono, rindio, fecha_nacimiento })
            });

            const data = await response.json();

            if (response.ok) {
                cerrarModalMiembro();
                mostrarToast('Integrante actualizado correctamente', 'success');
                recargarMiembros();
                cargarConteosMiembros();
            } else {
                mostrarError(data.error || 'Error al actualizar');
            }
        } else {
            // Si está creando nuevo
            console.log('➕ Creando nuevo miembro');
            
            const response = await fetch(`${API_URL}/asistencia/miembro/nuevo`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ nombre, grupo: grupoMiembros, seccion, dni, telefono, rindio, fecha_nacimiento })
            });

            const data = await response.json();

            if (response.ok) {
                cerrarModalMiembro();
                mostrarToast('Integrante agregado correctamente', 'success');
                recargarMiembros();
                cargarConteosMiembros();
            } else {
                mostrarError(data.error || 'Error al agregar integrante');
            }
        }
    } catch (error) {
        console.error('Error:', error);
        mostrarError('Error al guardar integrante');
    }
}

// ===== ELIMINAR MIEMBRO CON CONFIRMACIÓN =====
async function eliminarMiembroConfirm(miembroId) {
    const fila = document.getElementById(`miembro-row-${miembroId}`);
    const nombre = fila ? fila.querySelector('.miembro-nombre').textContent : 'este integrante';
    const ok = await confirmar({
        titulo: 'Eliminar integrante',
        mensaje: `¿Eliminar a ${nombre}?`,
        detalle: '<p class="aviso-rojo">Se eliminará toda la asistencia registrada de este integrante.<br>Esta acción no se puede deshacer.</p>',
        confirmar: 'Eliminar',
        peligroso: true
    });
    if (ok) eliminarMiembro(miembroId);
}

// ===== ELIMINAR MIEMBRO =====
async function eliminarMiembro(miembroId) {
    try {
        const response = await fetch(`${API_URL}/asistencia/miembro/${miembroId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (response.ok) {
            mostrarToast('Integrante eliminado correctamente', 'success');
            recargarMiembros();
            cargarConteosMiembros();
        } else {
            mostrarError('Error al eliminar integrante');
        }
    } catch (error) {
        console.error('Error:', error);
        mostrarError('Error al eliminar integrante');
    }
}

// ===== CARGAR CONTEOS =====
async function cargarConteosMiembros() {
    await esperarConfig();
    // Cantidad de integrantes en la tarjeta de cada grupo
    await Promise.all(APP_CONFIG.grupos.map(async g => {
        try {
            const r = await fetch(`${API_URL}/asistencia/miembros/${g.id}`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const miembros = await r.json();
            const el = document.getElementById(`conteo-${g.id}`);
            if (el) el.textContent = `${miembros.length} integrantes`;
        } catch (error) {
            console.error('Error cargando conteo de', g.id, error);
        }
    }));
}

// ===== RESUMEN DE INICIO =====
async function cargarResumenInicio() {
    try {
        await esperarConfig();
        const alcance = hayVariosGrupos() ? 'todos' : APP_CONFIG.grupos[0].id;
        const response = await fetch(`${API_URL}/reportes/resumen/${alcance}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) return;

        const r = await response.json();

        const set = (id, valor) => {
            const el = document.getElementById(id);
            if (el) el.textContent = valor;
        };

        set('statIntegrantes', r.integrantes);
        set('statEventos', r.eventos);
        set('statPresentismo', r.asistencia_promedio === null ? '—' : `${r.asistencia_promedio}%`);

        if (r.ultima_fecha) {
            // "T00:00:00" sin zona fuerza hora local; sin eso se interpreta como UTC
            const f = new Date(r.ultima_fecha + 'T00:00:00');
            set('statUltima', f.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }));
            set('statUltimaHint', f.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }));
        } else {
            set('statUltima', '—');
            set('statUltimaHint', 'sin registros aún');
        }
    } catch (error) {
        console.error('❌ Error cargando resumen:', error);
    }
}

// ===== CERRAR MODAL =====
// Nombre propio: configuracion.js define su propio cerrarModal(modalId) y se carga después.
function cerrarModalMiembro() {
    const modal = document.getElementById('modalAgregarMiembro');
    if (modal) {
        modal.classList.remove('show');
    }
    document.getElementById('formNuevoMiembro').reset();
    miembroEnEdicion = null;
}

console.log('✅ miembros.js CARGADO');