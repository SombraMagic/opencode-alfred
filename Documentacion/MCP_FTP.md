# FTP desde el MCP de Alfred

El servidor `mcp_alfred` (1.7.0 o posterior) permite a cualquier arnés compatible con MCP (Claude Code,
Claude Desktop, opencode, Codex, Cursor...) usar las conexiones FTP guardadas en Alfred.

## Preparación

1. Abre **Explorador FTP** desde Control y crea la conexión: nombre, servidor, puerto, usuario,
   contraseña, cifrado, carpeta local de inicio y carpeta remota de inicio.
2. Instala el MCP desde el panel de voz (**INSTALAR MCP**) si tu agente aún no lo tiene.
3. Reinicia la sesión del agente si ya estaba abierta: lee las herramientas al arrancar.

Los agentes no pueden crear conexiones ni ver contraseñas. La contraseña se guarda cifrada con tu
usuario de Windows (DPAPI) en `%APPDATA%\voz\ftp.json`; en otro equipo u otro usuario hay que volver a escribirla.

## Rutas

- **Remotas:** absolutas (`/web/css`) o relativas a la carpeta remota de inicio.
- **Locales:** absolutas o relativas a la carpeta local de inicio (no al directorio del agente).
- Las carpetas de inicio son el punto de partida, **no un límite**: el agente llega hasta donde
  llegue el usuario FTP.
- El destino de una transferencia es siempre una carpeta. Cada origen cae dentro con su nombre, sin
  copiar su subruta: para dejar `css/estilo.css` en `/web/css` hay que indicar `"destino": "/web/css"`.
  Excepción: `ftp_bajar` con origen `/` deja el contenido directamente en el destino.

## Herramientas

`conexion` es el nombre o el id. Se puede omitir si solo hay una conexión guardada.

| Herramienta | Parámetros | Qué hace |
| --- | --- | --- |
| `ftp_conexiones` | — | Conexiones guardadas, sin contraseña |
| `ftp_listar` | `conexion`, `ruta` | Tipo, tamaño, fecha y nombre; hasta 1000 entradas |
| `ftp_subir` | `conexion`, `origen`*, `destino`, `si_existe` | Sube ficheros o carpetas enteras |
| `ftp_bajar` | `conexion`, `origen`*, `destino`, `si_existe` | Baja ficheros o carpetas enteras |
| `ftp_crear_carpeta` | `conexion`, `ruta`* | Crea una carpeta (la carpeta padre debe existir) |
| `ftp_renombrar` | `conexion`, `de`*, `a`* | Renombra o mueve; nunca sobrescribe |
| `ftp_borrar` | `conexion`, `ruta`*, `recursivo` | Borra sin papelera |

\* Obligatorio. `origen` admite una ruta o una lista.

`si_existe`: `error` (por defecto: no transfiere nada y devuelve la lista), `sobrescribir` u `omitir`.
Al subir, un nombre que solo cambia en mayúsculas también cuenta como existente: en servidores Windows es el mismo fichero.

## Ejemplo

```json
{ "name": "ftp_conexiones", "arguments": {} }
{ "name": "ftp_listar", "arguments": { "conexion": "Mi web", "ruta": "css" } }
{ "name": "ftp_subir", "arguments": { "conexion": "Mi web", "origen": ["index.html", "img"], "si_existe": "sobrescribir" } }
{ "name": "ftp_bajar", "arguments": { "conexion": "Mi web", "origen": "/web/index.html", "destino": "copia" } }
```

## Límites

- FTP y FTPS (explícito e implícito). SFTP es otro protocolo y no está soportado.
- Solo Windows, por el cifrado de la contraseña.
- Las subidas van directas al nombre final: si se corta la conexión, ese fichero queda a medias en el servidor.
- Una transferencia larga ocupa el MCP hasta que termina, también la voz, y no se puede cancelar desde el agente.
- Los enlaces simbólicos no se siguen. Topes por transferencia: 50.000 entradas y 64 niveles.
- Una carpeta con contenido solo se borra con `recursivo: true`. La raíz `/` no se puede borrar.
