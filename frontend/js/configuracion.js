// ===== VARIABLES GLOBALES =====
let usuarioActual = null;
let esAdmin = false;
let esSuperadmin = false;
let iglesiasCargadas = [];

// ===== INICIALIZAR CONFIGURACIÓN =====
// El perfil define si es admin, y de eso depende si se pueden listar usuarios.
async function inicializarConfiguracion() {
    console.log('⚙️ Inicializando configuración...');

    await obtenerPerfilActual();
    await Promise.all([cargarUsuarios(), cargarIglesias(), cargarSolicitudes(), cargarInscripciones(), cargarMinisterios()]);
    cargarMovimientos(1);
    configurarEventos();
}

// ===== OBTENER PERFIL ACTUAL =====
async function obtenerPerfilActual() {
    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/usuarios/perfil/actual`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) {
            console.error('❌ Error obteniendo perfil');
            return;
        }

        usuarioActual = await response.json();
        esSuperadmin = usuarioActual.rol === 'superadmin';
        esAdmin = esSuperadmin || usuarioActual.rol === 'admin';

        console.log('👤 Perfil obtenido:', usuarioActual.usuario, '- rol:', usuarioActual.rol);

        // Mostrar/ocultar secciones según rol
        actualizarVisibilidadPorRol();
        
    } catch (error) {
        console.error('❌ Error en obtenerPerfilActual:', error);
    }
}

// ===== ACTUALIZAR VISIBILIDAD POR ROL =====
function actualizarVisibilidadPorRol() {
    const seccionGestion = document.getElementById('seccionGestionUsuarios');
    if (seccionGestion) {
        seccionGestion.style.display = esAdmin ? 'block' : 'none';
    }

    const seccionIglesias = document.getElementById('seccionIglesias');
    if (seccionIglesias) seccionIglesias.hidden = !esSuperadmin;
    const seccionSolicitudes = document.getElementById('seccionSolicitudes');
    if (seccionSolicitudes) seccionSolicitudes.hidden = !esSuperadmin;
    const seccionPendientes = document.getElementById('seccionUsuariosPendientes');
    if (seccionPendientes) seccionPendientes.hidden = !esSuperadmin;
    if (esSuperadmin) cargarUsuariosPendientes();
    if (esAdmin && !esSuperadmin) cargarMonitoresFiliales();
    const seccionMinisterios = document.getElementById('seccionMinisterios');
    if (seccionMinisterios) seccionMinisterios.hidden = !esSuperadmin;
    const seccionMovimientos = document.getElementById('seccionMovimientos');
    if (seccionMovimientos) seccionMovimientos.hidden = !esSuperadmin;

    // El super administrador ve los usuarios de la iglesia que tiene elegida
    const tituloUsuarios = document.getElementById('tituloUsuarios');
    if (tituloUsuarios) {
        tituloUsuarios.textContent = esSuperadmin && APP_CONFIG.nombre
            ? `Gestión de Usuarios · ${APP_CONFIG.nombre}`
            : 'Gestión de Usuarios';
    }

    // Mostrar mensaje si no es admin
    if (!esAdmin) {
        const contenedor = document.querySelector('.config-container');
        const aviso = document.createElement('div');
        aviso.className = 'aviso-operario';
        aviso.innerHTML = `
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="16" x2="12" y2="12"></line>
                <line x1="12" y1="8" x2="12.01" y2="8"></line>
            </svg>
            <span>Solo los administradores pueden gestionar usuarios</span>
        `;
        if (contenedor && !contenedor.querySelector('.aviso-operario')) {
            contenedor.insertBefore(aviso, contenedor.firstChild);
        }
    }
}

// ===== CARGAR USUARIOS =====
async function cargarUsuarios() {
    if (!esAdmin) {
        console.log('⚠️ Solo admins pueden ver usuarios');
        return;
    }

    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/usuarios`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) {
            console.error('❌ Error cargando usuarios');
            return;
        }

        const usuarios = await response.json();
        console.log('📋 Usuarios cargados:', usuarios.length);

        renderizarTablaUsuarios(usuarios);
        mostrarCupoUsuarios();
        
    } catch (error) {
        console.error('❌ Error en cargarUsuarios:', error);
    }
}

// Cuántos usuarios tiene la iglesia y cuántos puede tener; con el cupo lleno no se ofrece crear otro
async function mostrarCupoUsuarios() {
    const texto = document.getElementById('cupoUsuarios');
    const boton = document.getElementById('btnNuevoUsuario');
    if (!texto || !boton) return;
    try {
        const r = await fetch(`${API_URL}/usuarios/cupo`, { headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` } });
        if (!r.ok) return;
        const { max, usados } = await r.json();
        const lleno = max !== null && usados >= max;
        texto.hidden = max === null;
        texto.textContent = max === null ? '' : `${usados} de ${max} usuarios activos${lleno ? '. Para crear otro, desactivá uno.' : ''}`;
        boton.disabled = lleno;
        boton.title = lleno ? `Se alcanzó el máximo de ${max} usuarios` : '';
    } catch (e) { /* sin conexión: el servidor igual valida */ }
}

// ===== RENDERIZAR TABLA USUARIOS =====
function renderizarTablaUsuarios(usuarios) {
    const tbody = document.querySelector('#usuariosTableBody');
    if (!tbody) {
        console.error('❌ Tabla de usuarios no encontrada');
        return;
    }

    const ETIQUETA_ROL = { superadmin: 'Super admin', admin: 'Admin', operario: 'Monitor' };

    tbody.innerHTML = usuarios.map(usuario => `
        <tr>
            <td class="celda-nombre">
                ${escaparHtml(usuario.usuario)}
                ${usuario.ver_todas_iglesias ? '<span class="badge badge-admin" title="Puede consultar la asistencia de todas las iglesias (solo lectura)">Supervisión general</span>' : ''}
                ${usuario.ver_filiales ? '<span class="badge badge-admin" title="Puede ver y tomar asistencia en las filiales">Filiales</span>' : ''}
            </td>
            <td class="celda-detalle">
                <span class="badge badge-${usuario.rol}">
                    ${ETIQUETA_ROL[usuario.rol] || usuario.rol}
                </span>
            </td>
            <td class="celda-detalle">
                ${usuario.aprobado === false
                    ? '<span class="badge badge-danger" title="Todavía no puede ingresar">Pendiente de aprobación</span>'
                    : `<span class="badge ${usuario.activo ? 'badge-success' : 'badge-danger'}">${usuario.activo ? 'Activo' : 'Inactivo'}</span>`}
            </td>
            <td class="celda-acciones">
                <button class="btn btn-sm" onclick="abrirModalEditarUsuario(${usuario.id}, this.dataset.usuario, '${usuario.rol}', ${usuario.activo}, ${!!usuario.ver_todas_iglesias}, ${!!usuario.ver_filiales})" data-usuario="${escaparHtml(usuario.usuario)}" title="Editar">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                    </svg>
                </button>
                <button class="btn btn-sm" onclick="abrirModalResetearPassword(${usuario.id}, this.dataset.usuario)" data-usuario="${escaparHtml(usuario.usuario)}" title="Resetear contraseña">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2"></path>
                    </svg>
                </button>
                <button class="btn btn-sm btn-danger" onclick="confirmarEliminarUsuario(${usuario.id}, this.dataset.usuario)" data-usuario="${escaparHtml(usuario.usuario)}" title="Eliminar" ${usuario.id === usuarioActual?.id ? 'disabled' : ''}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="3 6 5 6 21 6"></polyline>
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                        <line x1="10" y1="11" x2="10" y2="17"></line>
                        <line x1="14" y1="11" x2="14" y2="17"></line>
                    </svg>
                </button>
            </td>
        </tr>
    `).join('');

    console.log('✅ Tabla renderizada');
}

// ===== ABRIR MODAL EDITAR USUARIO =====
function abrirModalEditarUsuario(id, usuario, rol, activo, verTodas, verFiliales) {
    const modal = document.getElementById('modalEditarUsuario');
    if (!modal) {
        console.error('❌ Modal editar usuario no encontrado');
        return;
    }

    document.getElementById('usuarioEditarId').value = id;
    document.getElementById('usuarioEditarNombre').value = usuario;
    document.getElementById('usuarioEditarPassword').value = '';

    // El permiso de ver todas las iglesias solo lo maneja el super administrador
    document.getElementById('bloqueVerTodasEditar').hidden = !esSuperadmin;
    document.getElementById('usuarioEditarVerTodas').checked = !!verTodas;
    document.getElementById('bloqueFilialesEditar').hidden = !esSuperadmin;
    document.getElementById('usuarioEditarFiliales').checked = !!verFiliales;

    // Nadie se cambia el rol ni se desactiva a sí mismo
    const esYo = usuarioActual && id === usuarioActual.id;
    const selectRol = document.getElementById('usuarioEditarRol');
    selectRol.value = rol;
    selectRol.disabled = esYo;
    const activoInput = document.getElementById('usuarioEditarActivo');
    activoInput.checked = activo;
    activoInput.disabled = esYo;

    modal.classList.add('show');
}

// ===== ABRIR MODAL RESETEAR PASSWORD =====
function abrirModalResetearPassword(id, usuario) {
    const modal = document.getElementById('modalResetearPassword');
    if (!modal) {
        console.error('❌ Modal resetear password no encontrado');
        return;
    }

    document.getElementById('usuarioResetId').value = id;
    document.getElementById('usuarioResetNombre').innerHTML = usuario;

    modal.classList.add('show');
}

// ===== CONFIRMAR ELIMINAR USUARIO =====
async function confirmarEliminarUsuario(id, usuario) {
    const ok = await confirmar({
        titulo: 'Eliminar usuario',
        mensaje: `¿Eliminar a ${usuario}?\n\nYa no va a poder entrar a la aplicación. Esta acción no se puede deshacer.`,
        confirmar: 'Eliminar',
        peligroso: true
    });
    if (ok) eliminarUsuario(id);
}

// ===== ELIMINAR USUARIO =====
async function eliminarUsuario(id) {
    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/usuarios/${id}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) {
            const error = await response.json();
            mostrarToast(error.error || 'Ocurrió un error', 'error');
            return;
        }

        mostrarToast('Usuario eliminado', 'success');
        cargarUsuarios();
    } catch (error) {
        console.error('❌ Error eliminando usuario:', error);
        mostrarToast('No se pudo eliminar el usuario', 'error');
    }
}

// ===== GUARDAR USUARIO EDITADO =====
async function guardarUsuarioEditado() {
    const id = document.getElementById('usuarioEditarId').value;
    const usuario = document.getElementById('usuarioEditarNombre').value;
    const rol = document.getElementById('usuarioEditarRol').value;
    const activo = document.getElementById('usuarioEditarActivo').checked;
    const password = document.getElementById('usuarioEditarPassword').value;

    if (password && password.length < 6) {
        mostrarToast('La contraseña debe tener al menos 6 caracteres', 'error');
        return;
    }

    try {
        const token = localStorage.getItem('token');
        const cabeceras = { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' };

        // Sobre uno mismo solo se manda el nombre (rol y estado van deshabilitados)
        const esYo = usuarioActual && Number(id) === usuarioActual.id;
        const datos = esYo ? { usuario } : { usuario, rol, activo };
        if (esSuperadmin) {
            datos.ver_todas_iglesias = document.getElementById('usuarioEditarVerTodas').checked;
            datos.ver_filiales = document.getElementById('usuarioEditarFiliales').checked;
        }

        const response = await fetch(`${API_URL}/usuarios/${id}`, {
            method: 'PUT',
            headers: cabeceras,
            body: JSON.stringify(datos)
        });

        if (!response.ok) {
            const error = await response.json();
            mostrarToast(error.error || 'Ocurrió un error', 'error');
            return;
        }

        if (password) {
            const rp = await fetch(`${API_URL}/usuarios/${id}/password`, {
                method: 'PUT',
                headers: cabeceras,
                body: JSON.stringify({ password })
            });
            if (!rp.ok) {
                const error = await rp.json();
                mostrarToast('Datos guardados, pero la contraseña no: ' + (error.error || 'error'), 'error');
                cargarUsuarios();
                return;
            }
        }

        mostrarToast(password ? 'Usuario y contraseña actualizados' : 'Usuario actualizado', 'success');
        cerrarModal('modalEditarUsuario');
        cargarUsuarios();
    } catch (error) {
        console.error('❌ Error actualizando usuario:', error);
        mostrarToast('No se pudo actualizar el usuario', 'error');
    }
}

// ===== RESETEAR PASSWORD =====
async function resetearPassword() {
    const id = document.getElementById('usuarioResetId').value;

    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/usuarios/${id}/resetear-password`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) {
            const error = await response.json();
            mostrarToast(error.error || 'Ocurrió un error', 'error');
            return;
        }

        const data = await response.json();
        cerrarModal('modalResetearPassword');
        cargarUsuarios();
        const clave = document.createElement('code');
        clave.className = 'clave-generada';
        clave.textContent = data.nueva_password;
        await confirmar({
            titulo: 'Contraseña restablecida',
            mensaje: 'Compartila con el usuario de forma segura. No se vuelve a mostrar.',
            detalle: clave.outerHTML,
            confirmar: 'Listo',
            cancelar: null
        });
    } catch (error) {
        console.error('❌ Error reseteando password:', error);
        mostrarToast('No se pudo restablecer la contraseña', 'error');
    }
}

// ===== ABRIR MODAL NUEVO USUARIO =====
function abrirModalNuevoUsuario() {
    const modal = document.getElementById('modalNuevoUsuario');
    if (!modal) {
        console.error('❌ Modal nuevo usuario no encontrado');
        return;
    }

    document.getElementById('nuevoUsuarioNombre').value = '';
    document.getElementById('nuevoUsuarioPassword').value = '';
    document.getElementById('nuevoUsuarioRol').value = 'operario';
    document.getElementById('bloqueVerTodasNuevo').hidden = !esSuperadmin;
    document.getElementById('nuevoUsuarioVerTodas').checked = false;
    document.getElementById('bloqueFilialesNuevo').hidden = !esSuperadmin;
    document.getElementById('nuevoUsuarioFiliales').checked = false;

    modal.classList.add('show');
}

// ===== GUARDAR NUEVO USUARIO =====
async function guardarNuevoUsuario() {
    const usuario = document.getElementById('nuevoUsuarioNombre').value;
    const password = document.getElementById('nuevoUsuarioPassword').value;
    const rol = document.getElementById('nuevoUsuarioRol').value;

    if (!usuario || !password) {
        mostrarToast('Completá todos los campos', 'error');
        return;
    }

    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/usuarios/crear`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                usuario, password, rol,
                ver_todas_iglesias: esSuperadmin && document.getElementById('nuevoUsuarioVerTodas').checked,
                ver_filiales: esSuperadmin && document.getElementById('nuevoUsuarioFiliales').checked
            })
        });

        if (!response.ok) {
            const error = await response.json();
            mostrarToast(error.error || 'Ocurrió un error', 'error');
            return;
        }

        const creado = await response.json();
        mostrarToast(creado.aprobado === false ? 'Usuario creado. Podrá ingresar cuando sea aprobado.' : 'Usuario creado', 'success');
        cerrarModal('modalNuevoUsuario');
        if (esSuperadmin) cargarUsuariosPendientes();
        cargarUsuarios();
    } catch (error) {
        console.error('❌ Error creando usuario:', error);
        mostrarToast('No se pudo crear el usuario', 'error');
    }
}

// ===== FILIALES CREADAS JUNTO CON LA CENTRAL =====
function actualizarBloqueFiliales() {
    const nueva = !document.getElementById('iglesiaId').value;
    const visible = esSuperadmin && nueva;
    document.getElementById('bloqueTieneFiliales').hidden = !visible;
    if (!visible) {
        document.getElementById('iglesiaTieneFiliales').checked = false;
        document.getElementById('bloqueListaFiliales').hidden = true;
    }
}

function alternarFiliales() {
    const activo = document.getElementById('iglesiaTieneFiliales').checked;
    document.getElementById('bloqueListaFiliales').hidden = !activo;
    if (activo && document.querySelectorAll('#listaFiliales .fila-filial').length === 0) agregarFilaFilial();
}

function agregarFilaFilial(idLista) {
    const lista = document.getElementById(typeof idLista === 'string' ? idLista : 'listaFiliales');
    const fila = document.createElement('div');
    fila.className = 'fila-filial';
    fila.innerHTML = `
        <div class="fila-filial-cabecera">
            <strong>Filial ${lista.children.length + 1}</strong>
            <button type="button" class="btn btn-sm btn-danger" onclick="this.closest('.fila-filial').remove()" title="Quitar">Quitar</button>
        </div>
        <div class="form-group"><label>Nombre de la filial:</label><input type="text" class="filial-nombre" placeholder="Ej.: Filial Norte"></div>`;
    lista.appendChild(fila);
}

function leerFilialesDelFormulario(idLista = 'listaFiliales') {
    return [...document.querySelectorAll(`#${idLista} .fila-filial`)].map(f => ({
        nombre: f.querySelector('.filial-nombre').value.trim()
    }));
}

// ===== MONITORES DE LAS FILIALES (encargado de una central) =====
async function cargarMonitoresFiliales() {
    const seccion = document.getElementById('seccionMonitoresFiliales');
    const cont = document.getElementById('monitoresFiliales');
    if (!seccion || !cont) return;
    try {
        const r = await fetch(`${API_URL}/usuarios/filiales`, { headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` } });
        if (!r.ok) return;
        const filiales = await r.json();
        seccion.hidden = filiales.length === 0;
        cont.innerHTML = filiales.map(f => `
            <div class="fila-filial">
                <div class="fila-filial-cabecera">
                    <strong>${escaparHtml(f.nombre)}</strong>
                    <button type="button" class="btn btn-primary btn-sm" onclick="abrirModalMonitorFilial(${f.id}, this.dataset.nombre)" data-nombre="${escaparHtml(f.nombre)}" ${f.max !== null && f.usados >= f.max ? 'disabled title="Se alcanzó el máximo de usuarios"' : ''}>Nuevo monitor</button>
                </div>
                ${f.usuarios.length === 0 ? '<p class="ayuda-campo">Todavía no tiene monitores.</p>' : f.usuarios.map(u => `
                    <div class="solicitud-item">
                        <div><strong>${escaparHtml(u.usuario)}</strong> · ${u.rol === 'admin' ? 'Admin' : 'Monitor'}
                            <span class="badge ${u.aprobado && u.activo ? 'badge-success' : 'badge-danger'}">${u.aprobado ? (u.activo ? 'Activo' : 'Inactivo') : 'Pendiente de aprobación'}</span>
                        </div>
                        ${u.rol === 'operario' ? `<div class="solicitud-acciones"><button type="button" class="btn btn-danger btn-sm" onclick="quitarMonitorFilial(${f.id}, ${u.id}, this.dataset.usuario)" data-usuario="${escaparHtml(u.usuario)}">Quitar</button></div>` : ''}
                    </div>`).join('')}
            </div>`).join('');
    } catch (e) { /* sin conexión */ }
}

function abrirModalMonitorFilial(id, nombre) {
    document.getElementById('monitorFilialId').value = id;
    document.getElementById('tituloMonitorFilial').textContent = `Nuevo monitor · ${nombre}`;
    document.getElementById('monitorFilialUsuario').value = '';
    document.getElementById('monitorFilialPassword').value = '';
    document.getElementById('modalMonitorFilial').classList.add('show');
}

async function guardarMonitorFilial() {
    const id = document.getElementById('monitorFilialId').value;
    const usuario = document.getElementById('monitorFilialUsuario').value.trim();
    const password = document.getElementById('monitorFilialPassword').value;
    if (!usuario) { mostrarToast('Indicá el nombre de usuario', 'error'); return; }
    if (password.length < 6) { mostrarToast('La contraseña debe tener al menos 6 caracteres', 'error'); return; }
    try {
        const r = await fetch(`${API_URL}/usuarios/filiales/${id}/monitores`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ usuario, password })
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) { mostrarToast(data.error || 'Ocurrió un error', 'error'); return; }
        cerrarModal('modalMonitorFilial');
        mostrarToast('Monitor creado. Podrá ingresar cuando sea aprobado.', 'success');
        cargarMonitoresFiliales();
    } catch (e) { mostrarToast('No se pudo crear el monitor', 'error'); }
}

async function quitarMonitorFilial(filialId, uid, usuario) {
    const ok = await confirmar({ titulo: 'Quitar monitor', mensaje: `¿Quitar a ${usuario}?\n\nYa no va a poder entrar a la aplicación.`, confirmar: 'Quitar', peligroso: true });
    if (!ok) return;
    try {
        const r = await fetch(`${API_URL}/usuarios/filiales/${filialId}/monitores/${uid}`, { method: 'DELETE', headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` } });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) { mostrarToast(data.error || 'Ocurrió un error', 'error'); return; }
        mostrarToast('Monitor quitado', 'success');
        cargarMonitoresFiliales();
    } catch (e) { mostrarToast('No se pudo quitar el monitor', 'error'); }
}

// Sumar filiales a una central que ya existe
function abrirModalAgregarFiliales(id) {
    const central = iglesiasCargadas.find(i => i.id === id);
    if (!central) return;
    document.getElementById('agregarFilialesCentralId').value = id;
    document.getElementById('tituloAgregarFiliales').textContent = `Agregar filiales a ${central.nombre}`;
    document.getElementById('listaFilialesExtra').innerHTML = '';
    agregarFilaFilial('listaFilialesExtra');
    document.getElementById('modalAgregarFiliales').classList.add('show');
}

async function guardarFilialesExtra() {
    const id = document.getElementById('agregarFilialesCentralId').value;
    const filiales = leerFilialesDelFormulario('listaFilialesExtra');
    if (filiales.length === 0) { mostrarToast('Agregá al menos una filial', 'error'); return; }
    for (const f of filiales) {
        if (!f.nombre) { mostrarToast('Poné el nombre de cada filial', 'error'); return; }
    }
    const boton = document.getElementById('btnGuardarFiliales');
    boton.disabled = true;
    try {
        const r = await fetch(`${API_URL}/iglesias/${id}/filiales`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ filiales })
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) { mostrarToast(data.error || 'Ocurrió un error', 'error'); return; }
        cerrarModal('modalAgregarFiliales');
        mostrarToast(filiales.length === 1 ? 'Filial creada' : `${filiales.length} filiales creadas`, 'success');
        if (typeof cargarConfigApp === 'function') cargarConfigApp();
        await cargarIglesias();
    } catch (e) {
        mostrarToast('No se pudo crear la filial', 'error');
    } finally {
        boton.disabled = false;
    }
}

// ===== USUARIOS POR APROBAR (solo super administrador) =====
async function cargarUsuariosPendientes() {
    const cont = document.getElementById('usuariosPendientes');
    const globo = document.getElementById('globoUsuariosPendientes');
    try {
        const r = await fetch(`${API_URL}/usuarios/pendientes`, { headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` } });
        if (!r.ok) return;
        const lista = await r.json();
        if (globo) { globo.hidden = lista.length === 0; globo.textContent = lista.length; }
        if (!cont) return;
        if (lista.length === 0) {
            cont.innerHTML = '<p class="tabla-vacia">No hay usuarios esperando aprobación.</p>';
            return;
        }
        cont.innerHTML = lista.map(u => `
            <div class="solicitud-item">
                <div>
                    <strong>${escaparHtml(u.usuario)}</strong> · ${u.rol === 'admin' ? 'Admin' : 'Monitor'}
                    <div class="ayuda-campo">${escaparHtml(u.iglesia || '')}${u.creado_por ? ' · lo creó ' + escaparHtml(u.creado_por) : ''}</div>
                </div>
                <div class="solicitud-acciones">
                    <button class="btn btn-primary btn-sm" onclick="resolverUsuarioPendiente(${u.id}, 'aprobar')">Aprobar</button>
                    <button class="btn btn-danger btn-sm" onclick="resolverUsuarioPendiente(${u.id}, 'rechazar')">Rechazar</button>
                </div>
            </div>`).join('');
    } catch (e) { /* sin conexión */ }
}

async function resolverUsuarioPendiente(id, accion) {
    if (accion === 'rechazar') {
        const ok = await confirmar({ titulo: 'Rechazar usuario', mensaje: 'Se eliminará este usuario pendiente. ¿Continuar?', confirmar: 'Rechazar', peligroso: true });
        if (!ok) return;
    }
    try {
        const r = await fetch(`${API_URL}/usuarios/${id}/${accion}`, { method: 'POST', headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` } });
        const datos = await r.json().catch(() => ({}));
        if (!r.ok) { mostrarToast(datos.error || 'Ocurrió un error', 'error'); return; }
        mostrarToast(accion === 'aprobar' ? 'Usuario aprobado' : 'Usuario rechazado', 'success');
        cargarUsuariosPendientes();
        cargarUsuarios();
    } catch (e) { mostrarToast('No se pudo completar la acción', 'error'); }
}

// ===== IGLESIAS (solo super administrador) =====
async function cargarIglesias() {
    if (!esSuperadmin) return;

    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/iglesias`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!response.ok) {
            console.error('❌ Error cargando iglesias');
            return;
        }
        iglesiasCargadas = await response.json();
        renderizarTablaIglesias(iglesiasCargadas);
    } catch (error) {
        console.error('❌ Error en cargarIglesias:', error);
    }
}

function renderizarTablaIglesias(iglesias) {
    const tbody = document.getElementById('iglesiasTableBody');
    if (!tbody) return;

    if (iglesias.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="tabla-vacia">No hay iglesias cargadas</td></tr>';
        return;
    }

    // Una central con filiales se despliega: sus filiales quedan debajo, sin buscarlas en la lista
    const filialesDe = id => iglesias.filter(f => f.madreId === id);
    const hayMadre = id => iglesias.some(m => m.id === id);
    const filaIglesia = (i, hija) => `
        <tr class="${i.activa ? '' : 'fila-inactiva'}${hija ? ' fila-hija' : ''}" ${hija ? `data-madre="${i.madreId}" ${centralesAbiertas.has(i.madreId) ? '' : 'hidden'}` : ''}>
            <td class="celda-nombre">
                ${!hija && filialesDe(i.id).length ? `<button type="button" class="btn-desplegar" onclick="alternarFilialesDeCentral(${i.id})" aria-expanded="${centralesAbiertas.has(i.id)}" title="Mostrar u ocultar sus filiales"><span class="flecha-desplegar">${centralesAbiertas.has(i.id) ? '▾' : '▸'}</span></button>` : ''}
                ${escaparHtml(i.nombre)}
                ${!hija && filialesDe(i.id).length ? `<span class="badge badge-grupo">${filialesDe(i.id).length} filial${filialesDe(i.id).length === 1 ? '' : 'es'}</span>` : ''}
                ${i.id === APP_CONFIG.id ? '<span class="badge badge-admin">actual</span>' : ''}
                ${i.activa ? '' : '<span class="badge badge-danger">baja</span>'}
            </td>
            <td class="celda-detalle">${escaparHtml(i.departamento) || '—'}</td>
            <td class="celda-detalle">${escaparHtml(i.anciano) || '—'}</td>
            <td class="celda-detalle">${i.grupos.map(g => `<span class="badge badge-grupo">${escaparHtml(g.nombre)}</span>`).join('')}</td>
            <td class="celda-detalle">${(i.diasCulto || []).map(d => NOMBRES_DIA[d].slice(0, 3)).join(' · ') || '—'}</td>
            <td class="celda-detalle">${i.integrantes}</td>
            <td class="celda-detalle">${i.usuarios}</td>
            <td class="celda-acciones">
                ${i.esFilial ? '' : `<button class="btn btn-sm" onclick="abrirModalAgregarFiliales(${i.id})" title="Agregar filiales a esta iglesia">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"></path><path d="M5 21V9l7-5 7 5v12"></path><line x1="12" y1="12" x2="12" y2="18"></line><line x1="9" y1="15" x2="15" y2="15"></line></svg>
                </button>`}
                <button class="btn btn-sm" onclick="abrirModalIglesia(${i.id})" title="Editar">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                    </svg>
                </button>
                ${i.enlaceInscripcion ? `
                <button class="btn btn-sm" onclick="copiarEnlaceDeIglesia(${i.id})" title="Copiar enlace de inscripción de integrantes">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
                        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
                    </svg>
                </button>
                <button class="btn btn-sm" onclick="desactivarEnlaceInscripcion(${i.id})" title="Desactivar enlace de inscripción">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="12" cy="12" r="10"></circle>
                        <line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line>
                    </svg>
                </button>` : `
                <button class="btn btn-sm" onclick="generarEnlaceInscripcion(${i.id})" title="Habilitar inscripción de integrantes por enlace">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path>
                        <circle cx="9" cy="7" r="4"></circle>
                        <line x1="19" y1="8" x2="19" y2="14"></line>
                        <line x1="16" y1="11" x2="22" y2="11"></line>
                    </svg>
                </button>`}
                ${i.id === APP_CONFIG.id ? '' : `
                <button class="btn btn-sm btn-secondary" onclick="cambiarIglesia(${i.id})" title="Trabajar sobre esta iglesia">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="5" y1="12" x2="19" y2="12"></line>
                        <polyline points="12 5 19 12 12 19"></polyline>
                    </svg>
                </button>
                <button class="btn btn-sm btn-danger" onclick="abrirModalEliminarIglesia(${i.id})" title="Eliminar iglesia">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="3 6 5 6 21 6"></polyline>
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    </svg>
                </button>`}
            </td>
        </tr>
    `;
    const centrales = iglesias.filter(i => !(i.madreId && hayMadre(i.madreId)));
    tbody.innerHTML = centrales.map(c => filaIglesia(c, false) + filialesDe(c.id).map(f => filaIglesia(f, true)).join('')).join('');
}

// Centrales con sus filiales abiertas (se recuerdan al volver a dibujar la tabla)
const centralesAbiertas = new Set();

function alternarFilialesDeCentral(id) {
    if (centralesAbiertas.has(id)) centralesAbiertas.delete(id); else centralesAbiertas.add(id);
    renderizarTablaIglesias(iglesiasCargadas);
}

// ===== ELIMINAR UNA IGLESIA =====
// Se borra todo lo suyo y no hay vuelta atrás, así que el servidor dice antes
// qué se va a perder y el botón se habilita recién al escribir el nombre.
let iglesiaAEliminar = null;

async function abrirModalEliminarIglesia(id) {
    const modal = document.getElementById('modalEliminarIglesia');
    if (!modal) return;

    const impedido = document.getElementById('borradoImpedido');
    const posible = document.getElementById('borradoPosible');
    const boton = document.getElementById('btnEliminarIglesia');
    document.getElementById('borradoConfirmacion').value = '';
    boton.disabled = true;

    try {
        const r = await fetch(`${API_URL}/iglesias/${id}/borrado`, {
            headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
        });
        const datos = await r.json();
        if (!r.ok) throw new Error(datos.error || 'No se pudo consultar la iglesia');

        iglesiaAEliminar = datos;
        document.getElementById('borradoNombre').textContent = datos.nombre;

        // Alguna iglesia no se puede borrar: se explica y no se ofrece el campo
        impedido.style.display = datos.motivo ? 'block' : 'none';
        impedido.textContent = datos.motivo || '';
        posible.hidden = !!datos.motivo;
        boton.hidden = !!datos.motivo;

        const linea = (cantidad, singular, plural) =>
            `<li><b>${cantidad.toLocaleString('es-AR')}</b> ${cantidad === 1 ? singular : plural}</li>`;
        document.getElementById('borradoDetalle').innerHTML =
            linea(datos.integrantes, 'integrante', 'integrantes') +
            linea(datos.usuarios, 'usuario', 'usuarios') +
            linea(datos.eventos, 'evento', 'eventos') +
            linea(datos.registros, 'registro de asistencia', 'registros de asistencia');

        modal.classList.add('show');
    } catch (e) {
        mostrarToast(e.message, 'error');
    }
}

// El botón se habilita solo si el nombre escrito coincide
function revisarConfirmacionBorrado() {
    const escrito = document.getElementById('borradoConfirmacion').value.trim().toLowerCase();
    const esperado = (iglesiaAEliminar?.nombre || '').trim().toLowerCase();
    document.getElementById('btnEliminarIglesia').disabled = !escrito || escrito !== esperado;
}

async function eliminarIglesia(e) {
    e.preventDefault();
    if (!iglesiaAEliminar) return;

    const boton = document.getElementById('btnEliminarIglesia');
    boton.disabled = true;
    try {
        const r = await fetch(`${API_URL}/iglesias/${iglesiaAEliminar.id}`, {
            method: 'DELETE',
            headers: {
                'Authorization': `Bearer ${localStorage.getItem('token')}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ nombre: document.getElementById('borradoConfirmacion').value.trim() })
        });
        const datos = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(datos.error || 'No se pudo eliminar la iglesia');

        cerrarModal('modalEliminarIglesia');
        mostrarToast(`Iglesia ${iglesiaAEliminar.nombre} eliminada`, 'success');
        iglesiaAEliminar = null;
        await cargarIglesias();
        // El selector de la barra superior ya no la tiene
        cargarConfigApp();
        if (typeof cargarSolicitudes === 'function') cargarSolicitudes();
    } catch (error) {
        mostrarToast(error.message, 'error');
        boton.disabled = false;
    }
}

// Sin id: crear (pide el primer administrador). Con id: editar datos.
function abrirModalIglesia(id) {
    const modal = document.getElementById('modalIglesia');
    if (!modal) return;

    // Si viene de una solicitud, quien la abre lo marca después
    solicitudDeAlta = null;

    const iglesia = id ? iglesiasCargadas.find(i => i.id === id) : null;
    const editando = !!iglesia;

    document.getElementById('modalIglesiaTitulo').textContent = editando ? 'Editar Iglesia' : 'Nueva Iglesia';
    document.getElementById('btnGuardarIglesia').textContent = editando ? 'Guardar cambios' : 'Crear iglesia';
    document.getElementById('iglesiaId').value = editando ? iglesia.id : '';
    document.getElementById('iglesiaNombre').value = editando ? iglesia.nombre : '';
    document.getElementById('iglesiaDepartamento').value = editando ? iglesia.departamento : '';
    document.getElementById('iglesiaAnciano').value = editando ? iglesia.anciano : '';

    const tiene = g => editando ? iglesia.grupos.some(x => x.id === g) : g === 'orquesta';
    document.getElementById('iglesiaGrupoOrquesta').checked = tiene('orquesta');
    document.getElementById('iglesiaGrupoCoro').checked = tiene('coro');

    document.getElementById('iglesiaBautismos').checked = editando ? iglesia.bautismos === true : false;
    // El máximo de usuarios lo fija solo el super administrador; una iglesia nueva arranca con 3
    document.getElementById('bloqueMaxUsuarios').hidden = !esSuperadmin;
    document.getElementById('iglesiaMaxUsuarios').value = editando ? (iglesia.maxUsuarios === null || iglesia.maxUsuarios === undefined ? '' : iglesia.maxUsuarios) : 3;
    renderDiasCulto(editando ? iglesia.diasCulto : [0, 2, 6]);
    renderDiasEnsayo(editando ? iglesia.diasEnsayo : []);

    document.getElementById('bloqueAdminIglesia').hidden = editando;
    // Crear las filiales junto con la central: solo al dar de alta una iglesia que no es filial
    document.getElementById('iglesiaTieneFiliales').checked = false;
    document.getElementById('listaFiliales').innerHTML = '';
    document.getElementById('bloqueListaFiliales').hidden = true;
    actualizarBloqueFiliales();
    document.getElementById('iglesiaAdminUsuario').value = '';
    document.getElementById('iglesiaAdminPassword').value = '';
    document.getElementById('bloqueActivaIglesia').hidden = !editando;
    document.getElementById('iglesiaActiva').checked = editando ? iglesia.activa : true;

    modal.classList.add('show');
    document.getElementById('iglesiaNombre').focus();
}

// Casillas de los días de culto; `marcados` son los que van tildados
function renderDiasCulto(marcados) {
    const cont = document.getElementById('iglesiaDias');
    if (!cont) return;
    const elegidos = Array.isArray(marcados) ? marcados : [];
    cont.innerHTML = NOMBRES_DIA.map((nombre, i) => `
        <label class="casilla casilla-dia">
            <input type="checkbox" name="diaCulto" value="${i}" ${elegidos.includes(i) ? 'checked' : ''}>
            <span>${nombre}</span>
        </label>`).join('');
}

// Casillas de los días de ensayo (opcionales)
function renderDiasEnsayo(marcados) {
    const cont = document.getElementById('iglesiaDiasEnsayo');
    if (!cont) return;
    const elegidos = Array.isArray(marcados) ? marcados : [];
    cont.innerHTML = NOMBRES_DIA.map((nombre, i) => `
        <label class="casilla casilla-dia">
            <input type="checkbox" value="${i}" ${elegidos.includes(i) ? 'checked' : ''}>
            <span>${nombre}</span>
        </label>`).join('');
}

async function guardarIglesia(e) {
    e.preventDefault();

    const id = document.getElementById('iglesiaId').value;
    const grupos = ['iglesiaGrupoOrquesta', 'iglesiaGrupoCoro']
        .map(i => document.getElementById(i))
        .filter(c => c.checked)
        .map(c => c.value);

    const dias = [...document.querySelectorAll('#iglesiaDias input:checked')].map(c => Number(c.value));

    const diasEnsayo = [...document.querySelectorAll('#iglesiaDiasEnsayo input:checked')].map(c => Number(c.value));

    const datos = {
        nombre: document.getElementById('iglesiaNombre').value.trim(),
        departamento: document.getElementById('iglesiaDepartamento').value.trim(),
        anciano: document.getElementById('iglesiaAnciano').value.trim(),
        grupos,
        dias_culto: dias,
        dias_ensayo: diasEnsayo,
        bautismos: document.getElementById('iglesiaBautismos').checked
    };

    if (esSuperadmin) {
        const maxTexto = document.getElementById('iglesiaMaxUsuarios').value.trim();
        const max = maxTexto === '' ? null : Number(maxTexto);
        if (max !== null && (!Number.isInteger(max) || max < 1 || max > 200)) { mostrarToast('El máximo de usuarios debe ser un número de 1 a 200', 'error'); return; }
        datos.max_usuarios = max;
    }

    if (!datos.nombre) { mostrarToast('Poné el nombre de la iglesia', 'error'); return; }
    if (!datos.departamento) { mostrarToast('Poné el departamento', 'error'); return; }
    if (!datos.anciano) { mostrarToast('Poné el anciano a cargo', 'error'); return; }
    if (grupos.length === 0) { mostrarToast('Elegí al menos un grupo: orquesta o coro', 'error'); return; }
    if (dias.length === 0) { mostrarToast('Elegí al menos un día de culto', 'error'); return; }
    if (diasEnsayo.length === 0) { mostrarToast('Elegí al menos un día de ensayo', 'error'); return; }

    if (id) {
        datos.activa = document.getElementById('iglesiaActiva').checked;
    } else {
        datos.admin_usuario = document.getElementById('iglesiaAdminUsuario').value.trim();
        datos.admin_password = document.getElementById('iglesiaAdminPassword').value;
        if (!datos.admin_usuario) { mostrarToast('Indicá el usuario administrador de la iglesia', 'error'); return; }
        if (datos.admin_password.length < 6) { mostrarToast('La contraseña debe tener al menos 6 caracteres', 'error'); return; }
        if (document.getElementById('iglesiaTieneFiliales').checked) {
            const filiales = leerFilialesDelFormulario();
            if (filiales.length === 0) { mostrarToast('Agregá al menos una filial o destildá "tiene filiales"', 'error'); return; }
            for (const f of filiales) {
                if (!f.nombre) { mostrarToast('Poné el nombre de cada filial', 'error'); return; }
            }
            datos.filiales = filiales;
        }
    }

    const boton = document.getElementById('btnGuardarIglesia');
    boton.disabled = true;
    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_URL}/iglesias${id ? '/' + id : ''}`, {
            method: id ? 'PUT' : 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(datos)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            mostrarToast(data.error || 'Ocurrió un error', 'error');
            return;
        }

        cerrarModal('modalIglesia');
        mostrarToast(id ? 'Iglesia actualizada' : `Iglesia ${datos.nombre} creada`, 'success');
        // El menú lateral (Filiales) y el selector de iglesias se rearman con lo nuevo
        if (typeof cargarConfigApp === 'function') cargarConfigApp();

        if (!id && solicitudDeAlta && data.iglesia) {
            await resolverSolicitud(solicitudDeAlta, 'aprobada', data.iglesia.id);
            solicitudDeAlta = null;
        }

        await cargarIglesias();

        // Si se editó la iglesia actual, su nombre y grupos pueden haber cambiado
        if (id && Number(id) === APP_CONFIG.id) {
            await cargarConfigApp();
            cargarConteosMiembros();
        } else if (!id) {
            // La lista del selector de la barra también cambia
            cargarConfigApp();
        }
    } catch (error) {
        console.error('❌ Error guardando iglesia:', error);
        mostrarToast('No se pudo guardar la iglesia', 'error');
    } finally {
        boton.disabled = false;
    }
}

// ===== CERRAR MODAL =====
function cerrarModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.classList.remove('show');
    }
}

// ===== CONFIGURAR EVENTOS =====
function configurarEventos() {
    // Cerrar modales al hacer clic fuera
    window.onclick = (event) => {
        const modales = ['modalNuevoUsuario', 'modalEditarUsuario', 'modalResetearPassword', 'modalIglesia'];
        modales.forEach(id => {
            const modal = document.getElementById(id);
            if (event.target === modal) {
                modal.classList.remove('show');
            }
        });
    };
}

console.log('✅ configuracion.js CARGADO');