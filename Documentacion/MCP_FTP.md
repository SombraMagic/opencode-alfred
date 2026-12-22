# FTP y SFTP desde el MCP de Alfred

El servidor `mcp_alfred` (1.8.0 o posterior) permite a cualquier arnés compatible con MCP (Claude Code,
Claude Desktop, opencode, Codex, Cursor...) usar las conexiones FTP, FTPS y SFTP guardadas en Alfred.
Las herramientas son las mismas para los tres protocolos.

## Preparación

1. Abre **Explorador FTP** desde Control y crea la conexión: nombre, servidor, puerto, usuario,
   contraseña, protocolo, carpeta local de inicio y carpeta remota de inicio.
   Con SFTP, conéctate una vez desde el panel y acepta la huella del servidor (ver «SFTP»).
2. Instala el MCP desde el panel de voz (**INSTALAR MCP**) si tu agente aún no lo tiene.
3. Reinicia la sesión del agente si ya estaba abierta: lee las herramientas al arrancar.

Los agentes no pueden crear conexiones ni ver contraseñas. La contraseña se guarda cifrada con tu
usuario de Windows (DPAPI) en `%APPDATA%\voz\ftp.json`; en otro equipo u otro usuario hay que volver a escribirla.

## SFTP

- Acceso con contraseña o con clave privada en formato OpenSSH o PEM clásico (`BEGIN RSA PRIVATE KEY`, `BEGIN EC PRIVATE KEY`). Con clave, la contraseña guardada es su
  frase de paso. Las claves `.ppk` de PuTTY recientes (v3) hay que exportarlas antes a OpenSSH con PuTTYgen.
  Las PKCS8 (`BEGIN PRIVATE KEY`) se convierten sobre una copia: `ssh-keygen -p -f copia_de_la_clave`.
- La primera vez, el panel muestra la **huella** del servidor (`SHA256:…`). Compárala con la que publique tu
  proveedor y acéptala. Hasta entonces, los agentes reciben un error y no se envía ninguna credencial.
- Si la huella cambia, la conexión se corta antes de enviar la contraseña. Solo se puede aceptar la nueva en el
  panel: un agente no puede hacerlo.

## Rutas

- **Remotas:** absolutas (`/web/css`) o relativas a la carpeta remota de inicio.
- **Locales:** absolutas o relativas a la carpeta local de inicio (no al directorio del agente).
- Las carpetas de inicio son el punto de partida, **no un límite**: el agente llega hasta donde
  llegue el usuario del servidor.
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

- FTP, FTPS (explícito e implícito) y SFTP.
- Solo Windows, por el cifrado de la contraseña.
- Las subidas van directas al nombre final: si se corta la conexión, ese fichero queda a medias en el servidor.
- Una transferencia larga ocupa el MCP hasta que termina, también la voz, y no se puede cancelar desde el agente.
- Los enlaces simbólicos no se siguen. Topes por transferencia: 50.000 entradas y 64 niveles.
- Una carpeta con contenido solo se borra con `recursivo: true`. La raíz `/` no se puede borrar.
