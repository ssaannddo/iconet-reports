// db/queries.js

function buildFilters(opts) {
    opts = opts || {};
    const date_from = opts.date_from || null;
    const date_to = opts.date_to || null;
    const field = opts.field || 't.date';
    const statuses = Array.isArray(opts.statuses) ? opts.statuses : [];
    const category_id = (opts.category_id === null || opts.category_id === undefined) ? null : opts.category_id;

    const conds = [];
    const params = [];

    if (date_from) {
        conds.push(field + ' >= ?');
        params.push(date_from);
    }
    if (date_to) {
        conds.push(field + ' < ?'); // exclusivo
        params.push(date_to);
    }

    if (Array.isArray(statuses) && statuses.length) {
        conds.push('t.status IN (' + statuses.map(function() { return '?'; }).join(',') + ')');
        for (let i = 0; i < statuses.length; i++) params.push(Number(statuses[i]));
    }

    if (category_id) {
        conds.push('t.itilcategories_id = ?');
        params.push(Number(category_id));
    }

    const where = conds.length ? (' AND ' + conds.join(' AND ')) : '';
    return { where: where, params: params };
}

/**
 * Atribuye cada ticket a un usuario con prioridad:
 * - Técnico asignado (type=2)
 * - Si no hay, Solicitante (type=1)
 */
function userAttributionSubquery() {
    return (
        "SELECT tickets_id, " +
        "COALESCE(" +
        "  MAX(CASE WHEN type = 2 THEN users_id END), " +
        "  MAX(CASE WHEN type = 1 THEN users_id END) " +
        ") AS users_id " +
        "FROM glpi_tickets_users " +
        "WHERE type IN (1,2) " +
        "GROUP BY tickets_id"
    );
}

// -----------------------------
// RBAC helper queries
// -----------------------------
async function listUsersByGroupIds(pool, groupIds) {
    const ids = Array.isArray(groupIds) ? groupIds.map(Number).filter(function(n) { return Number.isFinite(n) && n > 0; }) : [];
    if (!ids.length) return [];
    const inList = ids.map(function() { return '?'; }).join(',');

    const sql =
        "SELECT DISTINCT u.id, u.name " +
        "FROM glpi_users u " +
        "JOIN glpi_groups_users gu ON gu.users_id = u.id " +
        "WHERE u.is_active = 1 AND gu.groups_id IN (" + inList + ") " +
        "ORDER BY u.name ASC";

    const res = await pool.query(sql, ids);
    return res[0];
}

async function listGroupsByIds(pool, groupIds) {
    const ids = Array.isArray(groupIds) ? groupIds.map(Number).filter(function(n) { return Number.isFinite(n) && n > 0; }) : [];
    if (!ids.length) return [];
    const inList = ids.map(function() { return '?'; }).join(',');

    const sql = "SELECT id, name FROM glpi_groups WHERE id IN (" + inList + ") ORDER BY name ASC";
    const res = await pool.query(sql, ids);
    return res[0];
}

async function userIdIsInAllowedGroups(pool, userId, groupIds) {
    const uid = Number(userId);
    const ids = Array.isArray(groupIds) ? groupIds.map(Number).filter(function(n) { return Number.isFinite(n) && n > 0; }) : [];
    if (!Number.isFinite(uid) || uid <= 0) return false;
    if (!ids.length) return false;

    const inList = ids.map(function() { return '?'; }).join(',');
    const sql = "SELECT 1 AS ok FROM glpi_groups_users WHERE users_id = ? AND groups_id IN (" + inList + ") LIMIT 1";
    const params = [uid].concat(ids);

    const res = await pool.query(sql, params);
    const rows = res[0];
    return rows && rows.length ? true : false;
}

// Listas
async function listUsers(pool) {
    const res = await pool.query("SELECT id, name FROM glpi_users WHERE is_active=1 ORDER BY name ASC");
    return res[0];
}

async function listGroups(pool) {
    const res = await pool.query("SELECT id, name FROM glpi_groups WHERE is_assign=1 ORDER BY name ASC");
    return res[0];
}

async function listCategories(pool) {
    const res = await pool.query("SELECT id, completename AS name FROM glpi_itilcategories WHERE is_helpdeskvisible=1 ORDER BY completename ASC");
    return res[0];
}

// Metricas
async function getUserMetrics(pool, userId, date_from, date_to, statuses, category_id) {
    const f = buildFilters({ date_from: date_from, date_to: date_to, field: 't.date', statuses: statuses, category_id: category_id });

    const sql =
        "SELECT " +
        "  tu.users_id AS technician_id, " +
        "  u.name AS technician_name, " +
        "  COUNT(*) AS total_assigned, " +
        "  SUM(CASE WHEN t.status IN (5,6) THEN 1 ELSE 0 END) AS solved_closed " +
        "FROM glpi_tickets t " +
        "JOIN (" + userAttributionSubquery() + ") tu ON tu.tickets_id = t.id " +
        "JOIN glpi_users u ON u.id = tu.users_id " +
        "WHERE tu.users_id = ? " + f.where + " " +
        "GROUP BY tu.users_id, u.name";

    const params = [Number(userId)].concat(f.params);
    const res = await pool.query(sql, params);
    return res[0];
}

async function getGroupMetrics(pool, groupId, date_from, date_to, statuses, category_id) {
    const f = buildFilters({ date_from: date_from, date_to: date_to, field: 't.date', statuses: statuses, category_id: category_id });

    const sql =
        "SELECT " +
        "  gt.groups_id AS group_id, " +
        "  g.name AS group_name, " +
        "  COUNT(*) AS total_assigned, " +
        "  SUM(CASE WHEN t.status IN (5,6) THEN 1 ELSE 0 END) AS solved_closed " +
        "FROM glpi_tickets t " +
        "JOIN glpi_groups_tickets gt ON gt.tickets_id = t.id AND gt.type = 2 " +
        "JOIN glpi_groups g ON g.id = gt.groups_id " +
        "WHERE gt.groups_id = ? " + f.where + " " +
        "GROUP BY gt.groups_id, g.name";

    const params = [Number(groupId)].concat(f.params);
    const res = await pool.query(sql, params);
    return res[0];
}

async function getUserHeatmap(pool, userId, date_from, date_to, statuses, category_id) {
    const f = buildFilters({ date_from: date_from, date_to: date_to, field: 't.date', statuses: statuses, category_id: category_id });

    const sql =
        "SELECT DATE_FORMAT(t.date,'%Y-%m') AS ym, t.status, COUNT(*) AS cnt " +
        "FROM glpi_tickets t " +
        "JOIN (" + userAttributionSubquery() + ") tu ON tu.tickets_id = t.id " +
        "WHERE tu.users_id = ? " + f.where + " " +
        "GROUP BY ym, t.status " +
        "ORDER BY ym ASC, t.status ASC";

    const params = [Number(userId)].concat(f.params);
    const res = await pool.query(sql, params);
    return res[0];
}

async function getGroupHeatmap(pool, groupId, date_from, date_to, statuses, category_id) {
    const f = buildFilters({ date_from: date_from, date_to: date_to, field: 't.date', statuses: statuses, category_id: category_id });

    const sql =
        "SELECT DATE_FORMAT(t.date,'%Y-%m') AS ym, t.status, COUNT(*) AS cnt " +
        "FROM glpi_tickets t " +
        "JOIN glpi_groups_tickets gt ON gt.tickets_id=t.id AND gt.type=2 " +
        "WHERE gt.groups_id = ? " + f.where + " " +
        "GROUP BY ym, t.status " +
        "ORDER BY ym ASC, t.status ASC";

    const params = [Number(groupId)].concat(f.params);
    const res = await pool.query(sql, params);
    return res[0];
}

// Ticket tiempo (incluye Min internos)
async function getUserTicketTimes(pool, userId, date_from, date_to, statuses, category_id) {
    const f = buildFilters({ date_from: date_from, date_to: date_to, field: 't.date', statuses: statuses, category_id: category_id });

    const sql =
        "SELECT " +
        "  t.id, t.name, t.date, " +
        "  t.internal_time_to_own AS tto_internal, " +
        "  t.internal_time_to_resolve AS ttr_internal, " +

        "  CASE WHEN t.internal_time_to_own IS NULL THEN NULL " +
        "       ELSE GREATEST(TIMESTAMPDIFF(MINUTE, t.date, t.internal_time_to_own), 0) END AS tto_internal_min, " +

        "  CASE WHEN t.internal_time_to_resolve IS NULL THEN NULL " +
        "       ELSE GREATEST(TIMESTAMPDIFF(MINUTE, t.date, t.internal_time_to_resolve), 0) END AS ttr_internal_min, " +

        "  CASE WHEN t.internal_time_to_own IS NULL OR t.internal_time_to_resolve IS NULL THEN NULL " +
        "       ELSE GREATEST(TIMESTAMPDIFF(MINUTE, t.internal_time_to_own, t.internal_time_to_resolve), 0) END AS min_internos " +

        "FROM glpi_tickets t " +
        "JOIN (" + userAttributionSubquery() + ") tu ON tu.tickets_id = t.id " +
        "WHERE tu.users_id = ? " + f.where + " " +
        "ORDER BY t.date ASC";

    const params = [Number(userId)].concat(f.params);
    const res = await pool.query(sql, params);
    return res[0];
}

async function getGroupTicketTimes(pool, groupId, date_from, date_to, statuses, category_id) {
    const f = buildFilters({ date_from: date_from, date_to: date_to, field: 't.date', statuses: statuses, category_id: category_id });

    const sql =
        "SELECT " +
        "  t.id, t.name, t.date, " +
        "  t.internal_time_to_own AS tto_internal, " +
        "  t.internal_time_to_resolve AS ttr_internal, " +

        "  CASE WHEN t.internal_time_to_own IS NULL THEN NULL " +
        "       ELSE GREATEST(TIMESTAMPDIFF(MINUTE, t.date, t.internal_time_to_own), 0) END AS tto_internal_min, " +

        "  CASE WHEN t.internal_time_to_resolve IS NULL THEN NULL " +
        "       ELSE GREATEST(TIMESTAMPDIFF(MINUTE, t.date, t.internal_time_to_resolve), 0) END AS ttr_internal_min, " +

        "  CASE WHEN t.internal_time_to_own IS NULL OR t.internal_time_to_resolve IS NULL THEN NULL " +
        "       ELSE GREATEST(TIMESTAMPDIFF(MINUTE, t.internal_time_to_own, t.internal_time_to_resolve), 0) END AS min_internos " +

        "FROM glpi_tickets t " +
        "JOIN glpi_groups_tickets gt ON gt.tickets_id = t.id AND gt.type = 2 " +
        "WHERE gt.groups_id = ? " + f.where + " " +
        "ORDER BY t.date ASC";

    const params = [Number(groupId)].concat(f.params);
    const res = await pool.query(sql, params);
    return res[0];
}

// COMPARE V1
// GLPI NORMAL: excluye BITACORA* y EVALUACION_CONOCIMIENTOS
async function getGlpiNormalCompare(pool, userIds, date_from, date_to, statuses) {
    const ids = Array.isArray(userIds) ?
        userIds.map(Number).filter(function(n) { return Number.isFinite(n) && n > 0; }) :
        [];
    if (!ids.length) return [];

    const f = buildFilters({
        date_from: date_from,
        date_to: date_to,
        field: 't.date',
        statuses: Array.isArray(statuses) ? statuses : [],
        category_id: null
    });

    const inUsers = ids.map(function() { return '?'; }).join(',');

    // Nombres reales
    const EVAL = 'EVALUACION_CONOCIMIENTOS';
    const BIT_1 = 'BITACORA';
    const BIT_2 = 'BITACORA SITIO';

    const likeEval = '%' + EVAL + '%';
    const likeBit1 = '%' + BIT_1 + '%';
    const likeBit2 = '%' + BIT_2 + '%';

    const sql =
        "SELECT " +
        "  tu.users_id AS user_id, " +
        "  u.name AS user_name, " +
        "  COUNT(*) AS total_tickets, " +
        "  SUM(CASE WHEN t.status IN (5,6) THEN 1 ELSE 0 END) AS closed_count, " +
        "  AVG(CASE " +
        "        WHEN t.internal_time_to_own IS NULL OR t.internal_time_to_resolve IS NULL THEN NULL " +
        "        ELSE GREATEST(TIMESTAMPDIFF(MINUTE, t.internal_time_to_own, t.internal_time_to_resolve), 0) " +
        "      END) AS avg_min_internal " +
        "FROM glpi_tickets t " +
        "JOIN (" + userAttributionSubquery() + ") tu ON tu.tickets_id = t.id " +
        "JOIN glpi_users u ON u.id = tu.users_id " +
        "JOIN glpi_itilcategories c ON c.id = t.itilcategories_id " +
        "WHERE tu.users_id IN (" + inUsers + ") " +

        // Excluir evaluaciones
        "  AND c.completename NOT LIKE ? " +

        // Excluir bitácoras
        "  AND NOT ( " +
        "    c.completename REGEXP 'BITACORA_' " +
        "    OR c.completename LIKE ? " +
        "    OR c.completename LIKE ? " +
        "  ) " +

        f.where + " " +
        "GROUP BY tu.users_id, u.name " +
        "ORDER BY closed_count DESC, total_tickets DESC, avg_min_internal ASC";

    const params = []
        .concat(ids)
        .concat([likeEval, likeBit1, likeBit2])
        .concat(f.params);

    const res = await pool.query(sql, params);
    return res[0];
}


// Lista nombres de categorías Bitácora (para selector)
async function listBitacoraCategoryNames(pool) {
    const sql =
        "SELECT DISTINCT completename AS name " +
        "FROM glpi_itilcategories " +
        "WHERE completename LIKE '%BITACORA%' " +
        "ORDER BY completename ASC";

    const res = await pool.query(sql, []);
    return res[0];
}

// BITACORAS: filtra por nombres seleccionados (bitNames)
async function getBitacoraCompare(pool, userIds, date_from, date_to, statuses, bitNames) {
    const ids = Array.isArray(userIds) ? userIds.map(Number).filter(function(n) { return Number.isFinite(n) && n > 0; }) : [];
    if (!ids.length) return [];

    const names = Array.isArray(bitNames) ? bitNames.map(function(s) { return String(s || '').trim(); }).filter(function(s) { return !!s; }) : [];
    if (!names.length) return [];

    const f = buildFilters({ date_from: date_from, date_to: date_to, field: 't.date', statuses: statuses, category_id: null });
    const inUsers = ids.map(function() { return '?'; }).join(',');
    const inNames = names.map(function() { return '?'; }).join(',');

    const sql =
        "SELECT " +
        "  tu.users_id AS user_id, " +
        "  u.name AS user_name, " +
        "  COUNT(*) AS total_tickets, " +
        "  SUM(CASE WHEN t.status IN (5,6) THEN 1 ELSE 0 END) AS closed_count, " +
        "  AVG(CASE " +
        "        WHEN t.internal_time_to_own IS NULL OR t.internal_time_to_resolve IS NULL THEN NULL " +
        "        ELSE GREATEST(TIMESTAMPDIFF(MINUTE, t.internal_time_to_own, t.internal_time_to_resolve), 0) " +
        "      END) AS avg_min_internal " +
        "FROM glpi_tickets t " +
        "JOIN (" + userAttributionSubquery() + ") tu ON tu.tickets_id = t.id " +
        "JOIN glpi_users u ON u.id = tu.users_id " +
        "JOIN glpi_itilcategories c ON c.id = t.itilcategories_id " +
        "WHERE tu.users_id IN (" + inUsers + ") " +
        "  AND c.completename IN (" + inNames + ") " +
        f.where + " " +
        "GROUP BY tu.users_id, u.name " +
        "ORDER BY closed_count DESC, total_tickets DESC, avg_min_internal ASC";

    const params = []
        .concat(ids)
        .concat(names)
        .concat(f.params);

    const res = await pool.query(sql, params);
    return res[0];
}

// EVALUACIONES: toma tickets de EVALUACION_CONOCIMIENTOS, solicitante type=1
// EVALUACIONES (EVALUACION_CONOCIMIENTOS)
async function getEvaluacionesCompare(pool, userIds, date_from, date_to) {
    const ids = Array.isArray(userIds)
        ? userIds.map(n => Number(n)).filter(n => Number.isFinite(n) && n > 0)
        : [];

    if (!ids.length) return [];

    // Para MariaDB: filtros por fecha sobre t.date
    const f = buildFilters({ date_from, date_to, field: 't.date', statuses: [], category_id: null });

    const inUsers = ids.map(() => '?').join(',');

    // Nombre correcto de la categoría (según tu BD)
    const CAT = 'EVALUACION_CONOCIMIENTOS';

    const sql =
        "WITH base AS ( " +
        "  SELECT " +
        "    t.id AS ticket_id, " +
        // empleado: si existen firstname/realname los usa; si no, cae a u.name
        "    TRIM(CONCAT( " +
        "      COALESCE(NULLIF(u.firstname,''), ''), " +
        "      CASE WHEN u.firstname IS NULL OR u.firstname='' THEN '' ELSE ' ' END, " +
        "      COALESCE(NULLIF(u.realname,''), u.name, '') " +
        "    )) AS empleado, " +
        "    u.id AS user_id, " +
        "    u.name AS user_name, " +
        "    REPLACE(REPLACE(REPLACE(t.content,'&#60;','<'),'&#62;','>'),'&nbsp;',' ') AS txt " +
        "  FROM glpi_tickets t " +
        "  JOIN glpi_itilcategories c ON c.id = t.itilcategories_id " +
        "  JOIN glpi_tickets_users tu ON tu.tickets_id = t.id AND tu.type = 1 " + // solicitante
        "  JOIN glpi_users u ON u.id = tu.users_id " +
        "  WHERE c.name = ? " +
        "    AND u.id IN (" + inUsers + ") " +
        f.where +
        "), parsed AS ( " +
        "  SELECT " +
        "    ticket_id, empleado, user_id, user_name, " +
        "    REGEXP_REPLACE(REGEXP_SUBSTR(txt, 'PERIODO:[[:space:]]*[A-Za-z0-9_-]+'), 'PERIODO:[[:space:]]*', '') AS periodo, " +

        "    CAST(NULLIF(REGEXP_REPLACE(REGEXP_SUBSTR(txt,'SAE:[[:space:]]*[0-9]+'),'SAE:[[:space:]]*',''), '') AS UNSIGNED) AS SAE, " +
        "    CAST(NULLIF(REGEXP_REPLACE(REGEXP_SUBSTR(txt,'COI:[[:space:]]*[0-9]+'),'COI:[[:space:]]*',''), '') AS UNSIGNED) AS COI, " +
        "    CAST(NULLIF(REGEXP_REPLACE(REGEXP_SUBSTR(txt,'NOI:[[:space:]]*[0-9]+'),'NOI:[[:space:]]*',''), '') AS UNSIGNED) AS NOI, " +
        "    CAST(NULLIF(REGEXP_REPLACE(REGEXP_SUBSTR(txt,'CAJA:[[:space:]]*[0-9]+'),'CAJA:[[:space:]]*',''), '') AS UNSIGNED) AS CAJA, " +
        "    CAST(NULLIF(REGEXP_REPLACE(REGEXP_SUBSTR(txt,'BANCO:[[:space:]]*[0-9]+'),'BANCO:[[:space:]]*',''), '') AS UNSIGNED) AS BANCO, " +
        "    CAST(NULLIF(REGEXP_REPLACE(REGEXP_SUBSTR(txt,'PROD:[[:space:]]*[0-9]+'),'PROD:[[:space:]]*',''), '') AS UNSIGNED) AS PROD, " +
        "    CAST(NULLIF(REGEXP_REPLACE(REGEXP_SUBSTR(txt,'FACTURE:[[:space:]]*[0-9]+'),'FACTURE:[[:space:]]*',''), '') AS UNSIGNED) AS FACTURE, " +
        "    CAST(NULLIF(REGEXP_REPLACE(REGEXP_SUBSTR(txt,'NOI_ASISTENTE:[[:space:]]*[0-9]+'),'NOI_ASISTENTE:[[:space:]]*',''), '') AS UNSIGNED) AS NOI_ASISTENTE " +
        "  FROM base " +
        "), valid AS ( " +
        "  SELECT * FROM parsed WHERE periodo IS NOT NULL AND periodo <> '' " +
        ") " +
        "SELECT " +
        "  user_id, user_name, empleado, periodo, " +
        "  COUNT(*) AS evaluaciones, " +
        "  ROUND(AVG(SAE),2) AS avg_SAE, " +
        "  ROUND(AVG(COI),2) AS avg_COI, " +
        "  ROUND(AVG(NOI),2) AS avg_NOI, " +
        "  ROUND(AVG(CAJA),2) AS avg_CAJA, " +
        "  ROUND(AVG(BANCO),2) AS avg_BANCO, " +
        "  ROUND(AVG(PROD),2) AS avg_PROD, " +
        "  ROUND(AVG(FACTURE),2) AS avg_FACTURE, " +
        "  ROUND(AVG(NOI_ASISTENTE),2) AS avg_NOI_ASISTENTE, " +
        "  ROUND((AVG(SAE)+AVG(COI)+AVG(NOI)+AVG(CAJA)+AVG(BANCO)+AVG(PROD)+AVG(FACTURE)+AVG(NOI_ASISTENTE))/8, 2) AS promedio_general " +
        "FROM valid " +
        "GROUP BY user_id, user_name, empleado, periodo " +
        "ORDER BY periodo DESC, promedio_general DESC;";

    const params = [CAT].concat(ids).concat(f.params);
    const res = await pool.query(sql, params);
    return res[0];
}



module.exports = {
    buildFilters,

    listUsers,
    listGroups,
    listCategories,

    getUserMetrics,
    getGroupMetrics,
    getUserHeatmap,
    getGroupHeatmap,
    getUserTicketTimes,
    getGroupTicketTimes,

    // RBAC helpers
    listUsersByGroupIds,
    listGroupsByIds,
    userIdIsInAllowedGroups,

    // Compare V1
    getGlpiNormalCompare,
    listBitacoraCategoryNames,
    getBitacoraCompare,
    getEvaluacionesCompare
};