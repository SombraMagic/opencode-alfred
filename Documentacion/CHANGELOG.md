# Historial de cambios

Una entrada por versión publicada. El `.vsix` de cada versión está en
[`../Instalable/`](../Instalable/). El producto, en el [README](../README.md).

Las versiones 0.8.3 a 0.8.7 y 0.8.9 a 0.8.11 solo subieron el número para reinstalar el `.vsix`
con VS Code abierto: no son releases y lo que trajeron está reunido en la 0.8.8 y la 0.8.12.

## [0.10.8] - 2026-12-30

- **Gemini (Antigravity CLI, `agy`): más cobertura**. La tarjeta de Límites muestra su cuota; se listan y reabren sus sesiones, se ve su actividad en vivo, se compacta la sesión de la terminal y se asignan modelos a la sesión principal y a los subagentes. Sigue sin panel de contexto.
- **Estadísticas de prompts de Gemini**: tokens, razonamiento, duración y subagentes, leídos de sus transcripciones. Los modelos sin tarifa publicada salen sin coste.
- **Dictado a una consola externa**: ENVIAR llega a un `agy` abierto fuera de VS Code, solo en Windows y con la sesión libre.
- **Generador de imágenes: Antigravity como cuarto proveedor**, en el panel y en el MCP. Admite hasta 3 referencias, usa la proporción más cercana al tamaño pedido y no reintenta. Cada imagen gasta cuota semanal de `agy` (entre el 1,4 y el 3,5 % en el plan gratuito). En cada ejecución se deniegan comandos, escritura, MCP y lectura de URL; la búsqueda web de `agy` no se puede denegar.
- **Sin confirmar en VS Code real**: la imagen desde el panel y las demás funciones de Gemini. La imagen por el MCP está probada con la extensión instalada; una referencia, solo llamando al código.

## [0.10.7] - 2026-12-30

Las versiones 0.10.5 y 0.10.6 fueron paquetes locales de prueba: no se publicaron.

- **Antigravity CLI (Gemini) como cuarto agente de sesión**. Si `agy` está instalado, el selector permite abrir su terminal, ver y crear agentes, encender y apagar MCP y plugins, ver skills, editar sus instrucciones y aceptar permisos. El MCP de Alfred también se instala en él. Todavía sin sesiones, contexto, cuota, estadísticas de prompts, asignación de modelos ni envío directo del dictado.
- **Tipos**. Corregidos dos errores de `typecheck` en ComfyUI y Codex.

## [0.10.4] - 2026-12-30

- **Tu configuración ya no se sobrescribe tras un fallo de lectura**. Si Alfred no puede leer un fichero de configuración de opencode o Claude, o su JSON está roto, avisa y no escribe; antes podía reemplazarlo entero por uno casi vacío. Afecta a los interruptores de MCP, skills y plugins, a auto-aceptar, a los conectores y a Ollama. Al eliminar un conector, avisa si no pudo leer alguna configuración. Los ficheros guardados con BOM se aceptan al escribir. Los errores de disco se han probado simulados, no en VS Code real.
- **Renombrar un agente en Windows**. Cambiar solo las mayúsculas del nombre ya no borra su fichero.
- **Seguridad: editor de estructura de Bases de datos**. El tipo de columna que llega de la base de datos se escapa antes de mostrarlo.

## [0.10.3] - 2026-12-24

- **Generador de imágenes: Codex como tercer proveedor**. Además de ComfyUI y OpenAI, genera con `codex exec` (oculto y en solo lectura) y copia el PNG al historial. Ignora modelo, pasos, guía, semilla y LoRAs. También sirve a otros agentes por `generar_imagen` al compartir el generador.
- **Hasta 4 imágenes de referencia**. Un contenedor REFERENCIAS bajo el historial: arrastra desde el historial y quita con la ✕ o arrastrando fuera. ComfyUI usa la primera como imagen de partida, OpenAI las manda a `/images/edits` y Codex las adjunta.
- **MCP de Alfred 1.9.0**. Herramienta nueva `imagen_referencias` (lee, fija o vacía las referencias compartidas con el panel). Los agentes deben relanzar su sesión para verla.

## [0.10.2] - 2026-12-24

- **Seguridad: `mysql2` 3.27.0**. Sustituye a la 3.24.6 y corrige una inyección SQL cuando el servidor MariaDB usa `NO_BACKSLASH_ESCAPES`. Afecta al panel de Bases de datos y al Radar.
- **Seguridad: literales SQL**. El escapado propio de valores (estructura de tablas, exportación SQL y copia de seguridad) duplica la comilla (`''`) en vez de usar `\'`, así que ese modo del servidor tampoco permite inyección.

## [0.10.1] - 2026-12-24

- **Explorador FTP**. Conecta por FTP, FTPS y SFTP desde Control. Puedes subir y bajar archivos y carpetas, crear directorios, renombrar y borrar. Para SFTP, acepta la huella del servidor en el panel antes de usar la conexión.
- **MCP de Alfred 1.8.0**. Las siete herramientas `ftp_*` usan las conexiones guardadas en el panel sin exponer las contraseñas a los agentes.
- **Codex**. Alfred detecta Codex Desktop en Windows y encuentra agentes y servidores MCP al abrir una subcarpeta del repositorio. El tablero permite asignar modelos y la pestaña Sesiones permite retomar conversaciones. El dictado y la compactación usan el servidor de Codex.
- **Contexto de Codex**. El panel muestra el modelo, la entrada, la caché, la salida y el razonamiento de la última petición. La leyenda estima el reparto por categoría. Al cambiar de proveedor, una lectura anterior de opencode ya no sobrescribe la medición.
- **Límites de Codex**. Cada cuota muestra el porcentaje libre y el tiempo hasta la renovación. La barra indica el consumo.

## [0.10.0] - 2026-12-21

- **Dictado con Parakeet (local)**: nuevo motor `voz.dictado.engine = "parakeet"` (el defecto sigue siendo
  `sapi`). Usa Parakeet TDT v3 int8 con `sherpa-onnx-node`: reconoce el español mucho mejor que SAPI y que
  Whisper tiny/base/small, a ~0,2 s por frase. La primera vez instala `sherpa-onnx-node` con npm y
  descarga ~650 MB (`csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8`, Hugging Face) al
  almacenamiento global de la extensión, con el progreso en una notificación; nada de eso viaja en el
  `.vsix`. Solo Windows, ignora el ajuste de idioma y no tiene parciales en vivo (pendiente).
- **Límites: tarjeta Anthropic** con el gasto del mes, por la Admin API (clave Admin de organización).
- **Dos estilos visuales nuevos**: «Sangre y acero» y «Noche» (Dark 2026 de VS Code).
- **Control**: Mayús+clic en el botón de sesión abre el agente en una consola de Windows aparte.
- **Asignar agentes**: un conector recién conectado aparece sin reiniciar.
- **Pizarra**: Mayús al escalar una imagen la deforma sin mantener el ratio.
- **Chatbot**: usa siempre el modelo PREFERIDO de Mente local.

## [0.9.14] - 2026-11-21

- **Servicio de traducción local**: pestaña TRADUCCIÓN (botón junto al chatbot en Mente local) y bloque
  SERVICIO DE TRADUCCIÓN con un check de encendido y puerto editable (5005 por defecto). Levanta una API
  HTTP solo en `127.0.0.1` (`POST /traducir`, `GET /estado`) que traduce español e inglés con el modelo
  PREFERIDO de Mente local vía Ollama, con una petición a la vez y topes de tamaño y de cola. La pestaña
  permite probarlo por esa misma API.
- **La traducción se recuerda**: si la dejas encendida, al abrir VS Code se reconecta sola en cuanto Ollama
  responde (un intento por arranque del servidor, sin avisos). Apagar el check la desactiva. Si Ollama se
  para después, el servicio sigue y contesta 503. Sin probar en VS Code real.
- **TO_DO: desplegable de proyectos ampliado**: además de los de las tareas, ofrece los de opencode, los de
  Claude y las carpetas de VS Code (abiertas y recientes), sin duplicados.
- **Pestaña SESIONES**: ahora es un desplegable de proyectos con, debajo, la lista de sesiones del elegido,
  de la más nueva a la más vieja (las activas llevan su punto pero no se adelantan), hasta 50 por proyecto.
  Arranca en la carpeta abierta en VS Code. Vale para opencode y para Claude Code.
- **Control**: se quita el botón del chatbot (se abre desde Mente local).

## [0.9.13] - 2026-11-21

- **TO_DO: descripción editable**: al desplegar una tarea, su descripción se edita en un campo de texto.
  Se guarda al salir del campo si cambió y no queda vacía; `Esc` descarta lo escrito. El refresco de cada
  2 s no repinta mientras se teclea. El nombre sigue saliendo de la primera línea.
- **Registro temporal de `A TO_DO`**: cada pulsación del botón del dictado añade una línea a
  `%APPDATA%\voz\todo-debug.log` (hora, si fue por teclado o ratón, y pid del host). Sirve para cazar tareas
  duplicadas sin causa conocida; se quitará cuando se encuentre.

## [0.9.12] - 2026-11-21

- **TO_DO**: pestaña central con una lista de tareas compartida entre tú y la IA, en la segunda fila de
  `Control`. Cada tarea está en uno de estos estados: NuevoIA, NuevoUsu, Pendiente, Trabajando, Revisa y
  Finalizado. Se filtra y se agrupa por proyecto, se ordena con botones o arrastrando, y se guarda en
  `%APPDATA%\voz\todo.json`.
- **TO_DO desde el dictado**: en el bloc, `A TO_DO` crea una tarea nueva con lo escrito y abre la
  pestaña; `ABRIR TO_DO` la abre sin crear nada.
- **Herramientas `todo_*` en `mcp_alfred` 1.6.0**: seis herramientas (`todo_listar`, `todo_leer`,
  `todo_crear`, `todo_iniciar`, `todo_terminar`, `todo_devolver`). La IA solo ve las tareas Pendientes de
  su proyecto, solo puede pasarlas de Pendiente a Trabajando y de Trabajando a Revisa (o devolverlas a
  Pendiente), y puede proponer tareas nuevas, que entran como NuevoIA. Un agente con el MCP ya lanzado no
  ve las herramientas nuevas hasta relanzarlo. Sin probar en VS Code real el arrastre con ratón.
- **Dictado con SAPI**: el reconocedor de Windows escucha por el micro, la ganancia y el filtro de ruido
  que eliges en el panel, con vúmetro. El grabador se reabre antes de llenar el búfer de audio. A 360 px de
  ancho el pie del dictado puede pasar a tres filas.
- **Nombre de la carpeta de trabajo**: `Control` y el Explorador lo muestran junto al título.
- **Dependencias de desarrollo**: `@types/vscode` baja a `^1.90.0`, a juego con `engines.vscode`.

## [0.9.11] - 2026-11-21

- **Pestaña SESIONES**: al pulsar el botón de sesión, a la derecha de la terminal se abre un árbol con
  los proyectos y sus sesiones, de opencode o de Claude Code. Las activas salen marcadas y pulsar una
  reanuda esa sesión en su carpeta.
- **Botonera de comandos del dictado**: botones junto al título del bloc, guardados en
  `%APPDATA%\voz\dictado-comandos.json` y compartidos con el MCP. `mcp_alfred` pasa a la **1.5.0** con
  `dictado_comandos_leer` y `dictado_comandos_escribir`. Un agente con el MCP ya lanzado no ve las
  herramientas nuevas hasta relanzarlo.
- **Agentes declarados en `opencode.json`**: se leen y aparecen en el Explorador con el chip `JSON`.
  Proyectos con Claude Code los declaran así. Se pueden editar y asignar modelo sin tocar comentarios ni
  claves vecinas; si la entrada apunta a un fichero con `{file:...}`, el prompt se guarda ahí.
- **`skills.paths` relativas**: se resuelven contra la carpeta del fichero de configuración, como hace
  opencode, y no contra la carpeta desde la que se lanzó el proceso.
- **Barra derecha unificada, ALFRED // PULSO**: el ecualizador Matrix baja a un tercio de su alto. El
  contexto pinta una cuadrícula con un color por slice y una leyenda plegable; los límites de consumo
  también se pliegan y recuerdan su estado. Las tarjetas de agentes en vuelo van debajo.
- **Contexto de Claude con ocho slices**: la leyenda separa sistema, memoria, agentes, skills y los
  mensajes de usuario, asistente, herramientas y resultados. Sigue siendo una estimación.
- **Generador de imágenes**: trece arreglos de una revisión, entre ellos errores de promesas sin
  capturar, el portapapeles, la carpeta vigilada y la validación de números.
- **Dictado a Claude Code en terminal externa** (solo Windows): ENVIAR y COMPACTAR escriben el texto en
  la consola del proceso `claude` en vez de caer al portapapeles. Probado con conhost; Windows Terminal
  no está verificado.
- **Activar y desactivar MCP de Claude Code**: el interruptor de las filas de usuario y locales lanza
  `/mcp enable|disable` en la terminal viva, que es quien lo guarda. Sin terminal, avisa en vez de
  escribir `~/.claude.json` a mano.
- **Controles del dictado rediseñados**: columna más estrecha, ENVIAR y el micrófono como iconos, vúmetro
  vertical de LEDs que se adapta al alto y manos libres en píldora.

## [0.9.10] - 2026-11-16

- **Frontmatter laxo corregido**: solo se acepta `clave: valor` plano sin sangrar. Un bloque anidado en un
  fichero así sigue siendo error y ya no se aplana en una cadena. Los valores se tipan como YAML (`5`,
  `true`), no como texto.

## [0.9.9] - 2026-11-16

- **Ecualizador Matrix**: el de la voz pasa de barras a una lluvia verde sobre canvas, con su color
  propio en cada tema. Sigue la voz (envolvente de lo que dice Alfred) y se pausa con la ventana oculta
  y no pulsa con movimiento reducido.
- **Radar: pestaña TIEMPO**: mapa con previsión (Open-Meteo), radar de lluvia (RainViewer) y capas de
  lluvia, viento, temperatura y nubosidad. No pide claves; el lugar se recuerda entre sesiones.
- **Tema Centinela**: cuarto estilo visual, cobalto con rojo de señal, con adornos propios.
- **Claude: colores de subagentes**: el Explorador pinta el color que cada subagente tiene en su
  fichero.
- **Claude: desglose del contexto**: la vista separa Sistema, Mensajes, Herramientas y Libre. Es una
  estimación (caracteres entre cuatro), no el recuento exacto del modelo.
- **Generador de imágenes con APIMart**: usa el endpoint completo y las tareas asíncronas (envía, sondea
  cada 5 s y con tope de 5 min). Probado contra un servidor simulado, no contra APIMart real.
- **Imágenes JPEG**: se guardan con su extensión real y el tamaño se lee de PNG y de JPEG.
- **Frontmatter laxo**: un valor con dos puntos sin comillas (`description: Algo: otra cosa`) se lee
  en ficheros de claves planas de una línea (corregido en la 0.9.10), en vez de dar el fichero por roto.
- **Límites de Claude**: la etiqueta de la ventana semanal sale por modelo.

## [0.9.8] - 2026-11-10

- **Radar: archivo de feeds**: ya no guarda noticias publicadas hace más de 3 días. Los feeds
  devuelven años de histórico y antes se guardaban igual; ahora se descartan al leer.
- **Purga por fecha de publicación**: la limpieza también cuenta la fecha de publicación, no solo
  la de recogida, así que lo viejo que llegó tarde también sale de la base.
- **Fechas con año en la lista**: el radar muestra el año junto al día y la hora, para distinguir
  noticias de fechas distintas.

## [0.9.0] - 2026-11-08

- **Radar de noticias**: pestaña central con **NOTICIAS** y **CONFIGURACIÓN**, botón en Control
  (segunda fila) y comandos «Radar de noticias» y «Radar - actualizar ahora».
  Lee cinco feeds públicos, guarda en la base MariaDB **`alfred_radar`** (el perfil y la
  contraseña salen del panel de Bases de datos) y purga a los 3 días.
- **Filtro por reglas y LLM**: reglas por tema y después un modelo (Ollama local, OpenAI o
  DeepSeek) que puntúa y descarta. La clave del proveedor vive en `secrets` y no sale del host.
- **Traducción opcional de titulares y cuerpos**: la casilla «TRADUCIR TITULARES Y CUERPOS» de
  CONFIGURACIÓN pide al mismo modelo, en la misma llamada, el titular y el cuerpo en español
  (sin peticiones extra). Se guardan en las columnas `titulo_es`/`resumen_es`, así que el título
  original y la deduplicación por `hash` no cambian, y el buscador mira también las traducciones.
- **`ultimas.md`**: el top 30 se escribe en `.alfred/radar/ultimas.md` del proyecto para que los
  agentes lo lean. Sin perfil, sin contraseña o con el servidor apagado no se escribe.
- **Actualización automática** opcional (`radar.activo`, apagada por defecto, con
  `radar.intervalMinutes`); el temporizador se rearma al cambiar la configuración y el comando
  «actualizar ahora» funciona siempre.
- Quedan fuera de esta versión la herramienta MCP `radar_buscar` (la clave del LLM no viaja al
  proceso MCP) y el boletín hablado.

## [0.8.16] - 2026-11-08

- **`mcp_alfred` se reinstala solo**: al actualizar la extensión, la entrada del MCP en Claude
  Code, Claude Desktop o Cursor seguía apuntando al bundle de la versión anterior, cuya carpeta
  borra VS Code, y el servidor no arrancaba. `INSTALAR MCP` y el encendido ya no la dan por buena:
  comparan con el `dist/alfred-mcp.js` de esta versión y reescriben la ruta.
- opencode no lo necesitaba: su ruta ya se reapuntaba al activar.
- **Filtros y conflictos en el Explorador del proyecto**: chips `CAMBIOS` (incluye lo que aún no
  está en git), `CONFLICTO` (los reales y los que aparecerán al hacer `pull`, comprobados con
  `git merge-tree` tras `fetch`) y `APARTE`, que lista lo que apartaste para poder actualizar,
  con ver, recuperar, recuperar sobrescribiendo y borrar. El `.vsix` de esta versión se
  reempaquetó el 8 de noviembre con estos cambios, sin subir el número.

## [0.8.15] - 2026-11-05

- **Estadísticas de prompts con Claude Code y Codex**: la pestaña lee los registros del agente de
  sesión. Claude: sesiones `.jsonl` con sus subagentes como carriles, cierre de turno por
  `turn_duration` y sin duplicar el historial que `--continue` copia al fichero nuevo. Codex:
  rollouts `.jsonl` y `.jsonl.zst`, turnos `task_started` → `task_complete` (o `turn_aborted`).
- **Coste siempre estimado** en estos dos CLIs, con el catálogo de models.dev. Los textos del
  panel dejan de decir «opencode».

## [0.8.14] - 2026-11-05

- **Tablero de asignación con Claude**: con Claude de agente de sesión las filas son los
  subagentes de `.claude/agents` (proyecto y global) y la sesión principal `CLAUDE`; los modelos,
  los alias (`fable`, `opus`, `sonnet`, `haiku`, `opusplan`), el catálogo `anthropic` de models.dev
  y los que ya están en uso. Sin favoritos ni configuraciones. Un subagente recibe su `model:` en
  el frontmatter; `CLAUDE` se escribe en `settings.json` y se pide `/model` a la terminal viva.
- **Contexto de 1M en Claude**: la vista de Contexto deja de dar 200k a todos los modelos: el
  límite sale del sufijo `[1m]` o de la familia y la versión —Fable y Mythos, Opus y Sonnet desde
  4.6 y Haiku desde 5 traen 1M; los 4.5, `claude-3-*` y los de proxy, 200k—.
- **`CONECTORES` oculto** en `Control` con cualquier agente que no sea opencode (también Codex), y
  `ASIGNAR AGENTES` sí se enciende con Claude.

## [0.8.13] - 2026-11-05

- **Límites de consumo del plan de Claude**: con Claude de agente de sesión la vista enseña solo
  la tarjeta de Claude con los límites de la cuenta (ventanas de 5 h y semana), leídos del mismo
  sitio del `/usage` de Claude Code.
- **Token estrictamente de solo lectura**: solo viaja en la cabecera de esa petición a
  `api.anthropic.com`; no se refresca, no se escribe `~/.claude/.credentials.json` y no llega al
  webview. Token caducado es un error sin llamada a la red; en macOS, donde vive en el llavero, la
  tarjeta dice «Sin sesión».
- Al cambiar de agente de sesión la vista se rearma y refresca; se descarta lo que llegue después
  del cambio.

## [0.8.12] - 2026-11-04

- **Conectores en equipos nuevos**: arreglado que todos los conectores aparecieran con
  «Este conector no declara métodos de alta» cuando opencode se instaló con npm en Windows.
  La extensión lanzaba el shim `opencode.cmd` como si fuera un ejecutable, y Node lo rechaza;
  ahora resuelve y lanza el `.exe` real que hay detrás. El mismo arreglo vale para el alta del
  servidor MCP de voz y pizarra y para Claude Code.
- **Límites de OpenCode Go**: vuelve a aparecer su interruptor en Conectores cuando la cuenta
  viene enlazada a la integración `opencode` (OpenCode v2), que es lo normal en una instalación
  nueva. La sonda consulta `/api/provider` y usa la activación real de `opencode-go`.
- **Límites de DeepSeek y OpenAI**: vuelve a ofrecerse su interruptor cuando la clave está en el
  `env` de `~/.config/opencode/service.json`, que es donde la guarda OpenCode v2. Antes solo se
  miraban `auth.json` y la tabla `credential`.
- **Límites de GitHub Copilot**: vuelve a ofrecerse su interruptor. OpenCode v2 guarda el token
  OAuth (`access`) en la tabla `credential`, no en `auth.json`, y la sonda solo leía el segundo.
  Ahora la lectura de campos de autenticación cae a la credencial activa.

## [0.8.8] - 2026-11-03

- **Temas visuales**: `Alfred` (oscuro, el de siempre), `Manoli` (claro, grises y pastel) y
  `Steampunk` (latón y cobre). Se cambian con el comando **Alfred: Estilo visual** y el tema
  elegido vale para todos los paneles.
- **Comparador de modelos** (`A↔B` en Control): los favoritos a la izquierda, dos fichas de
  arrastrar-y-soltar con límites de contexto y salida, cinco tarifas, capacidades, fechas y
  estado, y caché de comparaciones. Todo de solo lectura.
- **Puntuaciones de BenchLM** en el comparador: global y por categoría (agéntica, código y
  conocimiento), más los exámenes con su unidad. La clave se guarda en el almacén seguro de
  VS Code y se puede probar sin gastar lectura. Si un modelo no se encuentra por su nombre,
  una fila de **alias** permite escribir su identificador de BenchLM. Atribución
  «Datos de BenchLM.ai» con enlace.
- **BenchLM en las tarjetas**: las mismas cuatro puntuaciones aparecen en las tarjetas de
  modelos de **Conectores** y en **Favoritos** y **Modelos** de la asignación, solo con lo que
  ya está en la caché del comparador (ninguna lectura nueva) y sin cambiar el alto de la tarjeta.
- **Tablero de asignación**: los agentes salen en el mismo orden que el Explorador (agentes de
  proyecto, subagentes de proyecto, agentes globales y subagentes globales; los integrados
  primero en cada bloque) con su icono y su color. **Favoritos** gana los botones `O` `C` `A`
  `K` `$` para ordenar por BenchLM o por precio de salida, con la dirección a la vista y el
  criterio recordado, y marca los modelos gratuitos con el chip `FREE`.
- **Chatbot**: botón **COPIAR PROMPT** en cada imagen generada, también al reabrir la
  conversación. Arreglado que la respuesta final desapareciera al terminar un turno en el que
  el modelo pedía varias herramientas en la misma ronda.

## [0.8.2] - 2026-11-02

- **Estadísticas de prompt y de agentes** se abren en el área central, como el resto de pestañas,
  en vez de en un grupo aparte.

## [0.8.1] - 2026-11-02

- **Rejilla de datos**: filas de altura fija (26 px, una sola línea con elipsis). Los saltos de línea
  de un valor ya no estiran la fila, y la celda en edición no rompe la altura.
- **Exportación y volcado**: las líneas `INSERT` se acotan a 240 KB (antes una de 1,6 MB bloqueaba
  los visores). El JSON sale con un objeto por línea. `mariadb-dump` usa `--net-buffer-length=262144`.
  Una fila gigante (un blob) sigue yendo sola, sin partirse.
- **Estructura editable**: añadir, renombrar, modificar y eliminar columnas, con tipo, longitud, NULL,
  defecto, comentario, auto_increment, PK, UNSIGNED, ZEROFILL y ON UPDATE. Los cambios exigen
  confirmación escrita `GUARDAR` y comprueban que la tabla y sus columnas no cambiaron por detrás.
- **Búsqueda**: botón para limpiar el buscador junto al campo.
- **Conexión**: el selector de conexión queda bloqueado mientras hay una conexión activa.

## [0.8.0] - 2026-11-02

- **Bases de datos (MariaDB)**: pestaña central con el icono nuevo de `Control` y el comando
  `opencodeAgents.databases` («opencode: Bases de datos (MariaDB)»).
- **Conexiones**: la contraseña va al almacén seguro de VS Code, con TLS y **túnel SSH** (por
  contraseña, clave o agente). La huella del servidor SSH se recuerda y se verifica en cada conexión.
- **Explorador de bases y tablas**: crear base y eliminarla solo si está vacía (sin tablas, rutinas
  ni eventos). Crear, eliminar, truncar y renombrar tablas.
- **Rejilla de datos**: paginación, orden por columna y buscador único que recorre todas las
  columnas de la tabla. Edición de celdas, inserción y borrado por lotes cuando la tabla tiene clave
  primaria o índice único.
- **Consola SQL**: las sentencias que escriben piden confirmación escrita antes de ejecutarse.
- **Copia de seguridad completa** de la base a `.sql` con `mariadb-dump`; si no está, un volcador
  propio de respaldo. Exportación de una tabla a CSV, JSON o SQL.
- **Nuevo ajuste** `opencodeAgents.mariadbDumpPath`: ruta a `mariadb-dump.exe` o `mysqldump.exe`.
  Vacío = buscar en el `PATH` y en `C:\xampp`.
- **Aviso**: las cuentas de MariaDB con autenticación `gssapi` o SSPI no sirven, porque ni `mysql2` ni
  el conector oficial de Node las soportan. Hace falta una cuenta con `mysql_native_password` o
  `ed25519`.

## [0.7.25] - 2026-11-02

- **Explorador del proyecto**: pestaña central (icono de carpeta en `Control`, comando
  `opencodeAgents.projectExplorer`) con uno o dos árboles, cada uno con su raíz. Tamaño lógico por
  fichero con barra y porcentaje respecto al padre, iconos por tipo y `.md` resaltados; búsqueda por
  nombre, carpeta y contenido en texto; filtros git con insignias y `+N −M`; rama, `fetch`,
  `pull --ff-only`, `push`, commit de lo staged, `ADD ALL`, `checkout` y rama nueva por la CLI.
  Borrar a la papelera y copiar o mover entre árboles (arrastre o menú), siempre dentro de la raíz
  y sin sobrescribir.
- **Menú contextual del explorador**, sin menú nativo sobre el árbol: comparar con Git
  (`vscode.diff`), stage/unstage, descartar cambios (solo modificados, con confirmación), renombrar
  y crear fichero. Git recibe pathspec literal y los watchers de las carpetas expandidas se cierran
  antes de renombrar o borrar.
- **Línea de tiempo de estadísticas de prompts**: cada agente guarda varios tramos en su fila. Si un
  agente para mientras otro trabaja, el hueco queda vacío, y al retomar se dibuja un tramo nuevo.
  `workMs` no cuenta esperas.
- **Monitor del equipo**: la temperatura de la CPU ya no pide UAC al arrancar VS Code; el permiso se
  pide solo al pulsar ese dato (subrayado punteado). El resto del monitor sigue sin permisos.

## [0.7.24] - 2026-11-01

- **Monitor del equipo en el panel de VOZ**: dos filas encima del ecualizador con `CPU`
  (temperatura y uso), `RAM` (total y uso), `GPU` (temperatura y uso) y `VRAM` (total y uso),
  cada una con su barra de bloques en el estilo del panel. Sondea cada 2 s solo con la vista
  visible y no repinta si la muestra no cambia.
- Los datos salen de **LibreHardwareMonitorLib** (0.9.4, licencia **MPL-2.0**, con su texto de
  licencia en `resources/lhm/`), cargada por un proceso de PowerShell que se lanza una vez por
  sesión y termina solo al cerrar VS Code. Elige la GPU NVIDIA, AMD o Intel que haya y deja la
  muestra en el almacenamiento global de la extensión, así que dos ventanas abiertas no lanzan
  dos procesos.
- **La temperatura de la CPU pide permisos de administrador**: Windows muestra un aviso de UAC
  una sola vez, después de un aviso en VS Code. Si se cancela o tarda más de 20 s, se arranca sin
  elevar y se siguen leyendo cargas, memoria y GPU; la temperatura de la CPU queda en `—` hasta
  reiniciar VS Code, sin volver a pedir permiso en la misma sesión.
- Si no hay muestra (proceso sin arrancar, dato viejo o error), el monitor pinta guiones.

## [0.7.23] - 2026-11-01

- **Estadísticas de prompts reordenadas**: la lista de la izquierda es estrecha (224 px),
  multiselección, con casilla, texto en una línea y papelera por prompt. La selección suma un
  agregado con prompts, trabajo, tokens, coste y agentes.
- **Línea de tiempo concatenada, sin huecos**, agrupada por agente: una fila y una barra por
  agente, no por prompt, con el zoom sobre el total acumulado. A su lado, dos gráficas de barras
  por agente: tokens y coste.
- Borrar un prompt deja una tumba en memoria para que el escáner no lo reinserte en el mismo
  tick, y cada bloque tiene firma de repintado para no reconstruir el DOM en el sondeo de 2 s.
- **Lo que quedó tras la 0.7.22**: `ASIGNAR AGENTES` pasa a Control como un icono más y el mando
  gana una segunda fila de módulos de solo icono; el dictado ya no se queda mudo al soltar y en
  manos libres cierra el turno con un detector de pausa adaptativo; el historial del generador de
  imágenes se recarga a mano y al cambiar de carpeta; los conectores apagados dejan de verse
  negros.

## [0.7.22] - 2026-11-01

- **Chatbot de Mente local**: pestaña central para probar los modelos de Ollama directamente, sin
  arnés de opencode. Streaming, bloque de pensamiento, ajustes de sistema/temperatura/contexto,
  adjuntar imágenes si el modelo tiene visión, historial de conversaciones, exportar y lectura en
  voz. El botón de Control solo se enciende con Mente local encendida; si el servidor no responde,
  el panel se bloquea y explica por qué.
- **Herramienta de imagen para el modelo**: si el modelo soporta herramientas, puede pedir una
  imagen con un único prompt positivo. Usa la configuración ya establecida del generador de
  imágenes; el modelo no conoce modelo, tamaño, pasos ni semilla.
- **La tarjeta «GENERANDO IMAGEN» del ecualizador ya aparece con los agentes**: el sondeo del
  trabajo del MCP pasa a 300 ms en vez de 1 s, y también se enciende cuando genera el chatbot.

## [0.7.21] - 2026-11-01

- **El generador de imágenes recuerda sus ajustes entre sesiones**: el modelo de cada proveedor,
  el tamaño, los pasos, la guía, la semilla y si es aleatoria (`opencodeAgents.imageGen`).
- **Al abrir la pestaña se comprueba el enlace con ComfyUI** y se recarga su catálogo sin pulsar
  `CONECTAR`; `CONECTAR` sigue recargando la lista.
- **Botón de recargar junto a `MODELO`** para volver a pedir el catálogo al servidor.
- **`PASOS` y `GUÍA` (CFG) en la misma fila que `SEMILLA`**: viajan al muestreador de ComfyUI
  (`KSampler`), 20 pasos y guía 7 por defecto.

## [0.7.20] - 2026-10-31

- **Generador de imágenes: la columna de ajustes se estira** y ocupa el hueco libre; la vista
  previa mantiene su tamaño y su sitio a la derecha.

## [0.7.19] - 2026-10-31

- **Generador de imágenes: la vista previa y el historial se ajustan al alto de la ventana**
  (sin scroll en pestañas anchas) y el formulario se compacta en ventanas bajas.

## [0.7.18] - 2026-10-31

- **El panel de VOZ suma a los agentes en vuelo tres actividades que no son agentes**:
  generar una imagen, transcribir voz y cargar o instalar modelos de Ollama (también
  descargar y borrar). La generación lanzada por el MCP entra igual: el proceso MCP deja
  `imagen-trabajando.json` en `%APPDATA%\voz` y la extensión lo vigila.
- Se pintan como una tarjeta más, pero con **borde discontinuo e icono delante del nombre**
  para no confundirlas con un agente de verdad. Al terminar la actividad, su tarjeta
  desaparece.

## [0.7.17] - 2026-10-31

- **Compartir con ALFRED**: casilla en la cabecera del generador de imágenes. Solo se comparte
  si ComfyUI responde (con modelos) o hay clave de OpenAI; mientras está encendido se revalida
  cada 5 s y se apaga sola al primer fallo. Con OpenAI, la clave viaja al fichero compartido
  —el proceso del MCP no ve `secrets`— y se borra al apagar.
- **El botón del generador en `CONTROL` se queda en verde** mientras está compartido.
- **Dos herramientas nuevas del MCP `mcp_alfred`**: `generar_imagen` (prompt, prompt negativo y
  tamaño) y `consultar_estado`, que dice si está compartido y operativo sin generar nada.
- **La imagen que genera un agente va al historial** del panel, y sus dos prompts aparecen
  rellenos en el panel al terminar.

## [0.7.16] - 2026-10-31

- **La pizarra y el generador de imágenes van sin las scanlines** del tema: no se pintan en
  esos dos paneles, para que las capturas que se copian fuera salgan limpias.
- **Semilla en el generador de ComfyUI**: el campo de semilla se puede fijar para repetir una
  imagen; en modo `ALEATORIA` se sortea una nueva (0..4294967295) y el campo enseña la usada.
- **Borrar imágenes del historial**: una a una desde su miniatura o todas de golpe, con
  confirmación y sin tocar nada que esté fuera de `.alfred/imagenes`.
- **OpenAI o cualquier servicio compatible**: campo de URL base propia (por ejemplo
  `http://localhost:8000/v1`) además de `https://api.openai.com`, y modelos propios del
  servicio; la clave sigue en `secrets` y nunca vuelve al webview.

## [0.7.15] - 2026-10-31

- **Pestaña central «Generador de imágenes IA»**: el botón de imagen de la vista `Control` abre
  el panel (`imageGenPanel` + `media/imageGen.*`), antes apagado. Dos motores: **ComfyUI** por su
  API HTTP en el servidor que se indique (defecto `http://localhost:8188`), con **texto a
  imagen** e **imagen a imagen** (prompt, imagen de partida y fuerza de denoise), y los
  **checkpoints** y **LoRAs** que tenga instalados el servidor, leídos de `/object_info`; y
  **OpenAI** para texto a imagen con clave propia, guardada en `secrets`
  (`opencodeAgents.imageGen.openaiKey`) y nunca devuelta al webview (solo `hasKey`).
- **Las imágenes se guardan solas en `.alfred/imagenes`** (sin proyecto abierto, en el almacén
  global) y el historial es esa carpeta: las 20 últimas, con su miniatura y el motor que las
  hizo. El progreso de un trabajo de ComfyUI llega en mensajes aparte, así que la vista previa de
  la imagen de partida no se reenvía en cada tick.
- Los lados se recortan a 2048 px y a múltiplos de 8 en el host, con aviso en el panel.

## [0.7.14] - 2026-10-31

- **La rejilla encaja en el lienzo, no en el contenedor**: un widget de `INTERFACES` guarda su
  `x`/`y` relativos a la caja útil de su padre (la barra de 28 px de una ventana, la tira de 26
  de las pestañas, los 110 de las pestañas verticales), pero el ajuste se aplicaba a esa
  coordenada relativa. Dentro de un contenedor, los textos, botones y campos caían fuera de la
  cuadrícula y el fantasma de la paleta no coincidía con el sitio final. El ajuste nuevo
  (`ajustaWidget`) se hace en absoluto y se devuelve a relativo, y vale para los cuatro caminos
  que colocan o mueven un widget: soltar desde la paleta, arrastrar, las flechas y duplicar.
- **Un hijo no se sale de su padre**: el ajuste nunca deja un widget anidado en negativo; una
  raíz sí puede irse a negativo, como antes. Duplicar separa una celda entera de la rejilla.
- Las flechas ajustan solo el eje que mueven (una horizontal ya no recoloca la vertical), y
  pulsar hacia fuera del borde ni deja entrada de historial ni escribe la copia de trabajo. Sin
  rejilla no se redondea nada.

## [0.7.13] - 2026-10-31

- **El paso de la rejilla se elige**: junto al botón `REJILLA` hay un campo numérico
  (`#grid-step`) que lo cambia de 1 a 64 px, siempre cuadrado. Vacío o `0` vuelve a 8 y lo que
  sale del rango se acota. El encendido y el paso se recuerdan al reabrir la pestaña
  (`vscode.setState`). Con pasos pequeños la cuadrícula no desaparece: pinta una línea de cada
  `n` hasta que se distinguen, y el ajuste sigue usando el paso fino.
- **El ajuste busca la esquina superior izquierda**: mover un texto o una imagen la encaja (antes
  iba libre), mover varios nodos encaja la caja de toda la selección (antes la del primer nodo),
  dibujar un nodo encaja sus dos esquinas y la silueta previa enseña esa misma caja, la
  herramienta `TEXTO` nace en la rejilla y las flechas mueven una celda (con `Mayús`, diez) en
  vez de 1 px.
- Con la rejilla encendida mandan las celdas y no las guías inteligentes (antes desplazaban el
  borde fuera de la cuadrícula); apagada vuelven las guías y el movimiento de 1/10 px. Un temblor
  dentro de la misma celda ya no deja entrada de historial.

## [0.7.12] - 2026-10-31

- **El `Campo` de `INTERFACES` puede verse como desplegable**: nuevo flag booleano `dropdown`,
  apagado por defecto, que solo cambia su aspecto —el mismo marco y la misma caja, con una
  flecha al final y el texto 20 px más corto para no pisarla—. No hay lista de opciones ni
  comportamiento de lista. Se enciende con la casilla **DESPLEGABLE** del inspector del cajón
  `INTERFAZ`, que solo sale para ese tipo; con el widget apagado la flecha va en gris, y en cajas
  de menos de 24 px no se pinta para no salirse del marco. El flag viaja en `pizarra.json` y en
  el saneado (`sanitizeUi`), así que sobrevive a guardar, cargar e `init`; las escenas anteriores
  quedan en `false`.

## [0.7.11] - 2026-10-31

- **Guardar y cargar pizarras con nombre**: dos botones de icono en la tira de pizarras, junto
  al `+` y el `−`. `GUARDAR` (disquete, `#btn-board-save`) pide un nombre y escribe la pizarra
  **activa** —cualquiera de las pestañas, también la 1— en `<raíz>/.alfred/.pizarras/<Nombre>/`
  con `pizarra.json` (la escena completa: lienzo y si es fijo, fondo, capas, diagrama, imágenes
  e `INTERFACES` como data URLs, trazos y textos) y `pizarra.png` (el aplanado); sin carpeta de
  proyecto, en el almacén global. El nombre se valida: sin `\ / : * ? " < > |`, sin punto
  inicial ni final, hasta 60 caracteres y sin nombres reservados de Windows. Si ya existe, un
  modal confirma antes de sobrescribir; si el PNG no llega, se borra el anterior y se avisa.
  `CARGAR` (carpeta, `#btn-board-load`) lista las guardadas en un `showQuickPick` y sustituye
  **todo** lo que hay en la pizarra activa, dejando una entrada de historial para deshacer. La
  barra de estado del panel dice la ruta real.

## [0.7.10] - 2026-10-31

- **Los widgets de `INTERFACES` se anidan**: soltar uno de la paleta sobre un contenedor
  (`container`, `window`, `tabs-h`, `tabs-v`, `accordion`) lo mete dentro, con coordenadas
  relativas a su caja útil; arrastrar uno ya colocado lo reanida entre contenedores y, sacado
  fuera, vuelve a la raíz sin moverse de donde se ve. La caja útil del destino se marca con un
  marco discontinuo cian mientras se arrastra o se apunta con la paleta. Tope de 8 niveles, el
  mismo del saneado. Nuevos ayudantes en `PZUi`: `hosts`, `depthOf`, `contentRect`, `hostAt`,
  `adopt`, `detach` y `MAX_DEPTH`.
- **Encajar (`#btn-fit`) mide también `INTERFACES`**: `ajustarLienzo()` suma la caja absoluta de
  cada widget y desplaza solo las raíces (los hijos van relativos), así que una pizarra solo de
  widgets ya se encaja, ningún widget queda fuera del lienzo nuevo y el PNG que se pega en el
  bloc de notas (`requestPng` → «subirPizarra») los incluye.

## [0.7.9] - 2026-10-31

- **La vista `Control` pierde el plegado `CONTROLES`**: fuera el `<details>`/`<summary>`, la fila
  de botones ocupa toda la vista. El contenedor se estira al 100 % del ancho y del alto, con
  borde transparente y 6 px de margen arriba, izquierda y derecha (abajo, 0), así que no deja
  franja muerta ni barra de desplazamiento.

## [0.7.8] - 2026-10-31

- **El saldo de DeepSeek y el coste de OpenAI se quedaban clavados en el de la primera
  clave**: la vista `Límites de consumo` leía la clave de `~/.local/share/opencode/auth.json`,
  que opencode v2 ya no actualiza al cambiar la clave. Ahora `readProviderKey(id)` mira primero
  la tabla `credential` de las bases de opencode (`active = 1`, la fila más reciente) y solo
  cae al `auth.json` si no hay. Comprobado en vivo: DeepSeek pasó de 55,38 USD a 5,74 USD, el
  saldo real.
- La sonda de `supportsLimits` usa el mismo helper, así que un proveedor con la clave solo en
  `credential` deja de salir como no soportado.

## [0.7.7] - 2026-10-31

- **Vista `Control` en una sola fila elástica**: el grupo de sesión (`‹ [terminal] ›`) pasa a
  ser el botón principal —más grande, con relleno cian y halo— y a su lado van cuatro botones
  de módulo **solo icono**: el enchufe de conectores, el cerebro de Ollama y los dos apagados
  (generador de imágenes y chatbot). Al estrechar, la fila salta a más líneas y los botones se
  estiran; por debajo no queda nada, así que el panel no saca barra de desplazamiento.
- **`MENTE GLOBAL` pasa a llamarse `OLLAMA`** en esa vista (título y `aria-label`): el botón ya
  dice lo que abre.
- Conserva lo de la 0.7.1: el Explorador sigue sin el lanzador de terminales, `CONECTORES` ni
  `MENTE LOCAL`.

## [0.7.6] - 2026-10-31

- **El sello del último sondeo sale de su propia línea**: «hace X min» pasa a la cabecera del
  HUD, a la izquierda de `REFRESCAR`, así que la lista de tarjetas gana ese alto.
- **Cada ventana ocupa una sola línea**: rótulo, barra y `%` a la derecha. Las de peticiones
  (Copilot) añaden `hechas / tope` antes del `%`; cuando la ventana está al tope, la barra se
  sustituye por el tiempo de reanudación en rojo, y la ventana sin tope (saldo o gasto) se
  queda igual.
- Se borran las reglas huérfanas del CSS (`.win-top`, `.win-foot`, `.win-rest`) y `fmtCorto`
  de `media/limits.js`, que solo servía al pie «quedan X».

## [0.7.5] - 2026-10-31

- **El apilado de Contexto baja de 460 a 300 px**: solo en barra absurda la matriz pasa
  arriba y la leyenda debajo. Entre 300 y 500 px siguen en horizontal y encogen juntas
  (`.ctx-body` a `minmax(0, 1.2fr)` / `minmax(110px, 1fr)`), así que al estrechar el panel
  la matriz ya no ocupa todo el ancho ni se come la vista.
- El resto de la 0.7.4 se queda igual: matriz 10 × 10 achatada (`16 / 9`), `COMPACTAR` en la
  cabecera de la leyenda y cabecera apretada.

## [0.7.4] - 2026-10-31

- **`COMPACTAR` dentro de la leyenda**: deja de ser una tercera columna fuera de la caja y
  vive en la cabecera de `Leyenda`, justificado a la derecha, más pequeño (8 px,
  `padding: 2px 4px`). `.ctx-body` vuelve a dos columnas y `.ctx-actions` desaparece del CSS
  y del HTML.
- El resto de la 0.7.3 se queda igual: matriz 10 × 10 achatada (`16 / 9`), cabecera apretada
  y leyenda repartiendo su alto.

## [0.7.3] - 2026-10-31

- **Matriz de Contexto achatada**: sigue en 10 × 10 casillas, pero cada una es ancha y baja
  (`16 / 9`) en vez de cuadrada, así que la caja baja de ~335 px a ~135-160 px de alto sin
  perder columnas ni casillas.
- **`COMPACTAR` a la derecha de la leyenda**: pasa a la tercera columna de la maqueta,
  alineado con la parte alta de la caja de la leyenda; en barra estrecha (≤ 460 px) se apila
  debajo, alineado a la derecha.
- **Menos alto en total**: la cabecera del HUD va más apretada y la leyenda reparte sus
  cuatro filas por el alto de su caja en vez de dejar hueco al final.

## [0.7.2] - 2026-10-31

- **Matriz de Contexto cuadrada**: pasa a 10 × 10 (100 celdas de un 1 %), así que la caja
  queda más baja sin cambiar de ancho; corrige el 10 × 16 de la 0.7.1.

## [0.7.1] - 2026-10-31

- **Vista `Control`** en el grupo ALFRED de la barra de actividades: acordeón `CONTROLES` con
  `‹ [terminal] ›` (abrir la sesión y cambiar de agente), `CONECTOR` y `MENTE GLOBAL`. Debajo,
  `GEN. IMÁGENES` y `CHATBOT` apagados con su hueco «Próximamente».
- **El Explorador se queda con lo suyo**: el lanzador de terminales, `CONECTORES` y
  `MENTE LOCAL` se mudan a `Control`. El mando queda en `GLOBAL` · `PROYECTO` ·
  `ASIGNAR AGENTES`, con el interruptor `ACEPTAR TODOS LOS PERMISOS` debajo. `ASIGNAR AGENTES`
  se apaga cuando el proveedor activo no es opencode.
- **Contexto con casillas más grandes**: la matriz pasa de 20 × 8 a 10 × 16, las mismas 160
  celdas en menos columnas, así que cada casilla crece en vez de estrecharse.
- **Límites de consumo**: el despliegue de cada proveedor se recuerda entre sesiones
  (`opencodeAgents.limitsCollapsed`), sin volver a abrirlas todas al reabrir la vista.

## [0.7.0] - 2026-10-31

- **El doble clic ya no crea nada**: edita la etiqueta de lo que haya debajo (un texto, un
  widget de `INTERFAZ`, un nodo o un conector) y en el vacío no hace nada.
- **Colocar un widget es por botón**: se elige la forma en la paleta, el botón queda luminoso,
  el widget sigue al puntero como fantasma y cae con su esquina donde se hace clic. `Esc` o
  cerrar la paleta cancela.
- **Copiar y pegar dentro de la pizarra**: `Ctrl+C`/`Ctrl+V` copian nodos con sus conectores,
  un conector suelto, un widget con su subárbol, un texto o una imagen. La copia vive en el
  panel, no en el portapapeles del sistema.
- **Widget `LISTA`** en `INTERFACES`, con filas, fila resaltada, icono por fila opcional y
  barra de desplazamiento opcional. Son **catorce** tipos, y los campos `icons` y `scroll`
  viajan en el contrato de la escena y en el MCP.
- **Contexto con maqueta nueva**: sesión y datos en la cabecera, matriz y leyenda lado a lado
  y `COMPACTAR` bajo la leyenda. La leyenda es la misma para opencode, Claude Code y Codex:
  Sistema, Conversación, Sin atribuir y Libre.
- **Dictado**: pegar texto ya no duplica saltos de línea (el CRLF se normaliza a LF).

## [0.6.2] - 2026-10-30

- **Una sola barra en la pizarra**: desaparece la segunda fila de ajustes (36 px fijos) y con
  ella el hueco que robaba al lienzo. Queda una fila: herramientas, `INTERFAZ` y los chips de
  capa.
- **Cada herramienta lleva su ventana** en un cajón único, con el mismo lenguaje que el de
  `INTERFAZ`: `NODO`, `CONECTOR`, `TEXTO`, `LÁPIZ`, `BORRADOR` e `INTERFAZ`. Se abre una a la
  vez al coger la herramienta y se cierra con su ✕ o con `Esc`; va superpuesta al lienzo, así
  que el encuadre no se mueve al abrirla.
- **La ventana no tapa lo que escribes**: al abrir el editor de un texto o de la etiqueta de un
  conector, la ventana se cierra antes de colocarlo. Si se quedaba encima, el `blur` con el
  texto aún vacío borraba el bloque recién creado. La selección abre `NODO`/`CONECTOR`/`TEXTO`
  solo con `SELECCIONAR` o `NODO`, y nunca pisa la paleta `INTERFAZ`.

## [0.6.1] - 2026-10-30

- **Estilo por widget en la capa INTERFACES**: cada widget lleva `fill` (`"auto"` es el relleno
  de su tipo, `"none"` lo deja transparente, o un `#rrggbb`), `stroke` (un color o `"none"`),
  `titleColor`, `titleSize` (de 8 a 48 px) y, solo en el menú, `orientation` (fila o columna).
  Vale para los trece tipos: el texto propio —título, etiqueta, botón, menú, pestañas,
  acordeón, campos, etiquetas de casilla y el glifo del icono— usa su color y su tamaño.
- **Cajón `INTERFAZ` más usable**: 280 px de ancho y más aire, la paleta con icono y rótulo
  corto, las acciones solo con icono y una sección `ESTILO` con chips `AUTO`/`SIN`, el
  selector de iconos en rejilla de doce y el reparto del menú, horizontal o vertical.
- **La ayuda de edición no sale en el PNG**: la etiqueta vacía (marco discontinuo y la palabra
  «etiqueta») se pinta con el flag `hints`, que el exportado apaga, así que un widget sin texto
  sale limpio en la imagen.
- **MCP**: `pizarra_ui_escribir` y `pizarra_ui_nodo` aceptan los cinco campos nuevos, y
  `pizarra_ui_escribir` documenta la lista completa del contrato de un widget.

## [0.6.0] - 2026-10-30

- **Capa INTERFACES en la pizarra**: wireframes funcionales, como árbol de widgets y no como
  dibujo. Trece tipos (`container`, `window`, `tabs-h`, `tabs-v`, `accordion`, `menu`, `label`,
  `input`, `textarea`, `choice`, `button`, `icon`, `image`), anidados por `parent` hasta 8
  niveles y 800 widgets, con coordenadas relativas a la caja útil del padre. La capa va entre
  `DIAGRAMA` e `IMÁGENES` y se enciende con su chip. El botón `INTERFAZ` abre un cajón con la
  paleta y el inspector del widget elegido: se inserta en el contenedor seleccionado, se mueve,
  se redimensiona, se anida y se borra. Un clic sobre el widget ya elegido simula su control
  (pestaña, acordeón, casilla), y con un widget `image` elegido, `Ctrl+V` le pone la imagen del
  portapapeles.
- **Tres herramientas MCP nuevas** de pizarra, hasta diez: `pizarra_ui_leer` devuelve el árbol
  de widgets con sus ids y su caja absoluta, `pizarra_ui_escribir` sustituye la capa entera y
  `pizarra_ui_nodo` da de alta, edita o borra un widget (al borrar se lleva sus descendientes).
  `pizarra_escribir` conserva la capa si no se le pasa, y `pizarra_leer` añade el recuento de
  widgets por tipo.

## [0.5.0] - 2026-10-30

- **Mente local (Ollama)**: pestaña central nueva, con botón `MENTE LOCAL` en el mando del
  Explorador (sustituye al de `PIZARRA`, que se sigue abriendo desde el bloc del dictado).
  Detecta si Ollama está instalado y lo instala o desinstala con `winget`. Enciende el cerebro
  (arranca `ollama serve` si hace falta) y lo apaga (para el proceso); el servidor se puede
  arrancar y parar también por separado, sin tocar el proveedor de opencode. El botón del
  Explorador brilla mientras el servidor responde. Lista los modelos con su
  tamaño y el espacio libre del disco, con filtro y orden; descarga uno nuevo con progreso y
  cancelación, borra los que sobran y marca un modelo preferido.
- **Proveedor `ollama` en opencode**: al encender escribe `provider.ollama`
  (`@ai-sdk/openai-compatible`, `http://127.0.0.1:11434/v1`) con los modelos instalados en el
  `opencode.json(c)` global, así que Ollama aparece en `CONECTORES` y en `ASIGNAR AGENTES`; al
  apagar lo retira. Con el cerebro encendido, descargar o borrar reescribe el proveedor. Al
  activar la extensión, si quedó encendido, el servidor vuelve solo.
- **Multipizarra**: la pizarra deja de ser una sola. Una tira de pestañas en la cabecera con
  `+` para añadir y `−` para eliminar (la pizarra 1 no se puede borrar: es la que leen y
  editan los agentes). Cambiar de pestaña vuelca lo dibujado en la que se deja; las extra viven
  en su propia carpeta dentro de los adjuntos, así que el MCP y el dictado siguen viendo la 1.
  `GUARDAR` escribe además la escena editable (`.json`) junto al PNG.
- **Seguridad**: no toca credenciales ni los demás proveedores; el config se edita con
  `jsonc-parser` conservando comentarios. Los modelos y Ollama se quedan en disco al apagar o
  desinstalar.

## [0.4.0] - 2026-10-30

- **El botón del MCP deja de preguntar**: ya no abre el selector de VS Code. Al activar, la
  extensión da de alta `mcp_alfred` sola en los agentes que encuentre (opencode, Claude Code,
  Claude Desktop, Cursor) y el botón del panel de VOZ pasa a ser `ALFRED MCP`, con punto verde
  o ámbar: enciende o apaga el servidor en todos ellos. Si se apaga a mano, el arranque no lo
  vuelve a encender.
- **La pizarra no se guarda en blanco al abrirla**: el panel medía el marco (y marcaba la
  copia como sucia) antes de recibir la escena, así que a veces el primer `snapshot` escribía
  un lienzo vacío encima de lo dibujado. Ahora no se guarda nada hasta que la escena está
  puesta.
- **El servidor MCP pasa a llamarse `mcp_alfred`** (antes `voz`) y su bundle es
  `dist/alfred-mcp.js`. Sigue cubriendo la voz con `speak` y `list_voices`, sin cambios.
  **Rompe** las configuraciones que lo llamen por `voz`: al activar, la extensión sustituye
  esa entrada del `opencode.json(c)` global por `mcp_alfred` (solo si su comando apuntaba a
  `voz-mcp.js`; un `voz` ajeno se respeta). El botón `ALFRED MCP` del panel da de alta
  `mcp_alfred` en opencode, Claude Code, Claude Desktop y Cursor, y retira la entrada vieja.
- **Herramientas MCP de pizarra**: siete herramientas sobre la escena editable del proyecto
  (`<proyecto>/.alfred/adjuntos/pizarra.json`). `pizarra_leer` devuelve lienzo, capas,
  nodos, aristas, textos e imágenes con ids e índices (imágenes resumidas por tamaño, trazos
  por número) y la ruta del PNG; `pizarra_escribir` sustituye la escena entera; `pizarra_lienzo`
  toca tamaño y fijado del lienzo, color e imagen de fondo, capas visibles y limpiar una capa;
  `pizarra_nodo`, `pizarra_arista`, `pizarra_texto` y `pizarra_imagen` crean, editan y borran
  cada elemento (formas, colores, iconos, flechas, codos, giros).
- **La pizarra se recarga sola**: el panel vigila `pizarra.json` y aplica lo que escriba el
  MCP sin mover la vista y con entrada de deshacer.
- **Carpeta de la pizarra publicada**: la extensión la deja en `%APPDATA%\voz\entorno.json`
  (`pizarraDir`) porque el MCP corre en otro proceso y no sabe qué proyecto está abierto.

## [0.3.5] - 2026-10-30

- **Interfaz de la pizarra**: letra más grande y rótulos menos apagados. Los botones pasan
  a 30-32 px con iconos SVG en lugar de texto (cabecera, herramientas y alinear/distribuir),
  y la barra se parte en dos filas: herramientas y capas arriba, ajustes contextuales abajo.
  La fila de ajustes tiene alto fijo y no se oculta ni cambia de alto al cambiar de
  herramienta: con `SELECCIONAR` y nada elegido queda el hueco reservado, y si el marco es
  muy estrecho se desplaza en horizontal. La capa `FONDO` enseña su color junto al chip
  y `DISCONTINUA` es una casilla con el estilo del HUD.
- **Asas de los conectores**: al seleccionar una arista solo se marcan los quiebres reales
  de la ruta, así que ya no parece que la línea tenga nodos sueltos. Los codos materializados
  se siguen marcando uno a uno.
- **Flecha al inicio**: nueva punta `←` en `FLECHAS`, que invierte la dirección. Al copiar a
  Mermaid se exporta cambiando de sitio los nodos, porque Mermaid no tiene flecha solo al
  inicio.
- **Aviso de multi-selección**: ya no habla del botón `ABAJO`, que ahora es un icono.
- **MCP de la consola en el Explorador**: los servidores que solo existen en el runtime de
  opencode (como `opencode_console`) ya salen en `GLOBAL`, leídos de `GET /api/mcp`, con el
  interruptor sin mando y la marca «consola de opencode». Los de la config no cambian.
- **Límites reales de OpenCode Go**: la tarjeta deja de estimar con las bases y lee el
  consumo de `GET /api/experimental/usage/limits` (porcentajes de 5 h, semana y mes con su
  reposición, y presupuestos en USD si los hay). La estimación local queda solo de
  respaldo, y las reposiciones largas se cuentan en días.

## [0.3.4] - 2026-10-29

- **Lápiz y borrador con `TRAZOS` oculta**: coger cualquiera de los dos enciende la capa
  (con aviso en el pie), así que lo que se pinta se ve. El chivato del pincel se dibuja
  siempre, y si la capa se apaga con la herramienta activa se avisa al empezar a pintar.

## [0.3.3] - 2026-10-29

- **Edición de conectores predecible**: los codos y los tramos se agarran donde se ven, y
  arrastrar un codo desplaza sus dos tramos sin mover el resto de la ruta. Pulsar ya no
  salta a la rejilla.
- **Texto de los nodos encajado**: la etiqueta se ajusta dentro de la silueta (rombo,
  elipse, inicio/fin, icono), siempre centrada, y encoge antes de salirse.
- **Color del texto del nodo**: controles `TEXTO` y `AUTO` (contraste con el relleno) por
  nodo.
- **Chivatos al dibujar**: con un nodo se ve su silueta y su medida; con el lápiz y el
  borrador, el círculo del grosor y el núcleo de la goma.

## [0.3.2] - 2026-10-29

- **Pizarra de workflows**: capa `DIAGRAMA` entre el fondo y las imágenes, para dibujar
  diagramas de flujo. Nodos con seis formas, doce iconos y texto, y conectores ortogonales
  con asas, anclaje automático al lado más cercano, codos arrastrables (`Alt` + clic añade,
  doble clic quita), etiquetas y flechas.
- **Edición del diagrama**: deshacer/rehacer de 50 pasos, multi-selección con alinear y
  distribuir, guías y rejilla, encaje del lienzo al contenido y `COPIAR MERMAID` al
  portapapeles.
- **Escena editable**: además del PNG, la pizarra guarda su escena en `pizarra.json`
  (saneada en el host); al reabrir manda la escena y el PNG solo se usa si no la hay.
- **Dictado**: la frase siguiente ya entra detrás de lo dictado, también cuando el bloc
  acaba en una imagen o un fichero adjunto.

## [0.3.1] - 2026-10-29

- **Bloc de notas del dictado**: botón `COPIAR` en el pie, que copia el texto al
  portapapeles con los adjuntos como rutas, igual que el envío a la terminal.

## [0.3.0] — 2026-10-28

- **Visor Alfred 3D**: editor propio para ficheros `.blend` (doble clic en el Explorador o
  «Abrir en Alfred 3D» en el menú contextual). Vista con three.js y órbitas, `OBJETOS` con
  ocultar y casilla de `TEXTURAS` (materiales reales o arcilla), `CÁMARAS` —la de escena es
  la que usa Blender al renderizar—, `LUCES` con encendido y deslizador de 0 a 200 %,
  animaciones con clip, frames `INICIO`/`FIN` y `PLAY`/`STOP`/`LOOP`. El estado visual
  sobrevive al cambiar de pestaña.
- **Render de un frame o de la tirada** con salida `<base>_frame<####>.png` en la carpeta que
  se elija, cancelable. Selector `MOTOR`: `VISOR` (por defecto, captura desde la propia
  ventana sin necesitar Blender, iluminación aproximada) o `BLENDER` (render fiel con el
  motor, la cámara y la resolución del `.blend`).
- **Blender es opcional y se autodetecta** (ajuste → `PATH` → `C:\Program Files\Blender
  Foundation` → registro de Windows; gana la versión más alta). El pie enseña el Blender en
  uso y `CAMBIAR` lo cambia, limpia la caché y reexporta. Sin Blender siguen abriendo las
  escenas ya cacheadas y las que traen un `<nombre>.glb` junto al `.blend` (sidecar), con su
  `<nombre>.meta.json` opcional.
- **Exportación y caché**: Blender CLI exporta el `.blend` a GLB y `meta.json` en el almacén
  global, cacheado por la fecha del `.blend`. El `.blend` nunca se guarda.
- **Ajuste nuevo** `opencodeAgents.blenderPath`. Los `.blend` de Blender 5.x necesitan
  Blender 5.2 o más nuevo: el 4.4 los rechaza y el aviso del visor enseña el error de Blender.

## [0.2.4] — 2026-10-28

- **Ecualizador de fuego**: la barra pasa a lienzo pixelado 128×72 con paleta de fuego y una
  onda que sale del centro hacia los lados. En reposo consume un solo fotograma, no un bucle.

## [0.2.3] — 2026-10-28

- **Ecualizador de barras pixeladas** en lugar de la esfera anterior.

## [0.2.2] — 2026-10-28

- **Pizarra**: selector de color de fondo, recordado entre sesiones.

## [0.2.1] — 2026-10-28

- **Pizarra**: «NUEVA DESDE PORTAPAPELES» fija el lienzo al tamaño real de la imagen, así que
  el PNG y la copia de trabajo pesan mucho menos.

## [0.2.0] — 2026-10-28

- **Servidor MCP `voz` dentro de la extensión**: viaja en el paquete (`dist/voz-mcp.js`) y el
  instalador lo registra como `node <extensión>/dist/voz-mcp.js`. Ya no depende del paquete
  externo `@sombra/voz-mcp`, que nunca se publicó. La ruta se repara sola al activar si cambia
  la versión instalada.

## [0.1.0] — 2026-10-27

Primera versión.

- **Explorador** de agentes, MCP, skills y plugins de opencode, con selector de agente de
  sesión y una terminal por agente. El `❯` actúa sobre la pestaña de la TUI.
- **Editor de agentes** (permisos por herramienta y por patrón) y **editor de subagentes**
  de Claude Code.
- **Asignación** de agentes a modelos, con grupos de favoritos, precios y pestañas de
  configuraciones que vuelcan el mapa en los `.md` al cambiar de pestaña.
- **Contexto** con desglose de la ventana y compactación.
- **Estadísticas** de agentes y de prompts, con línea de tiempo y subagentes en paralelo.
- **Conectores** de opencode y **límites de consumo** por proveedor.
- **Voz** (SAPI de Windows, Edge, OpenAI, ElevenLabs) y **dictado** (SAPI, Whisper local,
  nube) con bloc de notas y adjuntos.
- **Pizarra** por capas.

Claude Code y Codex están en fase **experimental**: su soporte todavía no funciona del todo
bien y puede cambiar.
