# Ejecutable de ICONET REPORTS

## Generar instalador

En Windows PowerShell puede fallar `npm` por la politica de ejecucion. Usa:

```powershell
npm.cmd install
npm.cmd run build
```

El instalador se genera en:

- `dist\ICONET REPORTS Setup 1.3.0.exe`

La app desempaquetada queda en:

- `dist\win-unpacked\ICONET REPORTS.exe`

## Requisitos en la PC destino

La aplicacion no es 100% standalone todavia. Para que funcione completa en otra PC necesitas:

- Acceso a la base MySQL configurada en `.env`
- Python disponible en `PATH` o en `PYTHON_BIN`
- Paquetes de Python: `pandas` y `matplotlib`
- OpenSSH disponible si `SSH_ENABLE_TUNNEL=1`

Ejemplo de instalacion de paquetes Python:

```powershell
pip install pandas matplotlib
```

## Variables de entorno

Puedes basarte en `.env.example`.

Minimas:

- `DB_HOST`
- `DB_PORT`
- `DB_USER`
- `DB_PASS`
- `DB_NAME`
- `PYTHON_BIN`

Opcionales para tunel SSH:

- `SSH_ENABLE_TUNNEL`
- `SSH_HOST`
- `SSH_USER`
- `SSH_KEY`
- `SSH_LOCAL_PORT`
- `SSH_REMOTE_HOST`
- `SSH_REMOTE_PORT`

## Pendientes recomendados

- Agregar un `icon.ico` para que el instalador no use el icono por defecto de Electron.
- Si quieres distribuirla sin instalar Python, hay que empaquetar Python o reemplazar esa parte por una solucion JS.
