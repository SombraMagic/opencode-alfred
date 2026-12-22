/**
 * Panel «Explorador FTP»: pestaña central con la carpeta local a la izquierda y el servidor (FTP,
 * FTPS o SFTP) a la derecha. Las conexiones viven en `src/ftp/store.ts` y la red en `src/ftp/client.ts` (sin
 * `vscode`). Este panel no importa nada de `extension.ts`. No conecta solo ni sondea.
 *
 * PROTOCOLO
 * webview → host
 *   {type:"ready"}
 *   {type:"action", action:{type:"elegir", id}}                    cambia de conexión (desconecta)
 *   {type:"action", action:{type:"conectar", id}} / {type:"desconectar"}
 *   {type:"action", action:{type:"guardar"|"probar", conn:{id?,nombre,host,puerto,usuario,
 *       cifrado,certInvalido,rutaLocal,rutaRemota,rutaClave?}, clave?}}   `clave` solo si se escribió
 *   {type:"action", action:{type:"huella", req, aceptar}}          la huella la recuerda el host
 *   {type:"action", action:{type:"cerrarFormulario"}}              olvida lo aceptado sin guardar
 *   {type:"action", action:{type:"borrarConexion", id}}            ya confirmado en el webview
 *   {type:"action", action:{type:"examinar", que:"carpeta"|"clave"}}
 *   {type:"action", action:{type:"listar", lado, ruta, req}}
 *   {type:"action", action:{type:"abrir", ruta}}                   solo ficheros locales
 *   {type:"action", action:{type:"transferir", dir:"subir"|"bajar", rutas:[], destino, siExiste}}
 *   {type:"action", action:{type:"cancelar"}}
 *   {type:"action", action:{type:"crearCarpeta", lado, padre, nombre}}
 *   {type:"action", action:{type:"renombrar", lado, ruta, nombre}}
 *   {type:"action", action:{type:"borrar", lado, items:[{ruta,carpeta}]}}   ya confirmado
 * host → webview
 *   {type:"theme", theme}
 *   {type:"state", conexiones, activa, conectada, conectando, sesion, rutaDefecto}  sin contraseñas
 *   {type:"listado", lado, req, ruta, padre, entradas:[EntradaFtp & {ruta}], error?}
 *       `req: 0` = primer listado remoto al conectar
 *   {type:"guardada"} / {type:"formulario", text, error?} / {type:"carpeta"|"clave", ruta}
 *   {type:"huella", req, servidor, huella, anterior?}              `anterior`: la huella CAMBIÓ
 *   {type:"progreso", dir, p: ProgresoFtp|null}                    null = preparando
 *   {type:"conflicto", dir, rutas, destino, existentes}
 *   {type:"fin", dir, destino}
 *   {type:"cambio", lado, dir}                                     hay que relistar `dir`
 *   {type:"notice", text, error?}
 *
 * El MCP (y otras ventanas) escriben `ftp.json`: se vigila con `fs.watchFile`.
 */
import * as vscode from "vscode";
import { randomUUID } from "node:crypto";
import { readFileSync, unwatchFile, watchFile, type Stats } from "node:fs";
import { lstat, mkdir, readdir, rename, stat } from "node:fs/promises";
import { homedir } from "node:os";
import * as path from "node:path";
import { ConflictoFtp, HuellaFtp, type CifradoFtp, type ConexionFtp, type EntradaFtp, type ProgresoFtp } from "../ftp/types";
import { borrarConexion, claveDe, ftpFile, guardarConexion, guardarHuella, leerConexiones } from "../ftp/store";
import { resolverRemota, SesionFtp } from "../ftp/client";
import { deletePath, isWithin } from "../projectExplorer/operations";
import { currentTheme, themeLinks, themeScript } from "./theme";

const KEY_ULTIMA = "opencodeAgents.ftp.conexion";
const MAX_RUTA = 4096;
const MAX_RUTAS = 5000;
const CONTROL = /[\x00-\x1f\x7f]/;

type Lado = "local" | "remoto";
type Dir = "subir" | "bajar";
type SiExiste = "error" | "sobrescribir" | "omitir";

type FtpAction =
  | { type: "elegir" | "conectar" | "borrarConexion"; id: string }
  | { type: "desconectar" | "cancelar" | "cerrarFormulario" }
  | { type: "examinar"; que: "carpeta" | "clave" }
  | { type: "huella"; req: number; aceptar: boolean }
  | { type: "guardar" | "probar"; conn: ConexionFtp; clave?: string }
  | { type: "listar"; lado: Lado; ruta: string; req: number }
  | { type: "abrir"; ruta: string }
  | { type: "transferir"; dir: Dir; rutas: string[]; destino: string; siExiste: SiExiste }
  | { type: "crearCarpeta"; lado: Lado; padre: string; nombre: string }
  | { type: "renombrar"; lado: Lado; ruta: string; nombre: string }
  | { type: "borrar"; lado: Lado; items: { ruta: string; carpeta: boolean }[] };

const texto = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.length <= max && !CONTROL.test(v) ? v : undefined;

/** Ruta absoluta del lado pedido, normalizada; `undefined` si no vale. */
function ruta(lado: Lado, v: unknown): string | undefined {
  const t = texto(v, MAX_RUTA);
  if (!t) {
    return undefined;
  }
  if (lado === "remoto") {
    return t.startsWith("/") ? resolverRemota("/", t) : undefined;
  }
  // «C:» a secas sería la carpeta de trabajo de esa unidad, no su raíz.
  const local = /^[A-Za-z]:$/.test(t) ? `${t}\\` : t;
  return path.isAbsolute(local) ? path.resolve(local) : undefined;
}

/** Ruta escrita a mano: los espacios de los extremos solo se quitan si con ellos no vale. */
function rutaEscrita(lado: Lado, v: unknown): string | undefined {
  return ruta(lado, v) ?? (typeof v === "string" ? ruta(lado, v.trim()) : undefined);
}

/** Servidor SSH al que pertenece una huella. */
const destinoDe = (c: ConexionFtp): string => `${c.host.toLowerCase()}:${c.puerto}`;

/** Un solo segmento: sin separadores, sin `.`/`..` y, en local, sin lo que Windows no admite. */
function nombreValido(lado: Lado, v: unknown): string | undefined {
  const t = texto(v, 255);
  if (!t || !t.trim() || t === "." || t === ".." || /[\\/]/.test(t)) {
    return undefined;
  }
  // Windows quita los puntos y espacios finales: «nombre » o «nombre.» acabarían siendo «nombre».
  return lado === "local" && process.platform === "win32" && (/[:*?"<>|]/.test(t) || /[ .]$/.test(t)) ? undefined : t;
}

function parseConexion(raw: unknown): ConexionFtp | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const c = raw as Record<string, unknown>;
  const id = c.id === undefined ? "" : texto(c.id, 64);
  const nombre = texto(c.nombre, 80)?.trim();
  const host = texto(c.host, 255)?.trim();
  const usuario = texto(c.usuario, 255);
  const cifrado = (["no", "explicito", "implicito", "sftp"] as const).find((x) => x === c.cifrado) as CifradoFtp | undefined;
  const puerto = c.puerto;
  const rutaLocal = c.rutaLocal === "" ? "" : rutaEscrita("local", c.rutaLocal);
  const rutaRemota = rutaEscrita("remoto", c.rutaRemota || "/");
  const conClave = cifrado === "sftp" && typeof c.rutaClave === "string" && c.rutaClave.trim() !== "";
  const rutaClave = conClave ? rutaEscrita("local", c.rutaClave) : undefined;
  if (
    id === undefined || !nombre || !host || /\s/.test(host) || usuario === undefined || !cifrado ||
    typeof puerto !== "number" || !Number.isInteger(puerto) || puerto < 1 || puerto > 65535 ||
    rutaLocal === undefined || !rutaRemota || (conClave && !rutaClave)
  ) {
    return undefined;
  }
  // La huella nunca entra desde el webview: la pone el host.
  return {
    id, nombre, host, puerto, usuario, cifrado,
    certInvalido: (cifrado === "explicito" || cifrado === "implicito") && c.certInvalido === true,
    rutaLocal, rutaRemota, ...(rutaClave ? { rutaClave } : {}),
  };
}

/** El webview no es de fiar: solo pasan las acciones del panel, con su forma exacta y topes. */
export function parseAction(raw: unknown): FtpAction | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const a = raw as Record<string, unknown>;
  const lado: Lado | undefined = a.lado === "local" || a.lado === "remoto" ? a.lado : undefined;
  switch (a.type) {
    case "desconectar":
    case "cancelar":
    case "cerrarFormulario":
      return { type: a.type };
    case "examinar":
      return { type: "examinar", que: a.que === "clave" ? "clave" : "carpeta" };
    case "huella":
      return Number.isSafeInteger(a.req) && typeof a.aceptar === "boolean"
        ? { type: "huella", req: a.req as number, aceptar: a.aceptar }
        : undefined;
    case "elegir":
    case "conectar":
    case "borrarConexion": {
      const id = texto(a.id, 64);
      return id ? { type: a.type, id } : undefined;
    }
    case "guardar":
    case "probar": {
      const conn = parseConexion(a.conn);
      const clave = a.clave === undefined ? undefined : texto(a.clave, 1024);
      if (!conn || (a.clave !== undefined && clave === undefined)) {
        return undefined;
      }
      return { type: a.type, conn, clave: clave || undefined };
    }
    case "listar": {
      const r = lado && ruta(lado, a.ruta);
      return lado && r && Number.isSafeInteger(a.req) && (a.req as number) > 0
        ? { type: "listar", lado, ruta: r, req: a.req as number }
        : undefined;
    }
    case "abrir": {
      const r = ruta("local", a.ruta);
      return r ? { type: "abrir", ruta: r } : undefined;
    }
    case "transferir": {
      const dir = a.dir === "subir" || a.dir === "bajar" ? a.dir : undefined;
      const siExiste = (["error", "sobrescribir", "omitir"] as const).find((x) => x === a.siExiste);
      if (!dir || !siExiste || !Array.isArray(a.rutas) || !a.rutas.length || a.rutas.length > MAX_RUTAS) {
        return undefined;
      }
      const origen: Lado = dir === "subir" ? "local" : "remoto";
      const rutas = a.rutas.map((r) => ruta(origen, r));
      const destino = ruta(dir === "subir" ? "remoto" : "local", a.destino);
      return destino && rutas.every((r): r is string => !!r && r !== "/")
        ? { type: "transferir", dir, rutas, destino, siExiste }
        : undefined;
    }
    case "crearCarpeta": {
      const padre = lado && ruta(lado, a.padre);
      const nombre = lado && nombreValido(lado, a.nombre);
      // En el servidor un nombre con espacios en los extremos casi siempre es una errata.
      if (lado === "remoto" && nombre !== nombre?.trim()) {
        return undefined;
      }
      return lado && padre && nombre ? { type: "crearCarpeta", lado, padre, nombre } : undefined;
    }
    case "renombrar": {
      const r = lado && ruta(lado, a.ruta);
      const nombre = lado && nombreValido(lado, a.nombre);
      return lado && r && r !== "/" && nombre ? { type: "renombrar", lado, ruta: r, nombre } : undefined;
    }
    case "borrar": {
      if (!lado || !Array.isArray(a.items) || !a.items.length || a.items.length > MAX_RUTAS) {
        return undefined;
      }
      const items = a.items.map((i: unknown) => {
        const it = (i ?? {}) as Record<string, unknown>;
        return { ruta: ruta(lado, it.ruta) ?? "", carpeta: it.carpeta === true };
      });
      return items.every((i) => i.ruta && i.ruta !== "/") ? { type: "borrar", lado, items } : undefined;
    }
  }
  return undefined;
}

/** La papelera y el editor quitan puntos y espacios finales: actuarían sobre otro fichero. */
function exigirRutaFiel(r: string): void {
  if (process.platform === "win32" && r.split("\\").some((s) => /[ .]$/.test(s))) {
    throw new Error(`Windows confundiría «${r}» con otro nombre (acaba en punto o espacio): hazlo desde una terminal.`);
  }
}

/** Quita lo que ya viaja dentro de otra carpeta de la misma lista. */
function sinHijos(lado: Lado, rutas: string[]): string[] {
  const unicas = [...new Set(rutas)];
  return unicas.filter(
    (r) => !unicas.some((p) => p !== r && (lado === "local" ? isWithin(p, r) : r.startsWith(`${p}/`)))
  );
}

async function listarLocal(dir: string): Promise<(EntradaFtp & { ruta: string })[]> {
  const entradas = await readdir(dir, { withFileTypes: true });
  const out: (EntradaFtp & { ruta: string })[] = [];
  // Por tandas: miles de `stat` a la vez agotan descriptores.
  for (let i = 0; i < entradas.length; i += 64) {
    out.push(
      ...(await Promise.all(
        entradas.slice(i, i + 64).map(async (e) => {
          const abs = path.join(dir, e.name);
          let tipo: EntradaFtp["tipo"] = e.isDirectory() ? "carpeta" : e.isSymbolicLink() ? "enlace" : "fichero";
          let tam = 0;
          let fecha = 0;
          try {
            const s = await stat(abs);
            tipo = tipo === "enlace" && s.isFile() ? "fichero" : tipo;
            tam = s.isDirectory() ? 0 : s.size;
            fecha = Math.round(s.mtimeMs);
          } catch {
            // Enlace roto o sin permiso: se enseña igual, sin tamaño ni fecha.
          }
          return { nombre: e.name, tipo, tam, fecha, ruta: abs };
        })
      ))
    );
  }
  return out;
}

const motivo = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export class FtpPanel {
  public static current: FtpPanel | undefined;
  private static readonly viewType = "opencodeAgents.ftp";

  private readonly panel: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly file = ftpFile();
  private disposed = false;

  private activa = "";
  /** Conexión abierta (copia de cuando se abrió). */
  private conectada: ConexionFtp | undefined;
  private conectando = false;
  private nav: SesionFtp | undefined;
  private xfer: SesionFtp | undefined;
  private abort: AbortController | undefined;
  /** Huella SFTP a la espera de que el usuario la acepte; `probar` lleva los datos del formulario. */
  private pendiente?: { req: number; huella: string; conn: ConexionFtp; probar?: { clave?: string } };
  private reqHuella = 0;
  /** Aceptada al PROBAR y aún sin guardar; solo vale para ese host y puerto. */
  private probada?: { destino: string; huella: string };
  /** Sube al cerrar el formulario: lo que llegue de una prueba anterior se descarta. */
  private formulario = 0;
  /** Sube al conectar y desconectar: lo que llegue de una sesión anterior se descarta. */
  private sesion = 0;
  private readonly vigila = (cur: Stats, prev: Stats): void => {
    if (cur.mtimeMs !== prev.mtimeMs || cur.size !== prev.size) {
      this.sendState();
    }
  };

  static open(context: vscode.ExtensionContext): FtpPanel {
    if (FtpPanel.current) {
      FtpPanel.current.panel.reveal(vscode.ViewColumn.Active);
      return FtpPanel.current;
    }
    const panel = vscode.window.createWebviewPanel(FtpPanel.viewType, "Explorador FTP", vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "media")],
    });
    FtpPanel.current = new FtpPanel(panel, context);
    return FtpPanel.current;
  }

  private constructor(panel: vscode.WebviewPanel, private readonly context: vscode.ExtensionContext) {
    this.panel = panel;
    this.activa = context.globalState.get<string>(KEY_ULTIMA) ?? "";
    this.panel.webview.html = this.getHtml(this.panel.webview);
    watchFile(this.file, { interval: 1000 }, this.vigila);
    this.panel.onDidDispose(() => this.release(), null, this.disposables);
    this.panel.webview.onDidReceiveMessage(
      (message: { type?: string; action?: unknown }) => {
        if (message?.type === "ready") {
          this.postTheme();
          // El webview arranca de cero: lo que hubiera abierto se cierra.
          this.desconectar();
          return;
        }
        if (message?.type !== "action") {
          return;
        }
        const action = parseAction(message.action);
        if (!action) {
          const raw = message.action as { type?: unknown; dir?: unknown; rutas?: unknown; items?: unknown } | undefined;
          const tipo = raw?.type;
          const lista = tipo === "transferir" ? raw?.rutas : tipo === "borrar" ? raw?.items : undefined;
          const texto =
            Array.isArray(lista) && lista.length > MAX_RUTAS
              ? `No se pueden ${tipo === "borrar" ? "borrar" : "transferir"} más de ${MAX_RUTAS} elementos de una vez: selecciona la carpeta que los contiene.`
              : "Nombre o ruta no válidos.";
          if (tipo === "transferir") {
            this.rechazar(raw?.dir === "bajar" ? "bajar" : "subir", texto);
          } else if (tipo === "guardar" || tipo === "probar") {
            this.post({ type: "formulario", error: true, text: "Revisa los datos: nombre, servidor, puerto (1-65535) y rutas absolutas." });
          } else {
            this.avisar(texto, true);
          }
          return;
        }
        const sesion = this.sesion;
        void this.apply(action).catch((err) => {
          if (!(sesion === this.sesion && this.huellaEnSesion(err))) {
            this.avisar(motivo(err), true);
          }
        });
      },
      null,
      this.disposables
    );
  }

  /** Avisa al webview del estilo visual vigente. */
  postTheme(): void {
    this.post({ type: "theme", theme: currentTheme() });
  }

  private post(message: unknown): void {
    if (!this.disposed) {
      void this.panel.webview.postMessage(message);
    }
  }

  private avisar(text: string, error = false): void {
    this.post({ type: "notice", text, error });
  }

  /** El webview ya pintó la barra al pedir la transferencia: `fin` la retira. */
  private rechazar(dir: Dir, texto: string): void {
    this.avisar(texto, true);
    this.post({ type: "fin", dir, destino: "" });
  }

  private rutaDefecto(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? homedir();
  }

  private sendState(): void {
    if (this.disposed) {
      return;
    }
    const { conexiones, error } = leerConexiones();
    if (error) {
      // Lectura fallida: no se disfraza de «sin conexiones» ni se toca la sesión.
      this.avisar(error, true);
      return;
    }
    const abierta = this.conectada;
    if (abierta && JSON.stringify(conexiones.find((c) => c.id === abierta.id)) !== JSON.stringify(abierta)) {
      this.avisar("La conexión abierta cambió o se borró: se ha desconectado.");
      this.desconectar();
      return;
    }
    if (!conexiones.some((c) => c.id === this.activa)) {
      this.activa = conexiones[0]?.id ?? "";
    }
    this.post({
      type: "state",
      conexiones: conexiones.map(({ huella: _huella, ...c }) => c),
      activa: this.activa,
      conectada: this.conectada?.id ?? "",
      conectando: this.conectando,
      sesion: this.sesion,
      rutaDefecto: this.rutaDefecto(),
    });
  }

  private cerrarSesiones(): void {
    this.sesion++;
    this.abort?.abort();
    this.nav?.cerrar();
    this.xfer?.cerrar();
    this.nav = this.xfer = this.conectada = undefined;
    this.conectando = false;
  }

  private desconectar(): void {
    this.cerrarSesiones();
    this.sendState();
  }

  private remoto(): SesionFtp {
    if (!this.nav) {
      throw new Error("No hay conexión con el servidor.");
    }
    return this.nav;
  }

  private async elegir(id: string): Promise<void> {
    this.activa = id;
    await this.context.globalState.update(KEY_ULTIMA, id);
  }

  private async conectar(id: string): Promise<void> {
    const conn = leerConexiones().conexiones.find((c) => c.id === id);
    if (!conn) {
      this.avisar("Esa conexión ya no existe.", true);
      this.sendState();
      return;
    }
    this.cerrarSesiones();
    const sesion = this.sesion;
    await this.elegir(id);
    if (sesion !== this.sesion) {
      return;
    }
    this.conectando = true;
    this.sendState();
    let nueva: SesionFtp | undefined;
    try {
      nueva = new SesionFtp(conn, claveDe(id));
      this.nav = nueva;
      const inicio = resolverRemota("/", conn.rutaRemota || "/");
      const entradas = await nueva.listar(inicio);
      if (sesion !== this.sesion) {
        nueva.cerrar();
        return;
      }
      this.conectando = false;
      this.conectada = conn;
      this.sendState();
      this.postListado("remoto", 0, inicio, entradas);
    } catch (err) {
      nueva?.cerrar();
      if (sesion === this.sesion) {
        this.desconectar();
        if (err instanceof HuellaFtp) {
          this.pedirHuella(err, conn);
        } else {
          this.avisar(`No se pudo conectar: ${motivo(err)}`, true);
        }
      }
    }
  }

  private pedirHuella(err: HuellaFtp, conn: ConexionFtp, probar?: { clave?: string }): void {
    this.pendiente = { req: ++this.reqHuella, huella: err.huella, conn, probar };
    this.post({
      type: "huella",
      req: this.reqHuella,
      servidor: `${conn.host}:${conn.puerto}`,
      huella: err.huella,
      anterior: err.anterior,
    });
  }

  /** La sesión abierta se topó con otra huella (reconexión): se cierra todo antes de preguntar. */
  private huellaEnSesion(err: unknown): boolean {
    const conn = this.conectada;
    if (!(err instanceof HuellaFtp) || !conn) {
      return false;
    }
    this.desconectar();
    this.pedirHuella(err, conn);
    return true;
  }

  private async responderHuella(req: number, aceptar: boolean): Promise<void> {
    const p = this.pendiente;
    if (!p || p.req !== req) {
      return;
    }
    this.pendiente = undefined;
    if (!aceptar) {
      if (p.probar) {
        this.post({ type: "formulario", error: true, text: "Huella no aceptada: no se ha conectado." });
      } else {
        this.avisar("Huella no aceptada: no se ha conectado.", true);
      }
      return;
    }
    if (p.probar) {
      this.probada = { destino: destinoDe(p.conn), huella: p.huella };
      return this.probar(p.conn, p.probar.clave);
    }
    const actual = leerConexiones().conexiones.find((c) => c.id === p.conn.id);
    if (!actual || actual.cifrado !== "sftp" || destinoDe(actual) !== destinoDe(p.conn)) {
      this.avisar("La conexión cambió mientras tanto: la huella no se ha guardado.", true);
      return;
    }
    this.cerrarSesiones();
    await guardarHuella(actual.id, p.huella);
    await this.conectar(actual.id);
  }

  /** La huella que corresponde a lo escrito: la aceptada al probar o la guardada para ese servidor. */
  private huellaPara(conn: ConexionFtp): string | undefined {
    if (conn.cifrado !== "sftp") {
      return undefined;
    }
    if (this.probada?.destino === destinoDe(conn)) {
      return this.probada.huella;
    }
    const guardada = leerConexiones().conexiones.find((c) => c.id === conn.id);
    return guardada && guardada.cifrado === "sftp" && destinoDe(guardada) === destinoDe(conn) ? guardada.huella : undefined;
  }

  private postListado(lado: Lado, req: number, dir: string, entradas: EntradaFtp[]): void {
    const padre = lado === "local" ? path.dirname(dir) : path.posix.dirname(dir);
    this.post({
      type: "listado",
      lado,
      req,
      ruta: dir,
      padre: padre === dir ? "" : padre,
      entradas:
        lado === "local"
          ? entradas
          : entradas
              .filter((e) => e.nombre !== "." && e.nombre !== "..")
              .map((e) => ({ ...e, ruta: resolverRemota(dir, e.nombre) })),
    });
  }

  private async listar(lado: Lado, dir: string, req: number): Promise<void> {
    const sesion = this.sesion;
    try {
      const entradas =
        lado === "local" ? await listarLocal(dir) : await this.remoto().listar(dir);
      if (lado === "local" || sesion === this.sesion) {
        this.postListado(lado, req, dir, entradas);
      }
    } catch (err) {
      if (lado === "remoto" && sesion === this.sesion && this.huellaEnSesion(err)) {
        return;
      }
      if (lado === "local" || sesion === this.sesion) {
        this.post({ type: "listado", lado, req, ruta: dir, padre: "", entradas: [], error: motivo(err) });
      }
    }
  }

  private async guardar(conn: ConexionFtp, clave?: string): Promise<void> {
    if (conn.id && clave === undefined) {
      const { conexiones, error } = leerConexiones();
      if (!error && !conexiones.some((c) => c.id === conn.id)) {
        this.post({ type: "formulario", error: true, text: "Esa conexión se borró: escribe de nuevo la contraseña." });
        return;
      }
    }
    const id = conn.id || randomUUID();
    const huella = this.huellaPara(conn);
    try {
      await guardarConexion(
        { ...conn, id, rutaLocal: conn.rutaLocal || this.rutaDefecto(), ...(huella ? { huella } : {}) },
        clave
      );
    } catch (err) {
      // El store valida (nombre duplicado incluido) y da el mensaje listo.
      this.post({ type: "formulario", error: true, text: motivo(err) });
      return;
    }
    // Guardar deja elegida esta conexión: lo que hubiera abierto (ella u otra) se cierra.
    if (this.conectada || this.conectando) {
      this.cerrarSesiones();
    }
    this.probada = this.pendiente = undefined;
    await this.elegir(id);
    this.post({ type: "guardada" });
    this.sendState();
  }

  private async probar(conn: ConexionFtp, clave?: string): Promise<void> {
    let prueba: SesionFtp | undefined;
    const formulario = this.formulario;
    try {
      const huella = this.huellaPara(conn);
      // La guardada solo vale si sigue siendo lo mismo (contraseña o frase de paso), como al guardar.
      const antes = leerConexiones().conexiones.find((c) => c.id === conn.id);
      const guardada = antes && !!antes.rutaClave === !!conn.rutaClave ? claveDe(antes.id) : "";
      prueba = new SesionFtp({ ...conn, ...(huella ? { huella } : {}) }, clave ?? guardada);
      const n = (await prueba.listar(conn.rutaRemota)).length;
      if (formulario === this.formulario) {
        this.post({ type: "formulario", text: `Conexión correcta: ${n} elemento(s) en ${conn.rutaRemota}.` });
      }
    } catch (err) {
      if (formulario !== this.formulario) {
        return;
      }
      if (err instanceof HuellaFtp) {
        this.post({ type: "formulario", text: "Falta aceptar la huella del servidor." });
        this.pedirHuella(err, conn, { clave });
      } else {
        this.post({ type: "formulario", error: true, text: `No se pudo conectar: ${motivo(err)}` });
      }
    } finally {
      prueba?.cerrar();
    }
  }

  private async transferir(a: Extract<FtpAction, { type: "transferir" }>): Promise<void> {
    const conn = this.conectada;
    if (!conn) {
      this.rechazar(a.dir, "No hay conexión con el servidor.");
      return;
    }
    if (this.abort) {
      this.rechazar(a.dir, "Ya hay una transferencia en curso.");
      return;
    }
    const abort = new AbortController();
    this.abort = abort;
    const sesion = this.sesion;
    const { dir, destino } = a;
    this.post({ type: "progreso", dir, p: null });
    let ultimo = 0;
    const opciones = {
      siExiste: a.siExiste,
      signal: abort.signal,
      progreso: (p: ProgresoFtp): void => {
        if (Date.now() - ultimo >= 100 || p.hechos === p.total) {
          ultimo = Date.now();
          this.post({ type: "progreso", dir, p });
        }
      },
    };
    try {
      const s = (this.xfer ??= new SesionFtp(conn, claveDe(conn.id)));
      const rutas = sinHijos(dir === "subir" ? "local" : "remoto", a.rutas);
      const r = dir === "subir" ? await s.subir(rutas, destino, opciones) : await s.bajar(rutas, destino, opciones);
      this.avisar(
        `${dir === "subir" ? "Subidos" : "Bajados"} ${r.ficheros} fichero(s)` +
          (r.omitidos ? `, ${r.omitidos} omitido(s).` : ".")
      );
    } catch (err) {
      if (err instanceof ConflictoFtp) {
        if (sesion === this.sesion) {
          this.post({ type: "conflicto", dir, rutas: a.rutas, destino, existentes: err.rutas });
        }
      } else if (!(sesion === this.sesion && this.huellaEnSesion(err))) {
        // Tras un corte o un error la conexión puede quedar a medias: la siguiente abre otra.
        this.xfer?.cerrar();
        this.xfer = undefined;
        this.avisar(
          abort.signal.aborted ? "Transferencia cancelada." : `La transferencia falló: ${motivo(err)}`,
          !abort.signal.aborted
        );
      }
    } finally {
      this.abort = undefined;
      this.post({ type: "fin", dir, destino: sesion === this.sesion || dir === "bajar" ? destino : "" });
    }
  }

  private async crearCarpeta(lado: Lado, padre: string, nombre: string): Promise<void> {
    if (lado === "local") {
      await mkdir(path.join(padre, nombre));
    } else {
      await this.remoto().crearCarpeta(resolverRemota(padre, nombre));
    }
  }

  private async renombrar(lado: Lado, de: string, nombre: string): Promise<string> {
    if (lado === "local") {
      const padre = path.dirname(de);
      if (padre === de) {
        throw new Error("La raíz de una unidad no se puede renombrar.");
      }
      const a = path.join(padre, nombre);
      const origen = await lstat(de, { bigint: true });
      const ocupado = await lstat(a, { bigint: true }).catch(() => undefined);
      // Cambiar solo mayúsculas apunta al mismo fichero: no cuenta como ocupado.
      const mismo = ocupado && ocupado.ino === origen.ino && ocupado.dev === origen.dev && de.toLowerCase() === a.toLowerCase();
      if (ocupado && !mismo) {
        throw new Error(`Ya existe «${nombre}» en esa carpeta.`);
      }
      await rename(de, a);
      return padre;
    }
    const padre = path.posix.dirname(de);
    if (path.posix.basename(de) !== nombre) {
      await this.remoto().renombrar(de, resolverRemota(padre, nombre));
    }
    return padre;
  }

  private async borrar(lado: Lado, items: { ruta: string; carpeta: boolean }[]): Promise<void> {
    const rutas = sinHijos(lado, items.map((i) => i.ruta));
    const padres = new Set<string>();
    const servidor = lado === "remoto" ? this.remoto() : undefined;
    const sesion = this.sesion;
    try {
      for (const r of rutas) {
        if (!servidor) {
          if (path.dirname(r) === r) {
            throw new Error("La raíz de una unidad no se puede borrar.");
          }
          exigirRutaFiel(r);
          await deletePath(r, true);
          padres.add(path.dirname(r));
        } else {
          // Un cliente cerrado se reconecta solo: tras desconectar no se sigue borrando.
          if (sesion !== this.sesion) {
            throw new Error("Se ha desconectado: el borrado queda a medias.");
          }
          const recursivo = items.some((i) => i.ruta === r && i.carpeta);
          await servidor.borrar(r, { recursivo });
          padres.add(path.posix.dirname(r));
        }
      }
    } finally {
      // También si falla a medias: lo ya borrado tiene que desaparecer del árbol.
      for (const dir of padres.size ? padres : [lado === "local" ? path.dirname(rutas[0]) : path.posix.dirname(rutas[0])]) {
        this.post({ type: "cambio", lado, dir });
      }
    }
  }

  private async apply(a: FtpAction): Promise<void> {
    switch (a.type) {
      case "elegir":
        await this.elegir(a.id);
        this.desconectar();
        return;
      case "conectar":
        return this.conectar(a.id);
      case "desconectar":
        this.desconectar();
        return;
      case "guardar":
        return this.guardar(a.conn, a.clave);
      case "probar":
        return this.probar(a.conn, a.clave);
      case "borrarConexion":
        if (this.activa === a.id) {
          this.cerrarSesiones();
        }
        await borrarConexion(a.id);
        this.sendState();
        return;
      case "examinar": {
        const clave = a.que === "clave";
        const [uri] =
          (await vscode.window.showOpenDialog({
            canSelectFiles: clave,
            canSelectFolders: !clave,
            canSelectMany: false,
            openLabel: clave ? "Elegir clave privada" : "Elegir carpeta",
            defaultUri: vscode.Uri.file(this.rutaDefecto()),
          })) ?? [];
        if (uri) {
          this.post({ type: a.que, ruta: uri.fsPath });
        }
        return;
      }
      case "huella":
        return this.responderHuella(a.req, a.aceptar);
      case "cerrarFormulario":
        this.formulario++;
        this.probada = undefined;
        if (this.pendiente?.probar) {
          this.pendiente = undefined;
        }
        return;
      case "listar":
        return this.listar(a.lado, a.ruta, a.req);
      case "abrir":
        exigirRutaFiel(a.ruta);
        await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(a.ruta));
        return;
      case "transferir":
        return this.transferir(a);
      case "cancelar":
        this.abort?.abort();
        return;
      case "crearCarpeta":
        await this.crearCarpeta(a.lado, a.padre, a.nombre);
        this.post({ type: "cambio", lado: a.lado, dir: a.padre });
        return;
      case "renombrar":
        this.post({ type: "cambio", lado: a.lado, dir: await this.renombrar(a.lado, a.ruta, a.nombre) });
        return;
      case "borrar":
        return this.borrar(a.lado, a.items);
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const nonce = getNonce();
    const media = (file: string): string =>
      webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "media", file)).toString();
    let template: string;
    try {
      template = readFileSync(path.join(this.context.extensionUri.fsPath, "media", "ftp.html"), "utf8");
    } catch {
      return '<!DOCTYPE html><html lang="es"><body>No se encontró media/ftp.html.</body></html>';
    }
    return template
      .replaceAll("%%CSP%%", webview.cspSource)
      .replaceAll("%%NONCE%%", nonce)
      .replaceAll("%%THEME_LINKS%%", themeLinks(this.context.extensionUri, webview, []))
      .replaceAll("%%THEME_SCRIPT%%", themeScript(this.context.extensionUri, webview, nonce))
      .replaceAll("%%STYLE%%", media("ftp.css"))
      .replaceAll("%%SCRIPT%%", media("ftp.js"));
  }

  private release(): void {
    this.disposed = true;
    unwatchFile(this.file, this.vigila);
    this.cerrarSesiones();
    if (FtpPanel.current === this) {
      FtpPanel.current = undefined;
    }
    while (this.disposables.length) {
      this.disposables.pop()?.dispose();
    }
  }
}

function getNonce(): string {
  let text = "";
  const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
