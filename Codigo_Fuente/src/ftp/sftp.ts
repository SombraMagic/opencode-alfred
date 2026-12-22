/**
 * Cliente SFTP sobre `ssh2` con la misma forma que usa `SesionFtp` del cliente FTP (`Protocolo`):
 * así cola, planes, conflictos, topes y cancelación de `client.ts` sirven para los dos.
 */
import { createHash } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { Client, utils, type ConnectConfig, type SFTPWrapper } from "ssh2";
import { HuellaFtp, type ConexionFtp } from "./types";

const TIMEOUT_MS = 30_000;
/**
 * Por debajo del máximo por petición de `ssh2` (31952 B si el servidor no es OpenSSH): así no parte un
 * bloque en dos y cada respuesta llega aquí y rearma el plazo.
 */
const TROZO = 31 * 1024;
/** Peticiones en vuelo por fichero: de una en una, la latencia manda sobre el ancho de banda. */
const VENTANA = 16;
const MAX_LISTADO = 200_000;
const EOF = 1;

/** El servidor ha rechazado una petición (no existe, sin permiso...): la conexión sigue viva. */
export class ErrorSftp extends Error {}

export interface Listado {
  name: string;
  size: number;
  isDirectory: boolean;
  isSymbolicLink: boolean;
  modifiedAt?: Date;
}

/** Lo que `SesionFtp` pide a un cliente, sea `basic-ftp` o este. */
export interface Protocolo {
  readonly closed: boolean;
  close(): void;
  cd(ruta: string): Promise<unknown>;
  list(ruta: string): Promise<Listado[]>;
  rename(de: string, a: string): Promise<unknown>;
  remove(ruta: string): Promise<unknown>;
  removeEmptyDir(ruta: string): Promise<unknown>;
  uploadFrom(local: string, remota: string): Promise<unknown>;
  downloadTo(local: string, remota: string): Promise<unknown>;
  trackProgress(aviso?: (p: { bytes: number }) => void): void;
}

type Fin = (err?: unknown, valor?: never) => void;

function conCodigo(mensaje: string, code: string): Error {
  return Object.assign(new Error(mensaje), { code });
}

/** Reparte `[0, tam)` en trozos con `VENTANA` en vuelo; no vuelve hasta que no queda ninguno. */
async function enVentana(tam: number, uno: (desde: number, largo: number) => Promise<void>): Promise<void> {
  let pos = 0;
  let fallo: unknown;
  await Promise.all(
    Array.from({ length: VENTANA }, async () => {
      while (!fallo && pos < tam) {
        const desde = pos;
        const largo = Math.min(TROZO, tam - desde);
        pos += largo;
        try {
          await uno(desde, largo);
        } catch (err) {
          fallo ??= err;
        }
      }
    }),
  );
  if (fallo) throw fallo;
}

async function leerClave(ruta: string, frase: string): Promise<Buffer> {
  let datos: Buffer;
  try {
    datos = await readFile(ruta);
  } catch (err) {
    throw new Error(`No se pudo leer la clave privada ${ruta} (${(err as NodeJS.ErrnoException).code ?? "error"}).`);
  }
  const clave = utils.parseKey(datos, frase || undefined);
  if (clave instanceof Error) {
    if (/-----BEGIN (ENCRYPTED )?PRIVATE KEY-----/.test(datos.toString("latin1")))
      throw new Error(
        "La clave está en formato PKCS8, que no se admite: haz una COPIA del fichero, conviértela a formato " +
          "OpenSSH con `ssh-keygen -p -f <copia>` y elige la copia en la conexión.",
      );
    if (/no passphrase/i.test(clave.message))
      throw new Error("La clave privada está cifrada: escribe su frase de paso en la contraseña de la conexión.");
    if (/passphrase|integrity|decrypt|authenticate data/i.test(clave.message))
      throw new Error("La frase de paso de la clave privada no es correcta.");
    if (datos.toString("latin1", 0, 30).startsWith("PuTTY-User-Key-File"))
      throw new Error("Este formato .ppk no está soportado: conviértelo a OpenSSH (PuTTYgen, «Export OpenSSH key»).");
    throw new Error(`Formato de clave privada no soportado o fichero dañado: ${ruta}`);
  }
  const primera = Array.isArray(clave) ? clave[0] : clave;
  if (primera.getPrivatePEM() === null) throw new Error(`${ruta} no es una clave privada (¿es la pública, .pub?).`);
  return datos;
}

export class ClienteSftp implements Protocolo {
  private ssh: Client | undefined;
  private sftp: SFTPWrapper | undefined;
  /** Rechazos de todo lo que espera al servidor: un corte no deja promesas colgadas. */
  private readonly pendientes = new Set<Fin>();
  private aviso: ((p: { bytes: number }) => void) | undefined;
  private avisado = 0;
  /** Inactividad tolerada del servidor. Campo para poder acortarlo en las pruebas. */
  plazo = TIMEOUT_MS;
  /** Peticiones sin contestar y el único reloj que comparten. */
  private enVuelo = 0;
  private reloj: NodeJS.Timeout | undefined;
  /** Sube con `close()`: una conexión que aún se prepara no sigue. */
  private turno = 0;

  get closed(): boolean {
    return !this.sftp;
  }

  close(): void {
    this.turno++;
    this.cortar(conCodigo("Conexión cerrada.", "ECONNRESET"));
  }

  private cortar(err: Error): void {
    const ssh = this.ssh;
    this.ssh = undefined;
    this.sftp = undefined;
    for (const fin of [...this.pendientes]) fin(err);
    ssh?.destroy();
  }

  async connect(conexion: ConexionFtp, clave: string): Promise<void> {
    this.close();
    const turno = this.turno;
    const { host, puerto, usuario, rutaClave, huella } = conexion;
    const privada = rutaClave ? await leerClave(rutaClave, clave) : undefined;
    if (turno !== this.turno) throw conCodigo("Conexión cerrada.", "ECONNRESET");
    const ssh = new Client();
    this.ssh = ssh;
    let rechazo: HuellaFtp | undefined;
    const config: ConnectConfig = {
      host,
      port: puerto,
      username: usuario,
      readyTimeout: TIMEOUT_MS,
      keepaliveInterval: 10_000,
      keepaliveCountMax: 3,
      ...(privada ? { privateKey: privada, passphrase: clave || undefined } : { password: clave, tryKeyboard: true }),
      // Se comprueba durante el intercambio de claves: si no casa, no sale ninguna credencial.
      hostVerifier: (key: Buffer): boolean => {
        const recibida = `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;
        if (huella?.replace(/=+$/, "") === recibida) return true;
        rechazo = new HuellaFtp(recibida, huella);
        return false;
      },
    };
    await new Promise<void>((resolve, reject) => {
      /** `ssh2` no pone tope a la apertura del subsistema. */
      let tope: NodeJS.Timeout | undefined;
      const fin: Fin = (err) => {
        clearTimeout(tope);
        this.pendientes.delete(fin);
        if (err) {
          reject(err);
          if (this.ssh === ssh) this.close();
        } else resolve();
      };
      this.pendientes.add(fin);
      // Los oyentes se quedan puestos: un `error` sin oyente tumbaría el proceso.
      ssh.on("error", (err: Error & { level?: string; code?: string }) => {
        if (rechazo) fin(rechazo);
        else if (err.level === "client-authentication")
          fin(
            new Error(
              privada
                ? "El servidor rechaza la clave privada: revisa el usuario y que la clave pública esté autorizada en él."
                : "El servidor rechaza el acceso: revisa usuario y contraseña (puede que solo admita clave privada).",
            ),
          );
        else if (err.level === "client-timeout") fin(conCodigo("Timeout", "ETIMEDOUT"));
        else fin(err);
        if (this.ssh === ssh) this.cortar(err);
      });
      ssh.on("close", () => {
        if (this.ssh === ssh) this.cortar(rechazo ?? conCodigo("Se ha cerrado la conexión.", "ECONNRESET"));
      });
      let preguntado = false;
      ssh.on("keyboard-interactive", (_nombre, _texto, _idioma, preguntas, responder) => {
        // Solo a la primera tanda y solo a preguntas sin eco: la contraseña no va a otro sitio.
        const respuestas = preguntas.map((p) => (!preguntado && !p.echo ? clave : ""));
        preguntado ||= preguntas.length > 0;
        responder(respuestas);
      });
      ssh.on("ready", () => {
        tope = setTimeout(
          () => fin(new Error("El servidor ha aceptado el acceso pero no abre SFTP (tiempo agotado).")),
          this.plazo,
        );
        ssh.sftp((err, sftp) => {
          if (err) return fin(new Error(`El servidor no ofrece SFTP: ${err.message}`));
          if (this.ssh !== ssh) return;
          this.sftp = sftp;
          sftp.on("error", () => undefined);
          sftp.on("close", () => {
            if (this.sftp === sftp) this.cortar(conCodigo("Se ha cerrado el canal SFTP.", "ECONNRESET"));
          });
          fin();
        });
      });
      try {
        ssh.connect(config);
      } catch (err) {
        fin(err);
      }
    });
  }

  /** Cualquier respuesta rearma el plazo: es de inactividad, no de lo que tarde cada petición en cola. */
  private rearmar(): void {
    clearTimeout(this.reloj);
    this.reloj = this.enVuelo
      ? setTimeout(() => this.cortar(conCodigo("Timeout", "ETIMEDOUT")), this.plazo)
      : undefined;
  }

  /** Una petición al servidor, con tope de inactividad y error en español. */
  private pedir<T>(que: string, fn: (sftp: SFTPWrapper, cb: (err?: unknown, valor?: T) => void) => void): Promise<T> {
    const sftp = this.sftp;
    if (!sftp) return Promise.reject(conCodigo("Se ha cortado la conexión.", "ECONNRESET"));
    return new Promise<T>((resolve, reject) => {
      const fin = (err?: unknown, valor?: T) => {
        if (!this.pendientes.delete(fin as Fin)) return;
        this.enVuelo--;
        this.rearmar();
        if (!err) return resolve(valor as T);
        const e = err as Error & { code?: number | string };
        if (e.code === 2) reject(new ErrorSftp(`No existe ${que}`));
        else if (e.code === 3) reject(new ErrorSftp(`Permiso denegado en el servidor: ${que}`));
        else if (typeof e.code === "number") {
          // El código EOF viaja tal cual: es el fin normal de una lectura.
          const rechazo = new ErrorSftp(`El servidor no ha podido completar la operación en ${que}: ${e.message}`);
          reject(Object.assign(rechazo, { code: e.code }));
        } else if (e.message === "No response from server") reject(conCodigo("Se ha cortado la conexión.", "ECONNRESET"));
        else reject(e);
      };
      this.pendientes.add(fin as Fin);
      this.enVuelo++;
      if (!this.reloj) this.rearmar();
      try {
        fn(sftp, fin);
      } catch (err) {
        fin(err);
      }
    });
  }

  /** `undefined` al llegar al final. */
  private async hastaElFinal<T>(peticion: Promise<T>): Promise<T | undefined> {
    try {
      return await peticion;
    } catch (err) {
      if ((err as { code?: unknown }).code === EOF) return undefined;
      throw err;
    }
  }

  private cerrarRemoto(handle: Buffer, ruta: string): Promise<void> {
    return this.pedir(ruta, (s, cb) => s.close(handle, cb));
  }

  async cd(ruta: string): Promise<void> {
    const attrs = await this.pedir<{ mode: number }>(ruta, (s, cb) => s.stat(ruta, cb));
    if ((attrs.mode & 0o170000) !== 0o040000) throw new ErrorSftp(`No es una carpeta: ${ruta}`);
  }

  async list(ruta: string): Promise<Listado[]> {
    const carpeta = `la carpeta ${ruta}`;
    const handle = await this.pedir<Buffer>(carpeta, (s, cb) => s.opendir(ruta, cb));
    const lista: Listado[] = [];
    try {
      for (;;) {
        const tanda = await this.hastaElFinal(
          this.pedir<{ filename: string; attrs: { mode: number; size: number; mtime: number } }[]>(carpeta, (s, cb) =>
            s.readdir(handle, cb as never),
          ),
        );
        if (!tanda) return lista;
        // Los atributos de `readdir` son los de la propia entrada (lstat): un enlace se ve como enlace.
        for (const { filename, attrs } of tanda) {
          const tipo = attrs.mode & 0o170000;
          lista.push({
            name: filename,
            size: attrs.size ?? 0,
            isDirectory: tipo === 0o040000,
            isSymbolicLink: tipo === 0o120000,
            modifiedAt: attrs.mtime ? new Date(attrs.mtime * 1000) : undefined,
          });
        }
        if (lista.length > MAX_LISTADO) throw new Error(`La carpeta ${ruta} tiene demasiadas entradas.`);
      }
    } finally {
      await this.cerrarRemoto(handle, ruta).catch(() => undefined);
    }
  }

  /** SFTP v3 no sobrescribe al renombrar en OpenSSH; además `SesionFtp` lo comprueba antes. */
  rename(de: string, a: string): Promise<void> {
    return this.pedir(`${de} -> ${a}`, (s, cb) => s.rename(de, a, cb));
  }

  remove(ruta: string): Promise<void> {
    return this.pedir(ruta, (s, cb) => s.unlink(ruta, cb));
  }

  removeEmptyDir(ruta: string): Promise<void> {
    return this.pedir(ruta, (s, cb) => s.rmdir(ruta, cb));
  }

  mkdir(ruta: string): Promise<void> {
    return this.pedir(ruta, (s, cb) => s.mkdir(ruta, cb));
  }

  trackProgress(aviso?: (p: { bytes: number }) => void): void {
    this.aviso = aviso;
    this.avisado = 0;
  }

  private progreso(bytes: number): void {
    if (Date.now() - this.avisado < 200) return;
    this.avisado = Date.now();
    this.aviso?.({ bytes });
  }

  async uploadFrom(local: string, remota: string): Promise<void> {
    const fichero = await open(local, "r");
    try {
      const { size } = await fichero.stat();
      const handle = await this.pedir<Buffer>(remota, (s, cb) => s.open(remota, "w", cb));
      let llevados = 0;
      try {
        await enVentana(size, async (desde, largo) => {
          const trozo = Buffer.allocUnsafe(largo);
          const { bytesRead } = await fichero.read(trozo, 0, largo, desde);
          if (bytesRead !== largo) throw new Error(`El fichero ${local} ha cambiado mientras se subía.`);
          await this.pedir(remota, (s, cb) => s.write(handle, trozo, 0, largo, desde, cb));
          this.progreso((llevados += largo));
        });
        if ((await fichero.stat()).size !== size) throw new Error(`El fichero ${local} ha cambiado mientras se subía.`);
      } catch (err) {
        await this.cerrarRemoto(handle, remota).catch(() => undefined);
        throw err;
      }
      // El cierre puede ser lo que falle (disco lleno, cuota): su error cuenta.
      await this.cerrarRemoto(handle, remota);
    } finally {
      await fichero.close();
    }
  }

  async downloadTo(local: string, remota: string): Promise<void> {
    const handle = await this.pedir<Buffer>(remota, (s, cb) => s.open(remota, "r", cb));
    try {
      const { size } = await this.pedir<{ size: number }>(remota, (s, cb) => s.fstat(handle, cb));
      const fichero = await open(local, "w");
      try {
        let llevados = 0;
        const leer = async (trozo: Buffer, en: number, largo: number, desde: number): Promise<number> =>
          (await this.hastaElFinal(
            this.pedir<number>(remota, (s, cb) => s.read(handle, trozo, en, largo, desde, cb)),
          )) ?? 0;
        const bloque = async (desde: number, largo: number) => {
          const trozo = Buffer.allocUnsafe(largo);
          // El servidor puede devolver menos de lo pedido.
          for (let hecho = 0; hecho < largo; ) {
            const n = await leer(trozo, hecho, largo - hecho, desde + hecho);
            if (!n) throw new Error(`El fichero ${remota} ha cambiado mientras se descargaba.`);
            hecho += n;
          }
          await fichero.write(trozo, 0, largo, desde);
          this.progreso((llevados += largo));
        };
        await enVentana(size || 0, bloque);
        // Lo que haya crecido desde el `fstat` (o si el servidor no da el tamaño).
        const resto = Buffer.allocUnsafe(TROZO);
        for (let pos = size || 0; ; ) {
          const n = await leer(resto, 0, TROZO, pos);
          if (!n) break;
          await fichero.write(resto, 0, n, pos);
          pos += n;
        }
      } finally {
        await fichero.close();
      }
    } finally {
      await this.cerrarRemoto(handle, remota).catch(() => undefined);
    }
  }
}
