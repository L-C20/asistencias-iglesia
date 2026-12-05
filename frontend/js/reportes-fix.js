// ===== TABLA DE REPORTE =====
// Secciones colapsables por instrumento, una columna por día, subtotales por
// sección y totales generales al pie.

// Ensayos y bautismos pueden caer cualquier día, no solo en los de culto
const DIAS_ABREVIADOS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

// Qué secciones dejó abiertas el usuario; sobrevive a cambios de semana y filtros
const seccionesAbiertas = new Set();

window.actualizarHeaderTabla = function() {
    const headEl = document.getElementById('tablaDetalleHead');
    if (!headEl) return;

    const fechasCulto = window.obtenerFechasCultoDeSemana();
    const fechasConDatos = new Set((window.datosReporte || []).filter(d => d.fecha).map(d => d.fecha.split('T')[0]));

    let html = `<tr><th>Apellido y Nombre</th><th>${grupoInfo(grupoReporte).categoria}</th>${grupoReporte === 'orquesta' ? '<th>Examen</th>' : ''}`;
    const notasSemana = [];

    fechasCulto.forEach(fecha => {
        const dia = new Date(fecha + 'T00:00:00');
        const abr = DIAS_ABREVIADOS[dia.getDay()];
        const ddmm = `${String(dia.getDate()).padStart(2, '0')}/${String(dia.getMonth() + 1).padStart(2, '0')}`;
        // Mirando otra iglesia es solo lectura: no se ofrece eliminar
        const acciones = fechasConDatos.has(fecha) && !iglesiaConsultada
            ? `<button type="button" class="col-dia-editar" title="Editar la asistencia de esta fecha" aria-label="Editar la asistencia del ${ddmm}" onclick="editarAsistenciaFecha('${fecha}')">
                   <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                       <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path>
                   </svg>
               </button>
               <button type="button" class="col-dia-borrar solo-admin" title="Eliminar este evento" onclick="eliminarEvento('${fecha}')">
                   <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                       <polyline points="3 6 5 6 21 6"></polyline>
                       <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                   </svg>
               </button>`
            : '';
        // La nota completa va arriba de la tabla; en la columna solo una marca
        const nota = ((window.descripcionesReporte || {})[tipoEventoActual] || {})[fecha];
        if (nota) notasSemana.push({ abr, ddmm, nota });
        const marcaNota = nota
            ? `<span class="col-dia-marca-nota" title="${escaparHtml(nota)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="13" y2="17"></line></svg></span>`
            : '';
        html += `<th class="col-dia ${nota ? 'con-nota' : ''}"><span class="col-dia-nombre">${abr}${marcaNota}</span><span class="col-dia-fecha">${ddmm}</span><span class="col-dia-acciones">${acciones}</span></th>`;
    });

    headEl.innerHTML = html + '</tr>';

    // Quién cargó cada fecha (solo el super administrador recibe el dato)
    const bloqueCargas = document.getElementById('cargasSemana');
    const listaCargas = document.getElementById('cargasSemanaLista');
    const cargas = window.cargasReporte && window.cargasReporte[tipoEventoActual];
    if (bloqueCargas && listaCargas) {
        const filas = fechasCulto.filter(f => cargas && cargas[f]).map(fecha => {
            const dia = new Date(fecha + 'T00:00:00');
            const etiqueta = `${DIAS_ABREVIADOS[dia.getDay()]} ${String(dia.getDate()).padStart(2, '0')}/${String(dia.getMonth() + 1).padStart(2, '0')}`;
            const quienes = cargas[fecha].map(c => c.quien
                ? `${escaparHtml(c.quien)} <span class="carga-cuando">· ${c.cuando || ''}</span>`
                : '<span class="carga-cuando">Sin dato (cargada antes de este control)</span>').join('<br>');
            return `<div class="nota-semana"><span class="nota-semana-dia">${etiqueta}</span><span class="nota-semana-texto">${quienes}</span></div>`;
        });
        bloqueCargas.hidden = filas.length === 0;
        listaCargas.innerHTML = filas.join('');
    }

    const bloque = document.getElementById('notasSemana');
    const cont = document.getElementById('notasSemanaLista');
    if (bloque && cont) {
        bloque.hidden = notasSemana.length === 0;
        cont.innerHTML = notasSemana.map(n =>
            `<div class="nota-semana"><span class="nota-semana-dia">${n.abr} ${n.ddmm}</span><span class="nota-semana-texto">${escaparHtml(n.nota)}</span></div>`
        ).join('');
    }
};

// Estado de un registro como P / A / AJ
function estadoDe(registro) {
    if (!registro) return null;
    if (registro.justified) return 'AJ';
    return registro.presente ? 'P' : 'A';
}

// La marca de una celda; un AJ con motivo se puede tocar para leerlo
function marcaDeCelda(estado, clase, motivo, quien) {
    if (!motivo) return `<span class="marca ${clase}">${estado || '—'}</span>`;
    return `<span class="marca ${clase} con-motivo" title="${escaparHtml(motivo)}"
        data-quien="${escaparHtml(quien)}" data-motivo="${escaparHtml(motivo)}"
        onclick="verMotivo(this)">${estado}</span>`;
}

window.verMotivo = function(marca) {
    mostrarToast(`${marca.dataset.quien}: ${marca.dataset.motivo}`, 'info');
};

// Cuenta P/A/AJ de un conjunto de registros para una fecha
function contar(registros, fecha) {
    const c = { P: 0, A: 0, AJ: 0 };
    registros.forEach(r => {
        if (r.fecha.split('T')[0] !== fecha) return;
        c[estadoDe(r)]++;
    });
    return c;
}

function chipsSubtotal(c, total) {
    const marcados = c.P + c.A + c.AJ;
    if (marcados === 0) return '<span class="marca marca-vacia">—</span>';
    let html = '';
    if (c.P)  html += `<span class="sub sub-p"  title="Presentes">${c.P}</span>`;
    if (c.A)  html += `<span class="sub sub-a"  title="Ausentes">${c.A}</span>`;
    if (c.AJ) html += `<span class="sub sub-aj" title="Justificados">${c.AJ}</span>`;
    const sinMarcar = total - marcados;
    if (sinMarcar > 0) html += `<span class="sub sub-sin" title="Sin marcar">${sinMarcar}</span>`;
    return html;
}

// filas: integrantes a listar (ya filtrados); registros: asistencias de la semana;
// integrantes: todos, para los totales del evento completo; busqueda: si hay texto
window.generarTablaHorizontal = function({ filas, registros, integrantes, busqueda }) {
    window.actualizarHeaderTabla();

    const fechasCulto = window.obtenerFechasCultoDeSemana();
    // La orquesta suma la columna del examen de ingreso
    const columnasDatos = grupoReporte === 'orquesta' ? 3 : 2;
    const nColumnas = columnasDatos + fechasCulto.length;

    // Agrupar filas visibles y el universo de integrantes por sección (instrumento o cuerda)
    const { grupos: visiblesPorInst, orden } = agruparPorSeccion(grupoReporte, filas);
    const todosPorInst = agruparPorSeccion(grupoReporte, integrantes).grupos;

    let html = '';

    orden.forEach(instrumento => {
        const visibles = visiblesPorInst[instrumento];
        const todos = todosPorInst[instrumento] || [];
        const idsDeSeccion = new Set(todos.map(m => m.id));
        const registrosSeccion = registros.filter(r => idsDeSeccion.has(r.id));

        // Con búsqueda activa se abren las secciones que coinciden
        const abierta = busqueda || seccionesAbiertas.has(instrumento);

        html += `<tbody class="seccion-rep ${abierta ? 'abierta' : ''}" data-instrumento="${escaparHtml(instrumento)}">`;
        html += `<tr class="seccion-rep-cabecera" onclick="toggleSeccionReporte(this.parentElement)">`;
        html += `<td colspan="${columnasDatos}"><div class="seccion-rep-titulo">
                    <svg class="seccion-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"></polyline></svg>
                    <span class="seccion-nombre">${escaparHtml(instrumento)}</span>
                    <span class="seccion-rep-n">${todos.length}</span>
                 </div></td>`;
        fechasCulto.forEach(fecha => {
            html += `<td class="celda-sub">${chipsSubtotal(contar(registrosSeccion, fecha), todos.length)}</td>`;
        });
        html += '</tr>';

        visibles.forEach(miembro => {
            const nombreCompleto = `${miembro.nombre}${miembro.apellido ? ' ' + miembro.apellido : ''}`;
            html += '<tr class="miembro-fila">';
            html += `<td class="celda-nombre"><span class="nombre-con-descarga"><span class="nombre-texto">${escaparHtml(nombreCompleto)}</span><button type="button" class="btn-descargar-integrante" data-id="${miembro.id}" data-nombre="${escaparHtml(nombreCompleto)}" onclick="abrirDescargaIntegrante(this)" title="Descargar la asistencia de este integrante" aria-label="Descargar la asistencia de ${escaparHtml(nombreCompleto)}">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
            </button></span></td>`;
            html += `<td class="celda-detalle">${escaparHtml(miembro.seccion) || '—'}</td>`;
            if (grupoReporte === 'orquesta') html += `<td class="celda-examen">${textoRindio(miembro.rindio, true) || '—'}</td>`;
            fechasCulto.forEach(fecha => {
                const registro = registros.find(d => d.id == miembro.id && d.fecha.split('T')[0] === fecha);
                const estado = estadoDe(registro);
                const clase = estado ? `marca-${estado.toLowerCase()}` : 'marca-vacia';
                const motivo = estado === 'AJ' ? (registro.nota || '') : '';
                html += `<td class="celda-marca">${marcaDeCelda(estado, clase, motivo, nombreCompleto)}</td>`;
            });
            html += '</tr>';
        });

        html += '</tbody>';
    });

    // Totales del evento completo, independientes de búsqueda y filtros
    html += '<tfoot><tr class="fila-total">';
    html += `<td colspan="${columnasDatos}"><div class="seccion-rep-titulo"><span class="seccion-nombre">Total</span><span class="seccion-rep-n">${integrantes.length}</span></div></td>`;
    fechasCulto.forEach(fecha => {
        html += `<td class="celda-sub">${chipsSubtotal(contar(registros, fecha), integrantes.length)}</td>`;
    });
    html += '</tr></tfoot>';

    return html;
};

window.toggleSeccionReporte = function(tbody) {
    const inst = tbody.dataset.instrumento;
    const abrir = !tbody.classList.contains('abierta');
    tbody.classList.toggle('abierta', abrir);
    if (abrir) seccionesAbiertas.add(inst); else seccionesAbiertas.delete(inst);
};

window.expandirSeccionesReporte = function(abrir) {
    document.querySelectorAll('.seccion-rep').forEach(tb => {
        tb.classList.toggle('abierta', abrir);
        if (abrir) seccionesAbiertas.add(tb.dataset.instrumento); else seccionesAbiertas.delete(tb.dataset.instrumento);
    });
};
