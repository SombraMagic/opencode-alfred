/**
 * Sesión FTP/FTPS (`basic-ftp`) o SFTP (`sftp.ts`), sin `vscode`: la usan el panel y el MCP `mcp_alfred`.
 * Los recorridos de carpetas son propios (progreso, cancelación, sin seguir enlaces) y los
 * nombres que manda el servidor se tratan como dato no fiable.
 */
import { Client, FTPError } from "basic-ftp";
import { randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, rename, rm } from "node:fs/promises";
import type { Stats } from "node:fs";
import { isIP } from "node:net";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { ClienteSftp, ErrorSftp, type Listado, type Protocolo } from "./sftp";
import {
  ConflictoFtp,
  HuellaFtp,
  type ConexionFtp,
  type EntradaFtp,
  type OpcionesTransferencia,
  type ResultadoTransferencia,
} from "./types";

const TIMEOUT_MS = 30_000;
const MAX_PROFUNDIDAD = 64;
const MAX_ENTRADAS = 50_000;
const CONTROL = /[\x00-\x1f\x7f]/;
const CANCELADA = "Transferencia cancelada.";

/** Ruta remota absoluta y normalizada; las relativas cuelgan de `base`. */
export function resolverRemota(base: string, ruta: string): string {
  if (CONTROL.test(base) || CONTROL.test(ruta))
    throw new Error("La ruta remota tiene caracteres de control (saltos de línea, tabuladores...).");
  const r = ruta.startsWith("/") ? posix.normalize(ruta) : posix.join("/", base, ruta);
  return r.length > 1 && r.endsWith("/") ? r.slice(0, -1) : r;
}

function absoluta(ruta: string): string {
  if (!ruta.startsWith("/")) throw new Error(`La ruta remota debe ser absoluta: ${ruta}`);
  return resolverRemota("/", ruta);
}

/** Un nombre del servidor que no puede salir de su carpeta. */
function nombreRemotoValido(n: string): boolean {
  return !!n && n !== "." && n !== ".." && !n.includes("/") && !CONTROL.test(n);
}

/** Además de lo anterior, que se pueda crear en Windows sin irse a otro sitio. */
function nombreLocalValido(n: string): boolean {
  if (!nombreRemotoValido(n)) return false;
  if (process.platform !== "win32") return true;
  if (/[\\:<>"|?*]/.test(n) || /^[. ]+$/.test(n)) return false;
  return !/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i.test(n.split(".")[0].trimEnd());
}

function lstatO(ruta: string): Promise<Stats | undefined> {
  return lstat(ruta).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return undefined;
    throw err;
  });
}

interface Fichero {
  origen: string;
  destino: string;
  tam: number;
}

/** Lo que hay que crear y copiar, calculado entero antes de tocar nada. */
interface Plan {
  carpetas: string[];
  ficheros: Fichero[];
  /** Enlaces simbólicos y ficheros que ya existían (`omitir`). */
  omitidos: number;
}

function contar(plan: Plan, profundidad: number): void {
  if (profundidad > MAX_PROFUNDIDAD)
    throw new Error(`Hay más de ${MAX_PROFUNDIDAD} niveles de carpetas: transfiere una subcarpeta.`);
  if (plan.carpetas.length + plan.ficheros.length >= MAX_ENTRADAS)
    throw new Error(`Hay más de ${MAX_ENTRADAS} entradas: transfiere una parte.`);
}

/** Dos orígenes que irían al mismo sitio se machacarían entre sí. */
function sinDuplicados(plan: Plan, clave: (ruta: string) => string): void {
  const vistos = new Set<string>();
  for (const ruta of [...plan.carpetas, ...plan.ficheros.map((f) => f.destino)]) {
    const k = clave(ruta);
    if (vistos.has(k)) throw new Error(`Dos elementos de la transferencia irían a la misma ruta: ${ruta}`);
    vistos.add(k);
  }
}

/** Aplica `siExiste` a los conflictos ya detectados. */
function resolverConflictos(plan: Plan, conflictos: string[], opciones: OpcionesTransferencia): void {
  if (!conflictos.length || opciones.siExiste === "sobrescribir") return;
  if (opciones.siExiste !== "omitir") throw new ConflictoFtp(conflictos);
  const fuera = new Set(conflictos);
  plan.ficheros = plan.ficheros.filter((f) => !fuera.has(f.destino));
  plan.omitidos += conflictos.length;
}

export class SesionFtp {
  private readonly cliente: Protocolo;
  private cola: Promise<unknown> = Promise.resolve();
  /** Sube con `cerrar()`: lo que estuviera en cola ya no se ejecuta. */
  private generacion = 0;

  constructor(
    private readonly conexion: ConexionFtp,
    private readonly clave: string,
  ) {
    this.cliente = conexion.cifrado === "sftp" ? new ClienteSftp() : new Client(TIMEOUT_MS);
  }

  cerrar(): void {
    this.generacion++;
    this.cliente.close();
  }

  listar(ruta: string): Promise<EntradaFtp[]> {
    return this.operar(() => this.leerCarpeta(absoluta(ruta)));
  }

  crearCarpeta(ruta: string): Promise<void> {
    return this.operar(async () => {
      const r = absoluta(ruta);
      if (await this.existeCarpeta(r)) throw new Error(`Ya existe la carpeta ${r}`);
      await this.mkdir(r);
    });
  }

  renombrar(de: string, a: string): Promise<void> {
    return this.operar(async () => {
      const origen = absoluta(de);
      const destino = absoluta(a);
      if (origen === "/" || destino === "/") throw new Error("La raíz `/` no se puede renombrar.");
      if (!(await this.entrada(origen))) throw new Error(`No existe ${origen}`);
      // Sin distinguir caja (hay servidores que no la distinguen); cambiar solo la del propio origen vale.
      const nombre = posix.basename(destino).toLowerCase();
      const propia = posix.dirname(origen) === posix.dirname(destino) ? posix.basename(origen) : undefined;
      const choca = (await this.leerCarpeta(posix.dirname(destino))).find(
        (e) => e.nombre !== propia && e.nombre.toLowerCase() === nombre,
      );
      if (choca)
        throw new Error(
          `Ya existe ${posix.join(posix.dirname(destino), choca.nombre)}: no se sobrescribe al renombrar.`,
        );
      await this.cliente.rename(origen, destino);
    });
  }

  borrar(ruta: string, { recursivo }: { recursivo: boolean }): Promise<void> {
    return this.operar(async () => {
      const r = absoluta(ruta);
      if (r === "/") throw new Error("No se puede borrar la raíz `/`.");
      const e = await this.entrada(r);
      if (!e) throw new Error(`No existe ${r}`);
      // Un enlace se borra como enlace: nunca se entra en su destino.
      if (e.tipo !== "carpeta") {
        await this.cliente.remove(r);
        return;
      }
      if (!recursivo && (await this.leerCarpeta(r)).length)
        throw new Error(`La carpeta ${r} no está vacía: para borrarla con su contenido hay que pedir el borrado recursivo.`);
      const plan: Plan = { carpetas: [], ficheros: [], omitidos: 0 };
      const recorrer = async (dir: string, nivel: number): Promise<void> => {
        contar(plan, nivel);
        plan.carpetas.push(dir);
        for (const hijo of await this.leerCarpeta(dir)) {
          const h = posix.join(dir, hijo.nombre);
          if (hijo.tipo === "carpeta") await recorrer(h, nivel + 1);
          else {
            contar(plan, nivel);
            plan.ficheros.push({ origen: h, destino: h, tam: 0 });
          }
        }
      };
      await recorrer(r, 0);
      for (const f of plan.ficheros) await this.cliente.remove(f.origen);
      for (const dir of plan.carpetas.reverse()) await this.cliente.removeEmptyDir(dir);
    });
  }

  subir(locales: string[], carpetaRemota: string, opciones: OpcionesTransferencia): Promise<ResultadoTransferencia> {
    return this.operar(async () => {
      const raiz = absoluta(carpetaRemota);
      const plan: Plan = { carpetas: [], ficheros: [], omitidos: 0 };
      const recorrer = async (local: string, remota: string, nivel: number): Promise<void> => {
        this.cortar(opciones.signal);
        contar(plan, nivel);
        const s = await lstat(local);
        if (s.isSymbolicLink()) {
          if (!nivel) throw new Error(`${local} es un enlace simbólico: no se siguen.`);
          plan.omitidos++;
        } else if (s.isDirectory()) {
          plan.carpetas.push(remota);
          for (const n of await readdir(local)) await recorrer(join(local, n), resolverRemota(remota, n), nivel + 1);
        } else if (s.isFile()) {
          plan.ficheros.push({ origen: local, destino: remota, tam: s.size });
        }
      };
      for (const local of locales) {
        const nombre = basename(resolve(local));
        if (!isAbsolute(local) || !nombre) throw new Error(`Ruta local no válida (absoluta y no una unidad entera): ${local}`);
        await recorrer(resolve(local), resolverRemota(raiz, nombre), 0);
      }
      // ponytail: dos orígenes que solo difieren en caja se pisan en un servidor que no la distingue; no
      // se prohíbe porque en Unix es legal. Para cerrarlo habría que sondear cómo se porta el servidor.
      sinDuplicados(plan, (r) => r);

      // Listados del destino: solo de las carpetas que ya existen.
      const listados = new Map<string, Map<string, EntradaFtp>>();
      const sinCaja = new Map<string, Map<string, EntradaFtp>>();
      const listarDestino = async (dir: string) => {
        const entradas = await this.leerCarpeta(dir);
        listados.set(dir, new Map(entradas.map((e) => [e.nombre, e])));
        sinCaja.set(dir, new Map(entradas.map((e) => [e.nombre.toLowerCase(), e])));
      };
      const existente = (ruta: string) => listados.get(posix.dirname(ruta))?.get(posix.basename(ruta));
      /** La entrada que solo difiere en mayúsculas. */
      const variante = (ruta: string) => sinCaja.get(posix.dirname(ruta))?.get(posix.basename(ruta).toLowerCase());
      if (await this.existeCarpeta(raiz)) await listarDestino(raiz);
      // En preorden: el listado del padre ya está cuando se mira el hijo.
      for (const dir of plan.carpetas) {
        let e = existente(dir);
        if (!e) {
          // Con otra caja: solo es la misma carpeta si el servidor deja entrar con este nombre.
          e = variante(dir);
          if (!e || !(await this.existeCarpeta(dir))) continue;
        }
        if (e.tipo !== "carpeta") throw new Error(`En el servidor ${dir} no es una carpeta (${e.tipo}): no se sustituye.`);
        this.cortar(opciones.signal);
        await listarDestino(dir);
      }
      const conflictos: string[] = [];
      for (const f of plan.ficheros) {
        // La variante cuenta como conflicto aunque el servidor distinga caja: mejor preguntar que pisar.
        const e = existente(f.destino) ?? variante(f.destino);
        if (!e) continue;
        if (e.tipo !== "fichero") throw new Error(`En el servidor ${f.destino} ya existe como ${e.tipo}: no se sustituye por un fichero.`);
        conflictos.push(f.destino);
      }
      resolverConflictos(plan, conflictos, opciones);

      await this.asegurarCarpeta(raiz);
      for (const dir of plan.carpetas) {
        this.cortar(opciones.signal);
        if (!listados.has(dir)) await this.mkdir(dir);
      }
      // ponytail: se sube directo al nombre final; un corte deja el fichero remoto a medias. Para
      // evitarlo, subir a un temporal y renombrar (no todos los servidores dejan renombrar encima).
      return this.copiar(plan, opciones, async (f) => {
        await this.cliente.uploadFrom(f.origen, f.destino);
      });
    }, opciones.signal);
  }

  bajar(remotas: string[], carpetaLocal: string, opciones: OpcionesTransferencia): Promise<ResultadoTransferencia> {
    return this.operar(async () => {
      if (!isAbsolute(carpetaLocal)) throw new Error(`La carpeta local debe ser absoluta: ${carpetaLocal}`);
      const raiz = resolve(carpetaLocal);
      const plan: Plan = { carpetas: [], ficheros: [], omitidos: 0 };
      const unir = (dir: string, nombre: string): string => {
        const destino = join(dir, nombre);
        const rel = relative(raiz, destino);
        if (!nombreLocalValido(nombre) || !rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))
          throw new Error(`El servidor tiene un nombre que no se puede crear en local: ${JSON.stringify(nombre)}. No se ha transferido nada.`);
        return destino;
      };
      const recorrer = async (remota: string, local: string, e: EntradaFtp, nivel: number): Promise<void> => {
        this.cortar(opciones.signal);
        contar(plan, nivel);
        if (e.tipo === "enlace") {
          if (!nivel) throw new Error(`${remota} es un enlace simbólico: no se siguen.`);
          plan.omitidos++;
        } else if (e.tipo === "carpeta") {
          plan.carpetas.push(local);
          for (const h of await this.leerCarpeta(remota))
            await recorrer(posix.join(remota, h.nombre), unir(local, h.nombre), h, nivel + 1);
        } else {
          plan.ficheros.push({ origen: remota, destino: local, tam: e.tam });
        }
      };
      for (const origen of remotas) {
        const r = absoluta(origen);
        if (r === "/") {
          // La raíz no tiene nombre: su contenido cae directamente en la carpeta de destino.
          for (const h of await this.leerCarpeta(r)) await recorrer(posix.join(r, h.nombre), unir(raiz, h.nombre), h, 1);
          continue;
        }
        const e = await this.entrada(r);
        if (!e) throw new Error(`No existe ${r}`);
        await recorrer(r, unir(raiz, e.nombre), e, 0);
      }
      sinDuplicados(plan, (r) => (process.platform === "win32" ? r.toLowerCase() : r));

      for (const dir of plan.carpetas) {
        const s = await lstatO(dir);
        if (s && !s.isDirectory()) throw new Error(`En local ${dir} no es una carpeta: no se sustituye ni se sigue.`);
      }
      const conflictos: string[] = [];
      for (const f of plan.ficheros) {
        const s = await lstatO(f.destino);
        if (!s) continue;
        if (s.isDirectory()) throw new Error(`En local ${f.destino} es una carpeta: no se sustituye por un fichero.`);
        conflictos.push(f.destino);
      }
      resolverConflictos(plan, conflictos, opciones);

      await mkdir(raiz, { recursive: true });
      for (const dir of plan.carpetas) await mkdir(dir, { recursive: true });
      return this.copiar(plan, opciones, async (f) => {
        const tmp = join(dirname(f.destino), `.alfred-ftp-${randomBytes(6).toString("hex")}.tmp`);
        try {
          await this.cliente.downloadTo(tmp, f.origen);
          this.cortar(opciones.signal);
          await rename(tmp, f.destino);
        } catch (err) {
          await rm(tmp, { force: true }).catch(() => undefined);
          throw err;
        }
      });
    }, opciones.signal);
  }

  /** Copia los ficheros del plan de uno en uno, informando del progreso. */
  private async copiar(
    plan: Plan,
    opciones: OpcionesTransferencia,
    uno: (f: Fichero) => Promise<void>,
  ): Promise<ResultadoTransferencia> {
    const total = plan.ficheros.length;
    const bytesTotal = plan.ficheros.reduce((n, f) => n + f.tam, 0);
    let bytes = 0;
    let hechos = 0;
    try {
      for (const f of plan.ficheros) {
        this.cortar(opciones.signal);
        const avisar = (llevados: number) =>
          opciones.progreso?.({ fichero: f.origen, hechos, total, bytes: bytes + llevados, bytesTotal });
        avisar(0);
        this.cliente.trackProgress((p) => avisar(p.bytes));
        await uno(f);
        this.cliente.trackProgress();
        bytes += f.tam;
        hechos++;
        avisar(0);
      }
    } finally {
      this.cliente.trackProgress();
    }
    return { ficheros: hechos, bytes, omitidos: plan.omitidos };
  }

  private cortar(signal?: AbortSignal): void {
    if (signal?.aborted) throw new Error(CANCELADA);
  }

  /** El cliente admite una operación a la vez: cola, (re)conexión, cancelación y errores legibles. */
  private operar<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const generacion = this.generacion;
    const p = this.cola.then(async () => {
      if (generacion !== this.generacion) throw new Error("La sesión FTP se ha cerrado.");
      this.cortar(signal);
      const abortar = () => this.cliente.close();
      signal?.addEventListener("abort", abortar, { once: true });
      try {
        if (this.cliente.closed) await this.conectar();
        this.cortar(signal);
        return await fn();
      } catch (err) {
        if (signal?.aborted) throw new Error(CANCELADA);
        throw this.traducir(err);
      } finally {
        signal?.removeEventListener("abort", abortar);
      }
    });
    this.cola = p.catch(() => undefined);
    return p;
  }

  private async conectar(): Promise<void> {
    const { host, puerto, usuario, cifrado, certInvalido } = this.conexion;
    if (this.cliente instanceof ClienteSftp) return this.cliente.connect(this.conexion, this.clave);
    const ftp = this.cliente as Client;
    try {
      await ftp.access({
        host,
        port: puerto,
        user: usuario,
        password: this.clave,
        secure: cifrado === "no" ? false : cifrado === "implicito" ? "implicit" : true,
        secureOptions:
          cifrado === "no"
            ? undefined
            : { host, rejectUnauthorized: !certInvalido, ...(isIP(host) ? {} : { servername: host }) },
      });
    } catch (err) {
      // Una conexión a medias (p. ej. login fallido) no se puede reutilizar.
      ftp.close();
      throw err;
    }
  }

  private async leerCarpeta(ruta: string): Promise<EntradaFtp[]> {
    const lista: Listado[] = await this.cliente.list(ruta);
    // Hay servidores que devuelven una lista vacía para una carpeta que no existe.
    if (!lista.length && !(await this.existeCarpeta(ruta))) throw new Error(`No existe la carpeta ${ruta}`);
    return lista
      .filter((f) => nombreRemotoValido(f.name))
      .map((f) => ({
        nombre: f.name,
        tipo: f.isSymbolicLink ? "enlace" : f.isDirectory ? "carpeta" : "fichero",
        tam: f.isDirectory ? 0 : f.size,
        fecha: f.modifiedAt?.getTime() || 0,
      }));
  }

  /** La entrada tal como la ve su carpeta padre (así un enlace se ve como enlace). */
  private async entrada(ruta: string): Promise<EntradaFtp | undefined> {
    const nombre = posix.basename(ruta);
    return (await this.leerCarpeta(posix.dirname(ruta))).find((e) => e.nombre === nombre);
  }

  private async existeCarpeta(ruta: string): Promise<boolean> {
    try {
      await this.cliente.cd(ruta);
      return true;
    } catch (err) {
      if (err instanceof FTPError || err instanceof ErrorSftp) return false;
      throw err;
    }
  }

  private async asegurarCarpeta(ruta: string): Promise<void> {
    if (await this.existeCarpeta(ruta)) return;
    await this.asegurarCarpeta(posix.dirname(ruta));
    await this.mkdir(ruta);
  }

  private async mkdir(ruta: string): Promise<void> {
    if (this.cliente instanceof ClienteSftp) await this.cliente.mkdir(ruta);
    else await (this.cliente as Client).send(`MKD ${ruta}`);
  }

  private traducir(err: unknown): Error {
    if (err instanceof ConflictoFtp || err instanceof HuellaFtp) return err;
    const e = err as NodeJS.ErrnoException & { code?: string | number; path?: string };
    const { host, puerto } = this.conexion;
    let texto = e?.message ?? String(err);
    if (this.clave) texto = texto.split(this.clave).join("***");
    const code = String(e?.code ?? "");
    const donde = `${host}:${puerto}`;
    if (code === "530") return new Error("El servidor rechaza el acceso (530): revisa usuario, contraseña y cifrado.");
    if (code === "ENOTFOUND" || code === "EAI_AGAIN") return new Error(`No se encuentra el host ${host}.`);
    if (code === "ECONNREFUSED") return new Error(`Conexión rechazada en ${donde}: ¿está el servidor en marcha y es ese el puerto?`);
    if (code === "ECONNRESET" || code === "EPIPE") return new Error(`Se ha cortado la conexión con ${donde}.`);
    if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code))
      return new Error(
        `El certificado de ${host} no es válido (${texto}). Si confías en el servidor, marca la casilla «aceptar certificado» de la conexión.`,
      );
    if (code === "ETIMEDOUT" || /^Timeout/.test(texto)) return new Error(`El servidor ${donde} no responde (tiempo agotado).`);
    if (err instanceof FTPError) return new Error(`El servidor rechaza la operación: ${texto}`);
    return new Error(texto);
  }
}
