// src/auth/rbac.js
// OPER, TISO, CONT, MKTD, JURI, ADFI, ADMIN
// Regla: ADFI/ADMIN = ven todo.

const SUPER_ROLES = {
    ADFI: true,
    ADMIN: true,
    ADMINISTRADOR: true
};

function normalizeRole(role) {
    return String(role || '').trim().toUpperCase();
}

// IMPORTANTE: IDs reales en BD (glpi_groups)
const ROLE_GROUPS = {
    // Áreas internas
    OPER: [4],
    TISO: [14],                 
    CONT: [5],
    MKTD: [8],
    JURI: [11],

    BITACORA: [16],
    'BITACORA SITIO': [17],     
    BITACORA_SITIO: [17],       
    EVALUACIONES: [19],

    // Superuser (no requiere lista)
    ADFI: [],
    ADMIN: [],
    ADMINISTRADOR: [],
};

function isSuperUser(user) {
    if (!user) return false;
    const role = normalizeRole(user.role);
    return !!SUPER_ROLES[role];
}


function getAllowedGroupIds(user) {
    if (!user) return [];
    if (isSuperUser(user)) return null;

    const role = normalizeRole(user.role);
    const ids = ROLE_GROUPS[role];

    return Array.isArray(ids)
        ? ids.map(Number).filter(n => Number.isFinite(n) && n > 0)
        : [];
}

module.exports = {
    ROLE_GROUPS,
    normalizeRole,
    isSuperUser,
    getAllowedGroupIds,
};
