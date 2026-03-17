// Guard de sesión (MVP)
(function() {
    if (!window.api || typeof window.api.getSession !== 'function') {
        window.location.href = 'login.html';
        return;
    }

    window.api.getSession()
        .then(function(s) {
            if (!s || !s.ok || !s.user || !s.user.username) {
                window.location.href = 'login.html';
                return;
            }
        })
        .catch(function() {
            window.location.href = 'login.html';
        });
})();

function $(sel) {
    return document.querySelector(sel);
}

const modeSel = $('#mode');
const idSel = $('#idSelect');
const catSel = $('#categorySelect');
const statusSel = $('#statusSelect');
const labelId = $('#label-id');
const btn = $('#btnQuery');
const btnCSV = $('#btnExportCSV');
const btnXLSX = $('#btnExportXLSX');
const btnPDF = $('#btnExportPDF');
const img = $('#chart');
const df = $('#date_from');
const dt = $('#date_to');
const chartType = $('#chartType');
const errorBox = $('#error');
const table = $('#dataTable');

const btnCompare = document.getElementById('btnCompare');

if (btnCompare) {
    btnCompare.addEventListener('click', async function() {
        try {
            if (!window.api || typeof window.api.openCompare !== 'function') {
                alert('No se pudo abrir comparativos. Revisa preload/api.');
                return;
            }

            const r = await window.api.openCompare();

            if (!r || !r.ok) {
                alert((r && r.error) ? r.error : 'Error desconocido');
            }
        } catch (e) {
            const msg = (e && e.message) ? e.message : String(e);
            alert('No se pudo abrir comparativos. ' + msg);
        }
    });
}

// El main process resuelve esta ruta al exportar el PDF, incluso empaquetado.
const LOGO_PATH = "./assets/LOGO_ICONET.png";

let lastData = [];
let lastTitle = 'ICONET REPORTS';
let lastChartBase64 = null;
let lastTable = null;

async function populate() {
    await refreshList();
    await refreshCategories();
}

async function refreshList() {
    idSel.innerHTML = '<option value="">Cargando...</option>';
    if (!window.glpi) {
        idSel.innerHTML = '<option value="">Error: window.glpi no existe</option>';
        return;
    }

    const mode = modeSel.value;
    const list = (mode === 'user') ?
        await window.glpi.listUsers() :
        await window.glpi.listGroups();

    idSel.innerHTML = '';

    for (let i = 0; i < list.length; i++) {
        const r = list[i];
        const o = document.createElement('option');
        o.value = r.id;
        o.textContent = r.id + ' · ' + r.name;
        idSel.appendChild(o);
    }

    labelId.textContent = (mode === 'user') ? 'Usuario' : 'Grupo';
}

async function refreshCategories() {
    if (!window.glpi) return;

    const cats = await window.glpi.listCategories();
    catSel.innerHTML = '<option value="">(Todas)</option>';

    for (let i = 0; i < cats.length; i++) {
        const c = cats[i];
        const o = document.createElement('option');
        o.value = c.id;
        o.textContent = c.name;
        catSel.appendChild(o);
    }
}

modeSel.addEventListener('change', function() {
    refreshList();
});

function getSelectedStatuses() {
    const val = statusSel.value;
    if (!val) return [];
    return [Number(val)];
}

function renderTicketTable(rows) {
    if (!rows || !rows.length) {
        table.innerHTML = '<thead><tr><th>Sin datos</th></tr></thead><tbody></tbody>';
        lastTable = null;
        return;
    }

    const headers = [
        'Ticket',
        'Asunto',
        'Fecha creación',
        'TTO interno',
        'TTR interno',
        'Min internos (TTR-TTO)'
    ];

    const bodyRows = [];
    for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        bodyRows.push([
            r.id,
            r.name,
            r.date,
            (r.tto_internal != null ? r.tto_internal : ''),
            (r.ttr_internal != null ? r.ttr_internal : ''),
            (r.min_internos != null ? r.min_internos : '')
        ]);
    }

    lastTable = { headers: headers, rows: bodyRows };

    const thead = '<thead><tr>' + headers.map(function(h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead>';

    let tbody = '<tbody>';
    for (let j = 0; j < bodyRows.length; j++) {
        const row = bodyRows[j];
        tbody += '<tr>' + row.map(function(c) { return '<td>' + c + '</td>'; }).join('') + '</tr>';
    }
    tbody += '</tbody>';

    table.innerHTML = thead + tbody;
}

btn.addEventListener('click', async function() {
    try {
        errorBox.classList.add('hidden');
        errorBox.textContent = '';

        const mode = modeSel.value;
        const id = idSel.value;

        if (!id) {
            alert('Selecciona un usuario o grupo');
            return;
        }

        const selectedText = idSel.options[idSel.selectedIndex] ? idSel.options[idSel.selectedIndex].textContent : String(id);
        lastTitle = 'ICONET REPORTS · ' + (mode === 'user' ? 'Usuario ' : 'Grupo ') + selectedText;

        const payload = {
            mode: mode,
            id: Number(id),
            date_from: df.value || null,
            date_to: dt.value || null,
            statuses: getSelectedStatuses(),
            category_id: catSel.value || null
        };

        // 1) Detalle por ticket (tabla + exportación)
        const ticketRows = await window.glpi.getTicketTimes(payload);
        lastData = ticketRows || [];
        renderTicketTable(lastData);

        // 2) Gráfica
        if (chartType.value === 'heatmap') {
            const rows = await window.glpi.getHeatmap(payload);

            if (rows && rows.length) {
                const ymSet = Array.from(new Set(rows.map(function(r) { return r.ym; })));
                const stSet = Array.from(new Set(rows.map(function(r) { return r.status; }))).sort(function(a, b) { return a - b; });

                const matrix = stSet.map(function(st) {
                    return ymSet.map(function(ym) {
                        const f = rows.find(function(r) { return r.ym === ym && r.status === st; });
                        return Number((f && f.cnt) ? f.cnt : 0);
                    });
                });

                const out = await window.glpi.makeChart({
                    type: 'heatmap',
                    title: 'Heatmap · Tickets por Mes y Status',
                    x_labels: ymSet,
                    y_labels: stSet.map(String),
                    matrix: matrix,
                    outName: 'chart.png'
                });

                if (out && out.ok && out.base64) {
                    lastChartBase64 = out.base64;
                    img.src = 'data:image/png;base64,' + out.base64;
                } else {
                    lastChartBase64 = null;
                    img.removeAttribute('src');
                    img.alt = 'Error generando gráfico';
                }
            } else {
                lastChartBase64 = null;
                img.removeAttribute('src');
                img.alt = 'Sin datos';
            }
        } else {
            const metrics = await window.glpi.getMetrics(payload);
            const d = (metrics && metrics.length) ? metrics[0] : null;

            if (d) {
                const series = [
                    { label: 'Asignados', value: Number(d.total_assigned || 0) },
                    { label: 'Resueltos/Cerrados', value: Number(d.solved_closed || 0) }
                ];

                const who = (mode === 'user') ? (d.technician_name || '') : (d.group_name || '');
                const title = (chartType.value === 'pie' ? 'Distribución' : 'KPI') + ' · ' + who;

                const out2 = await window.glpi.makeChart({
                    type: chartType.value,
                    title: title,
                    seriesLabel: 'Tickets',
                    data: series,
                    outName: 'chart.png'
                });

                if (out2 && out2.ok && out2.base64) {
                    lastChartBase64 = out2.base64;
                    img.src = 'data:image/png;base64,' + out2.base64;
                } else {
                    lastChartBase64 = null;
                    img.removeAttribute('src');
                    img.alt = 'Error generando gráfico';
                }
            } else {
                lastChartBase64 = null;
                img.removeAttribute('src');
                img.alt = 'Sin datos';
            }
        }
    } catch (err) {
        const msg = (err && err.message) ? err.message : String(err);
        errorBox.textContent = msg;
        errorBox.classList.remove('hidden');
    }
});

btnCSV.addEventListener('click', async function() {
    if (!lastData || !lastData.length) {
        alert('No hay datos que exportar');
        return;
    }
    const r = await window.glpi.exportCSV(lastData);
    if (r && r.ok && !r.canceled) alert('CSV guardado en: ' + r.file);
});

btnXLSX.addEventListener('click', async function() {
    if (!lastData || !lastData.length) {
        alert('No hay datos que exportar');
        return;
    }
    const r = await window.glpi.exportXLSX(lastData, 'Reporte');
    if (r && r.ok && !r.canceled) alert('Excel guardado en: ' + r.file);
});

btnPDF.addEventListener('click', async function() {
    if (!lastData || !lastData.length) {
        alert('No hay datos que exportar');
        return;
    }
    const r = await window.glpi.exportPDF({
        rows: lastData,
        title: lastTitle,
        logoPath: LOGO_PATH,
        chartBase64: lastChartBase64,
        table: lastTable
    });
    if (r && r.ok && !r.canceled) alert('PDF guardado en: ' + r.file);
});

populate();
