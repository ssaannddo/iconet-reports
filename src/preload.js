const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('glpi', {
    listUsers: function() { return ipcRenderer.invoke('db:listUsers'); },
    listGroups: function() { return ipcRenderer.invoke('db:listGroups'); },
    listCategories: function() { return ipcRenderer.invoke('db:listCategories'); },

    getMetrics: function(payload) { return ipcRenderer.invoke('db:getMetrics', payload); },
    getHeatmap: function(payload) { return ipcRenderer.invoke('db:getHeatmap', payload); },
    getTicketTimes: function(payload) { return ipcRenderer.invoke('db:getTicketTimes', payload); },

    makeChart: function(payload) { return ipcRenderer.invoke('py:chart', payload); },

    exportCSV: function(rows) { return ipcRenderer.invoke('util:exportCSV', { rows: rows }); },
    exportXLSX: function(rows, sheetName) { return ipcRenderer.invoke('util:exportXLSX', { rows: rows, sheetName: sheetName }); },
    exportPDF: function(payload) { return ipcRenderer.invoke('util:exportPDF', payload); }
});

contextBridge.exposeInMainWorld('api', {
    login: function(username, password) { return ipcRenderer.invoke('auth:login', { username: username, password: password }); },
    logout: function() { return ipcRenderer.invoke('auth:logout'); },
    me: function() { return ipcRenderer.invoke('auth:me'); },
    getSession: function() { return ipcRenderer.invoke('auth:me'); },

    openCompare: function() { return ipcRenderer.invoke('ui:openCompare'); },

    // Compare API V1 (api:*)
    getGlpiNormalCompare: function(payload) { return ipcRenderer.invoke('api:getGlpiNormalCompare', payload); },
    listBitacoraCategoryNames: function() { return ipcRenderer.invoke('api:listBitacoraCategoryNames'); },
    getBitacoraCompare: function(payload) { return ipcRenderer.invoke('api:getBitacoraCompare', payload); },
    getEvaluacionesCompare: function(payload) { return ipcRenderer.invoke('api:getEvaluacionesCompare', payload); },
    pyChart: function(payload) { return ipcRenderer.invoke('api:pyChart', payload); }

});