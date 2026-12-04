// ===== MOVIMIENTOS DEL SISTEMA (solo super administrador) =====
// Quién hizo qué y cuándo: sesiones, asistencia, integrantes, usuarios, iglesias...

let movimientosPagina = 1;
let movimientosCategoriasArmadas = false;

async function cargarMovimientos(pagina = 1) {
    if (!esSuperadmin) return;
    const tbody = document.getElementById('movimientosTableBody');
    if (!tbody) return;

    movimientosPagina = pagina;
    armarFiltrosMovimientos();

    const params = new URLSearchParams({ pagina });
    const iglesia = document.getElementById('movimientosIglesia').value;
    const categoria = document.getElementById('movimientosCategoria').value;
    const usuario = document.getElementById('movimientosUsuario').value.trim();
    if (iglesia) params.set('iglesia_id', iglesia);
    if (categoria) params.set('categoria', categoria);
    if (usuario) params.set('usuario', usuario);

    try {
        const r = await fetch(`${API_URL}/movimientos?${params}`, {
            headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
        });
        if (!r.ok) throw new Error('No se pudieron cargar');
        const datos = await r.json();

        if (!movimientosCategoriasArmadas) {
            const select = document.getElementById('movimientosCategoria');
            Object.entries(datos.categorias).forEach(([clave, nombre]) => {
                select.insertAdjacentHTML('beforeend', `<option value="${clave}">${escaparHtml(nombre)}</option>`);
            });
            movimientosCategoriasArmadas = true;
        }

        renderizarMovimientos(datos);
    } catch (e) {
        console.error('❌ Error cargando movimientos:', e);
        document.querySelectorAll('.dia-movimientos').forEach(b => b.remove());
        tbody.hidden = false;
        document.getElementById('movimientosAcciones').hidden = true;
        tbody.innerHTML = '<tr><td colspan="3" class="tabla-vacia">No se pudieron cargar los movimientos</td></tr>';
    }
}

// El filtro de iglesias se arma con las que ya conoce la pantalla
function armarFiltrosMovimientos() {
    const select = document.getElementById('movimientosIglesia');
    if (!select || select.options.length - 1 === iglesiasCargadas.length) return;
    const elegida = select.value;
    select.innerHTML = '<option value="">Todas las iglesias</option>' +
        iglesiasCargadas.map(i => `<option value="${i.id}">${escaparHtml(i.nombre)}</option>`).join('');
    select.value = elegida;
}

// Los movimientos se agrupan por día: cada día es una franja que se abre y se cierra,
// y dentro de ella cada movimiento ocupa una sola línea compacta.
// Los días que ya se abrieron o cerraron a mano se recuerdan al cambiar de página.
const diasMovimientosAbiertos = new Map();

function nombreDiaMovimiento(dia) {
    const f = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    const hoy = new Date();
    const ayer = new Date();
    ayer.setDate(hoy.getDate() - 1);
    if (dia === f(hoy)) return 'Hoy';
    if (dia === f(ayer)) return 'Ayer';
    return dia;
}

function renderizarMovimientos({ total, pagina, porPagina, movimientos }) {
    const tbody = document.getElementById('movimientosTableBody');
    const paginacion = document.getElementById('movimientosPaginacion');

    document.querySelectorAll('.dia-movimientos').forEach(b => b.remove());
    tbody.hidden = movimientos.length > 0;
    document.getElementById('movimientosAcciones').hidden = movimientos.length === 0;
    if (movimientos.length === 0) {
        tbody.innerHTML = '<tr><td colspan="3" class="tabla-vacia">No hay movimientos para los filtros elegidos</td></tr>';
    } else {
        const dias = [];
        movimientos.forEach(m => {
            const [dia, hora] = String(m.cuando).split(' ');
            let grupo = dias[dias.length - 1];
            if (!grupo || grupo.dia !== dia) dias.push(grupo = { dia, filas: [] });
            grupo.filas.push({ ...m, hora: (hora || '').slice(0, 5) });
        });
        tbody.innerHTML = '';
        dias.forEach((g, i) => {
            // Por defecto solo el primer día (el más reciente) queda abierto
            const abierto = diasMovimientosAbiertos.has(g.dia) ? diasMovimientosAbiertos.get(g.dia) : i === 0;
            const bloque = document.createElement('tbody');
            bloque.className = 'dia-movimientos' + (abierto ? ' abierto' : '');
            bloque.dataset.dia = g.dia;
            bloque.innerHTML = `
            <tr class="dia-movimientos-cabecera" onclick="alternarDiaMovimientos(this.parentElement)">
                <td colspan="3"><div class="seccion-rep-titulo">
                    <svg class="seccion-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"></polyline></svg>
                    <span class="seccion-nombre">${escaparHtml(nombreDiaMovimiento(g.dia))}</span>
                    <span class="seccion-rep-n">${g.filas.length}</span>
                    ${nombreDiaMovimiento(g.dia) !== g.dia ? `<span class="ayuda-campo">${escaparHtml(g.dia)}</span>` : ''}
                </div></td>
            </tr>` + g.filas.map(m => `
            <tr class="movimiento-fila">
                <td class="celda-detalle movimiento-fecha">${escaparHtml(m.hora)}</td>
                <td class="movimiento-quien"><b>${escaparHtml(m.usuario) || '—'}</b>${m.iglesia_nombre ? `<span>${escaparHtml(m.iglesia_nombre)}</span>` : ''}</td>
                <td class="movimiento-que"><b>${escaparHtml(m.accion)}</b>${m.detalle ? `<span>${escaparHtml(m.detalle)}</span>` : ''}</td>
            </tr>`).join('');
            tbody.parentElement.appendChild(bloque);
        });
    }

    const paginas = Math.max(1, Math.ceil(total / porPagina));
    document.getElementById('movimientosResumen').textContent =
        total === 0 ? '' : `${total} movimiento${total === 1 ? '' : 's'} · página ${pagina} de ${paginas}`;
    document.getElementById('movimientosAnterior').disabled = pagina <= 1;
    document.getElementById('movimientosSiguiente').disabled = pagina >= paginas;
    paginacion.hidden = total <= porPagina;
}

function alternarDiaMovimientos(bloque) {
    const abrir = !bloque.classList.contains('abierto');
    bloque.classList.toggle('abierto', abrir);
    diasMovimientosAbiertos.set(bloque.dataset.dia, abrir);
}

function expandirDiasMovimientos(abrir) {
    document.querySelectorAll('.dia-movimientos').forEach(b => {
        b.classList.toggle('abierto', abrir);
        diasMovimientosAbiertos.set(b.dataset.dia, abrir);
    });
}

console.log('✅ movimientos.js CARGADO');
