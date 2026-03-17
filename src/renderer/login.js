(function() {
    const form = document.getElementById('loginForm');
    const errorBox = document.getElementById('errorBox');
    const btnHelp = document.getElementById('btnHelp');
    const uEl = document.getElementById('username');
    const pEl = document.getElementById('password');

    if (!form || !errorBox || !uEl || !pEl) {
        console.error('[login] Elementos requeridos no encontrados:', { form, errorBox, uEl, pEl });
        return;
    }

    let busy = false;

    function setError(msg) {
        errorBox.textContent = msg || '';
    }

    function setBusy(state) {
        busy = !!state;
        const submitBtn = form.querySelector('button[type="submit"]');
        if (submitBtn) {
            submitBtn.disabled = busy;
            submitBtn.textContent = busy ? 'Validando…' : 'Entrar';
        }
        uEl.disabled = busy;
        pEl.disabled = busy;
    }

    function extractMessage(err) {
        if (!err) return 'Error al iniciar sesión.';
        if (typeof err === 'string') return err;
        if (err.message) return err.message;

        try {
            return JSON.stringify(err);
        } catch (_) {
            return 'Error al iniciar sesión.';
        }
    }

    if (btnHelp) {
        btnHelp.addEventListener('click', function() {
            setError('Si no tienes acceso o lo olvidaste, solicita a ADFI el alta o restablecimiento.');
            uEl.focus();
            uEl.select();
        });
    }

    // UX: foco inicial
    window.addEventListener('load', () => {
        uEl.focus();
        uEl.select();
    });

    // UX: Enter desde usuario pasa a password
    uEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            pEl.focus();
        }
    });

    form.addEventListener('submit', async function(ev) {
        ev.preventDefault();
        if (busy) return;

        setError('');

        const username = String(uEl.value || '').trim();
        const password = String(pEl.value || '');

        if (!username || !password) {
            setError('Ingresa usuario y contraseña.');
            return;
        }

        // Verificación de API
        if (!window.api || typeof window.api.login !== 'function') {
            setError('API de login no disponible. Revisa preload.js (window.api.login).');
            return;
        }

        setBusy(true);

        try {
            const res = await window.api.login(username, password);

            if (!res || !res.ok) {
                const code = res && res.code ? String(res.code) : '';
                if (code.toUpperCase() === 'FORBIDDEN') {
                    setError('Acceso denegado por rol/permisos.');
                } else {
                    setError('Credenciales inválidas.');
                }
                setBusy(false);
                return;
            }

            // OK: El main cerrará la ventana login y abrirá la principal.
            // Dejamos el UI "ocupado" para evitar doble acción.
            setError('');
        } catch (err) {
            console.error('[login] Error:', err);

            // Mensajes más útiles para depuración
            const msg = extractMessage(err);

            // Casos comunes cuando main lanza errores con code
            if (msg.includes('UNAUTHORIZED')) {
                setError('No autorizado. Inicia sesión nuevamente.');
            } else if (msg.includes('FORBIDDEN')) {
                setError('Acceso denegado por rol/permisos.');
            } else {
                setError(msg);
            }

            setBusy(false);
        }
    });
})();