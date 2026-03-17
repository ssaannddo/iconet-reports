
(function() {
    const $ = function(sel) { return document.querySelector(sel); };

    const errorEl = $('#error');

    function setError(msg) {
        if (!errorEl) return;
        errorEl.textContent = msg || '';
        if (msg) errorEl.classList.remove('hidden');
        else errorEl.classList.add('hidden');
    }

    function escapeHtml(v) {
        const s = String(v === null || v === undefined ? '' : v);
        return s
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function renderTable(tableEl, headers, rows) {
        if (!tableEl) return;

        if (!headers || !headers.length) {
            tableEl.innerHTML = '<thead><tr><th>Sin datos</th></tr></thead><tbody></tbody>';
            return;
        }

        const thead = '<thead><tr>' + headers.map(function(h) { return '<th>' + escapeHtml(h) + '</th>'; }).join('') + '</tr></thead>';
        const body = (rows || []).map(function(r) {
            return '<tr>' + r.map(function(c) { return '<td>' + escapeHtml(c) + '</td>'; }).join('') + '</tr>';
        }).join('');

        tableEl.innerHTML = thead + '<tbody>' + body + '</tbody>';
    }

    function getSelectedValues(selectEl) {
        if (!selectEl) return [];
        const out = [];
        const opts = selectEl.selectedOptions;
        for (let i = 0; i < opts.length; i++) out.push(opts[i].value);
        return out;
    }

    function toUserIds(selectEl) {
        const vals = getSelectedValues(selectEl);
        const out = [];
        for (let i = 0; i < vals.length; i++) {
            const n = Number(vals[i]);
            if (Number.isFinite(n) && n > 0) out.push(n);
        }
        return out;
    }

    function getStatuses(statusSel) {
        if (!statusSel) return [];
        const v = String(statusSel.value || '');
        if (!v) return [];
        const n = Number(v);
        return Number.isFinite(n) ? [n] : [];
    }

    // Chart helper: intenta bar, si no, pie
    async function makeChartSafe(imgEl, title, series, opts) {
        opts = opts || {};

        if (!window.api || typeof window.api.pyChart !== 'function') {
            throw new Error('API pyChart no disponible. Revisa preload/main.');
        }

        const payload = {
            type: opts.type || 'bar',
            title: title,
            seriesLabel: opts.seriesLabel || 'Valor',
            data: series,
            outName: opts.outName || 'chart.png',

            // para escala fija y labels PDF-friendly
            yMin: (opts.yMin === undefined ? null : opts.yMin),
            yMax: (opts.yMax === undefined ? null : opts.yMax),
            xLabelWrap: opts.xLabelWrap || 12,
            xLabelMaxLen: opts.xLabelMaxLen || 25
        };

        const r = await window.api.pyChart(payload);
        if (!r || !r.ok) throw new Error((r && r.error) ? r.error : 'Error generando gráfica');

        imgEl.src = 'data:image/png;base64,' + r.base64;
        imgEl.alt = title;
        return r.base64;
    }


    // UI refs
    const btnConsult = $('#btnConsult');
    const btnExportPDF = $('#btnExportPDF');

    const df = $('#date_from');
    const dt = $('#date_to');
    const statusSel = $('#statusSelect');
    const usersSel = $('#usersSelect');

    const tabs = Array.prototype.slice.call(document.querySelectorAll('.tab'));
    const panels = {
        glpi: $('#panel-glpi'),
        bit: $('#panel-bit'),
        eval: $('#panel-eval'),
        global: $('#panel-global')
    };

    const tblGlpi = $('#tblGlpi');
    const tblBit = $('#tblBit');
    const tblEval = $('#tblEval');
    const tblGlobal = $('#tblGlobal');

    const chartGlpi = $('#chartGlpi');
    const chartBit = $('#chartBit');
    const chartEval = $('#chartEval');
    const chartGlobal = $('#chartGlobal');

    const bitCats = $('#bitCats');

    // Logo para PDF
    const LOGO_PATH = "./assets/LOGO_ICONET.png";

    let activeTab = 'glpi';
    let lastTable = null;
    let lastChartBase64 = null;
    let lastRows = [];
    let lastTitle = 'ICONET REPORTS · Comparativos';

    function activateTab(name) {
        activeTab = name;

        for (let i = 0; i < tabs.length; i++) {
            const t = tabs[i];
            const isActive = (t.dataset.tab === name);
            if (isActive) t.classList.add('active');
            else t.classList.remove('active');
        }

        const keys = Object.keys(panels);
        for (let j = 0; j < keys.length; j++) {
            const k = keys[j];
            const p = panels[k];
            if (!p) continue;
            if (k === name) p.classList.add('active');
            else p.classList.remove('active');
        }
    }

    for (let i = 0; i < tabs.length; i++) {
        (function(t) {
            t.addEventListener('click', function() {
                activateTab(t.dataset.tab);
            });
        })(tabs[i]);
    }

    // Session gate
    async function requireSessionOrRedirect() {
        if (!window.api || typeof window.api.getSession !== 'function') {
            window.location.href = 'login.html';
            return null;
        }
        const s = await window.api.getSession();
        if (!s || !s.ok || !s.user || !s.user.username) {
            window.location.href = 'login.html';
            return null;
        }
        return s.user;
    }

    // Load users list
    async function loadUsers() {
        if (!window.glpi || typeof window.glpi.listUsers !== 'function') {
            throw new Error('listUsers no disponible. Revisa preload.js y db:listUsers.');
        }
        const users = await window.glpi.listUsers();
        usersSel.innerHTML = '';

        for (let i = 0; i < users.length; i++) {
            const u = users[i];
            const o = document.createElement('option');
            o.value = String(u.id);
            o.textContent = String(u.id) + ' · ' + String(u.name);
            usersSel.appendChild(o);
        }

        const opts = usersSel.options;
        for (let j = 0; j < opts.length && j < 3; j++) opts[j].selected = true;
    }

    // Load bitácora names
    async function loadBitacorasIfAllowed() {
        if (!bitCats) return;
        bitCats.innerHTML = '';

        if (!window.api || typeof window.api.listBitacoraCategoryNames !== 'function') {
            // no permitido 
            return;
        }

        const r = await window.api.listBitacoraCategoryNames();
        if (!r || !r.ok) return;

        const rows = r.rows || [];
        for (let i = 0; i < rows.length; i++) {
            const name = String(rows[i].name || '');
            const o = document.createElement('option');
            o.value = name;
            o.textContent = name;
            bitCats.appendChild(o);
        }

        // Selección default: los 3 clave si existen, si no, todo.
        const want = { 'BITACORA_ASPEL': true, 'BITACORA_SOPORTE': true, 'BITACORA SITIO': true };
        let found = 0;
        for (let j = 0; j < bitCats.options.length; j++) {
            const opt = bitCats.options[j];
            if (want[String(opt.value)]) {
                opt.selected = true;
                found++;
            }
        }
        if (!found) {
            for (let k = 0; k < bitCats.options.length; k++) bitCats.options[k].selected = true;
        }
    }

    // Data calls
    function getPayloadBase() {
        const userIds = toUserIds(usersSel);
        const date_from = df && df.value ? df.value : null;
        const date_to = dt && dt.value ? dt.value : null;
        const statuses = getStatuses(statusSel);
        return { userIds: userIds, date_from: date_from, date_to: date_to, statuses: statuses };
    }

    async function queryGlpiNormal() {
        if (!window.api || typeof window.api.getGlpiNormalCompare !== 'function') {
            throw new Error('API getGlpiNormalCompare no disponible. Revisa preload.js y main.js.');
        }

        const p = getPayloadBase();
        const r = await window.api.getGlpiNormalCompare(p);
        if (!r || !r.ok) throw new Error((r && r.error) ? r.error : 'Error GLPI compare');

        const rows = r.rows || [];
        lastRows = rows;

        const headers = ['Usuario', 'Total', 'Cerrados', 'Prom. min internos'];
        const body = rows.map(function(x) {
            return [
                x.user_name || '',
                String(x.total_tickets || 0),
                String(x.closed_count || 0),
                (x.avg_min_internal === null || x.avg_min_internal === undefined) ? '' : Number(x.avg_min_internal).toFixed(1)
            ];
        });

        renderTable(tblGlpi, headers, body);

        // Chart = cerrados por usuario
        const series = rows.map(function(x) {
            return { label: String(x.user_name || ''), value: Number(x.closed_count || 0) };
        });

        lastChartBase64 = await makeChartSafe(chartGlpi, 'GLPI Normal · Cerrados por usuario', series);

        lastTable = { headers: headers, rows: body };
        lastTitle = 'ICONET REPORTS · Comparativos · GLPI Normal';
    }

    async function queryBitacoras() {
        if (!window.api || typeof window.api.getBitacoraCompare !== 'function') {
            throw new Error('API getBitacoraCompare no disponible. Revisa preload.js y main.js.');
        }

        const p = getPayloadBase();
        p.bitNames = getSelectedValues(bitCats);

        if (!p.bitNames || !p.bitNames.length) {
            renderTable(tblBit, ['Aviso'], [
                ['Selecciona al menos una categoría Bitácora.']
            ]);
            chartBit.removeAttribute('src');
            chartBit.alt = 'Sin datos';
            return;
        }

        const r = await window.api.getBitacoraCompare(p);
        if (!r || !r.ok) throw new Error((r && r.error) ? r.error : 'Error Bitácoras compare');

        const rows = r.rows || [];
        lastRows = rows;

        const headers = ['Usuario', 'Total', 'Cerrados', 'Prom. min internos'];
        const body = rows.map(function(x) {
            return [
                x.user_name || '',
                String(x.total_tickets || 0),
                String(x.closed_count || 0),
                (x.avg_min_internal === null || x.avg_min_internal === undefined) ? '' : Number(x.avg_min_internal).toFixed(1)
            ];
        });

        renderTable(tblBit, headers, body);

        const series = rows.map(function(x) {
            return { label: String(x.user_name || ''), value: Number(x.closed_count || 0) };
        });

        lastChartBase64 = await makeChartSafe(chartBit, 'Bitácoras · Cerrados por usuario', series);

        lastTable = { headers: headers, rows: body };
        lastTitle = 'ICONET REPORTS · Comparativos · Bitácoras';
    }

    function pickLatestPeriodo(evalRows) {
        // Ordena desc por periodo (string) y toma el primero
        const periods = {};
        for (let i = 0; i < evalRows.length; i++) {
            const p = String(evalRows[i].periodo || '');
            if (p) periods[p] = true;
        }
        const list = Object.keys(periods);
        list.sort(function(a, b) { return a < b ? 1 : (a > b ? -1 : 0); });
        return list.length ? list[0] : '';
    }

    async function queryEvaluaciones() {
        if (!window.api || typeof window.api.getEvaluacionesCompare !== 'function') {
            throw new Error('API getEvaluacionesCompare no disponible. Revisa preload.js y main.js.');
        }

        const p = getPayloadBase();
        const r = await window.api.getEvaluacionesCompare(p);
        if (!r || !r.ok) throw new Error((r && r.error) ? r.error : 'Error Evaluaciones compare');

        const rows = r.rows || [];
        lastRows = rows;

        if (!rows.length) {
            renderTable(tblEval, ['Aviso'], [
                ['Sin evaluaciones en el rango seleccionado.']
            ]);
            chartEval.removeAttribute('src');
            chartEval.alt = 'Sin datos';
            lastTable = {
                headers: ['Aviso'],
                rows: [
                    ['Sin evaluaciones']
                ]
            };
            lastChartBase64 = null;
            lastTitle = 'ICONET REPORTS · Comparativos · Evaluaciones';
            return;
        }

        const latest = pickLatestPeriodo(rows);
        const filtered = latest ? rows.filter(function(x) { return String(x.periodo || '') === latest; }) : rows;

        const headers = ['Usuario', 'Periodo', 'Evaluaciones', 'Promedio', 'SAE', 'COI', 'NOI', 'CAJA', 'BANCO', 'PROD', 'FACTURE', 'NOI_ASISTENTE'];
        const body = filtered.map(function(x) {
            return [
                x.user_name || x.empleado || '',
                x.periodo || '',
                String(x.evaluaciones || 0),
                (x.promedio_general === null || x.promedio_general === undefined) ? '' : Number(x.promedio_general).toFixed(2),
                (x.avg_SAE == null ? '' : String(x.avg_SAE)),
                (x.avg_COI == null ? '' : String(x.avg_COI)),
                (x.avg_NOI == null ? '' : String(x.avg_NOI)),
                (x.avg_CAJA == null ? '' : String(x.avg_CAJA)),
                (x.avg_BANCO == null ? '' : String(x.avg_BANCO)),
                (x.avg_PROD == null ? '' : String(x.avg_PROD)),
                (x.avg_FACTURE == null ? '' : String(x.avg_FACTURE)),
                (x.avg_NOI_ASISTENTE == null ? '' : String(x.avg_NOI_ASISTENTE))
            ];
        });

        renderTable(tblEval, headers, body);

        // Chart: promedio_general por usuario (0..100)
        const series = filtered.map(function(x) {
            const v = Number(x.promedio_general || 0);
            return { label: String(x.user_name || x.empleado || ''), value: v };
        });

        lastChartBase64 = await makeChartSafe(
            chartEval,
            'Evaluaciones · Promedio general (0..100) · ' + (latest || ''),
            series, {
                yMin: 0,
                yMax: 100,
                seriesLabel: 'Conocimiento (0..100)',
                xLabelWrap: 10,
                xLabelMaxLen: 18
            }
        );


        lastTable = { headers: headers, rows: body };
        lastTitle = 'ICONET REPORTS · Comparativos · Evaluaciones';
    }

    function calcGlobal(glpiRows, bitRows, evalRowsLatest) {
        // Normaliza global por máximo 

        const map = {};

        function upsert(name) {
            if (!map[name]) {
                map[name] = {
                    user_name: name,
                    glpi_closed: 0,
                    glpi_avg: null,
                    bit_closed: 0,
                    bit_avg: null,
                    eval_avg: null,
                    score: 0
                };
            }
            return map[name];
        }

        // GLPI
        for (let i = 0; i < glpiRows.length; i++) {
            const r = glpiRows[i];
            const name = String(r.user_name || '');
            const o = upsert(name);
            o.glpi_closed = Number(r.closed_count || 0);
            o.glpi_avg = (r.avg_min_internal == null ? null : Number(r.avg_min_internal));
        }

        // BIT
        for (let j = 0; j < bitRows.length; j++) {
            const r2 = bitRows[j];
            const name2 = String(r2.user_name || '');
            const o2 = upsert(name2);
            o2.bit_closed = Number(r2.closed_count || 0);
            o2.bit_avg = (r2.avg_min_internal == null ? null : Number(r2.avg_min_internal));
        }

        // EVAL (promedio_general)
        for (let k = 0; k < evalRowsLatest.length; k++) {
            const r3 = evalRowsLatest[k];
            const name3 = String(r3.user_name || r3.empleado || '');
            const o3 = upsert(name3);
            o3.eval_avg = (r3.promedio_general == null ? null : Number(r3.promedio_general));
        }

        // Máximos para normalizar a 0..100
        let maxGlpi = 0,
            maxBit = 0;
        const names = Object.keys(map);
        for (let t = 0; t < names.length; t++) {
            const o4 = map[names[t]];
            if (o4.glpi_closed > maxGlpi) maxGlpi = o4.glpi_closed;
            if (o4.bit_closed > maxBit) maxBit = o4.bit_closed;
        }
        if (maxGlpi <= 0) maxGlpi = 1;
        if (maxBit <= 0) maxBit = 1;

        // Ponderación: 50/30/20
        for (let t2 = 0; t2 < names.length; t2++) {
            const o5 = map[names[t2]];

            const glpiScore = (o5.glpi_closed / maxGlpi) * 100;
            const bitScore = (o5.bit_closed / maxBit) * 100;
            const evalScore = (o5.eval_avg == null ? 0 : Math.max(0, Math.min(Number(o5.eval_avg), 100)));

            const score = (0.5 * glpiScore) + (0.3 * bitScore) + (0.2 * evalScore);
            o5.score = Math.max(0, Math.min(score, 100));
        }

        // array
        const out = [];
        for (let i2 = 0; i2 < names.length; i2++) out.push(map[names[i2]]);
        out.sort(function(a, b) { return Number(b.score) - Number(a.score); });
        return out;
    }

    async function queryGlobal() {
        // Global requiere consultar las 3 (si no hay permisos, main responde FORBIDDEN)
        const base = getPayloadBase();

        // GLPI
        const g = await window.api.getGlpiNormalCompare(base);
        if (!g || !g.ok) throw new Error((g && g.error) ? g.error : 'Error GLPI en Global');
        const glpiRows = g.rows || [];

        // BIT
        const bPayload = {
            userIds: base.userIds,
            date_from: base.date_from,
            date_to: base.date_to,
            statuses: base.statuses,
            bitNames: getSelectedValues(bitCats)
        };

        let bitRows = [];
        const b = await window.api.getBitacoraCompare(bPayload);
        if (b && b.ok) bitRows = b.rows || [];
        else bitRows = [];

        // EVAL
        const e = await window.api.getEvaluacionesCompare(base);
        let evalRows = [];
        if (e && e.ok) evalRows = e.rows || [];
        else evalRows = [];

        // Latest periodo
        const latest = pickLatestPeriodo(evalRows);
        const evalLatest = latest ? evalRows.filter(function(x) { return String(x.periodo || '') === latest; }) : evalRows;

        const global = calcGlobal(glpiRows, bitRows, evalLatest);

        const headers = ['Usuario', 'GLPI cerrados', 'BIT cerrados', 'Eval promedio', 'Score (0..100)'];
        const body = global.map(function(x) {
            return [
                x.user_name,
                String(x.glpi_closed || 0),
                String(x.bit_closed || 0),
                (x.eval_avg == null ? '' : String(x.eval_avg)),
                Number(x.score).toFixed(1)
            ];
        });

        renderTable(tblGlobal, headers, body);

        const series = global.map(function(x) {
            return { label: String(x.user_name), value: Number(x.score || 0) };
        });

        lastChartBase64 = await makeChartSafe(chartGlobal, 'Global · Score 0..100', series);

        lastRows = global;
        lastTable = { headers: headers, rows: body };
        lastTitle = 'ICONET REPORTS · Comparativos · Global';
    }

    // Main consult dispatcher
    async function consultActive() {
        setError('');

        const userIds = toUserIds(usersSel);
        if (!userIds.length) {
            setError('Selecciona al menos un usuario.');
            return;
        }

        if (!window.api) {
            setError('API no disponible. Revisa preload.js.');
            return;
        }

        if (activeTab === 'glpi') return await queryGlpiNormal();
        if (activeTab === 'bit') return await queryBitacoras();
        if (activeTab === 'eval') return await queryEvaluaciones();
        if (activeTab === 'global') return await queryGlobal();
    }

    async function exportPDFActive() {
        if (!window.glpi || typeof window.glpi.exportPDF !== 'function') {
            setError('exportPDF no disponible. Revisa preload.js.');
            return;
        }
        if (!lastTable || !lastTable.headers || !lastTable.rows) {
            setError('No hay resultados para exportar. Primero pulsa Consultar.');
            return;
        }

        const payload = {
            rows: lastRows || [],
            title: lastTitle,
            logoPath: LOGO_PATH,
            chartBase64: lastChartBase64,
            table: lastTable
        };

        const r = await window.glpi.exportPDF(payload);
        if (r && r.ok && !r.canceled) {
            // opcional: alert
        }
    }

    // Init
    (async function init() {
        try {
            const user = await requireSessionOrRedirect();
            if (!user) return;

            await loadUsers();

            // Intenta cargar bitácoras (si no tiene permisos, main devolverá ok:false)
            await loadBitacorasIfAllowed();

            // Si no es TISO/ADFI, oculta tabs avanzadas
            const role = String(user.role || '').toUpperCase();
            const full = (role.indexOf('TISO') >= 0 || role.indexOf('ADFI') >= 0 || role.indexOf('ADMIN') >= 0);

            if (!full) {
                for (let i = 0; i < tabs.length; i++) {
                    const t = tabs[i];
                    if (t.dataset.tab === 'bit' || t.dataset.tab === 'eval' || t.dataset.tab === 'global') {
                        t.style.display = 'none';
                    }
                }
                activateTab('glpi');
            }

            // eventos
            if (btnConsult) {
                btnConsult.addEventListener('click', async function() {
                    try { await consultActive(); } catch (e) { setError((e && e.message) ? e.message : String(e)); }
                });
            }

            if (btnExportPDF) {
                btnExportPDF.addEventListener('click', async function() {
                    try { await exportPDFActive(); } catch (e) { setError((e && e.message) ? e.message : String(e)); }
                });
            }

            // primera consulta automática (para no ver pantalla vacía)
            await consultActive();

        } catch (e) {
            setError((e && e.message) ? e.message : String(e));
        }
    })();

})();