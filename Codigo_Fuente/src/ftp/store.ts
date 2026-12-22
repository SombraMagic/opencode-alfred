/**
 * Conexiones FTP guardadas, compartidas entre la extensión y el MCP `mcp_alfred`. Sin `vscode`:
 * viven en `ftp.json` dentro de `stateDir()` (`%APPDATA%\voz`), con la contraseña cifrada (DPAPI).
 * Solo escribe la extensión; el MCP solo lee.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join, posix } from "node:path";
import { writeAtomic } from "../pizarra/files";
import { stateDir } from "../voice/core/shared.js";
import { cifrar, descifrar } from "./dpapi";
import type { CifradoFtp, ConexionFtp } from "./types";

type Guardada = ConexionFtp & { clave: string };

const MAX_CONEXIONES = 100;
const MAX_BYTES = 2 * 1024 * 1024;
const CONTROL = /[\x00-\x1f\x7f]/;
/** `SHA256:` y los 32 bytes en base64, con o sin el relleno `=`. */
const HUELLA = /^SHA256:[A-Za-z0-9+/]{43}=?$/;

export function ftpFile(): string {
  return join(stateDir(), "ftp.json");
}

function mensaje(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function campo(v: unknown, nombre: string, max: number): string {
  if (typeof v !== "string" || !v.trim()) throw new Error(`Falta ${nombre}.`);
  if (v.length > max) throw new Error(`${nombre} supera los ${max} caracteres.`);
  if (CONTROL.test(v)) throw new Error(`${nombre} tiene caracteres de control.`);
  return v;
}

function validarRutaClave(v: unknown): string {
  const ruta = campo(v, "la clave privada", 1000);
  if (!isAbsolute(ruta)) throw new Error("La clave privada debe ser una ruta absoluta.");
  return ruta;
}

function validarHuella(v: unknown): string {
  if (typeof v !== "string" || !HUELLA.test(v)) throw new Error("La huella debe tener la forma `SHA256:<base64>`.");
  return v;
}

/** Valida y devuelve solo los campos del contrato. Lanza con un mensaje para el usuario. */
function validar(c: ConexionFtp): ConexionFtp {
  const id = campo(c.id, "el identificador", 64);
  const nombre = campo(c.nombre, "el nombre", 80).trim();
  const host = campo(c.host, "el host", 253).trim();
  if (/\s|\/|\\|@/.test(host))
    throw new Error("El host va sin esquema (`ftp://`), usuario, barras ni espacios: solo el nombre o la IP.");
  if (!Number.isInteger(c.puerto) || c.puerto < 1 || c.puerto > 65535)
    throw new Error("El puerto debe ser un número entre 1 y 65535.");
  const usuario = campo(c.usuario, "el usuario", 200);
  if (!(["no", "explicito", "implicito", "sftp"] as CifradoFtp[]).includes(c.cifrado))
    throw new Error("El cifrado debe ser `no`, `explicito`, `implicito` o `sftp`.");
  const rutaLocal = campo(c.rutaLocal, "la carpeta local", 1000);
  if (!isAbsolute(rutaLocal)) throw new Error("La carpeta local debe ser una ruta absoluta.");
  const rutaRemota = campo(c.rutaRemota, "la carpeta remota", 1000);
  if (!rutaRemota.startsWith("/")) throw new Error("La carpeta remota debe ser absoluta (empezar por `/`).");
  return {
    id,
    nombre,
    host,
    puerto: c.puerto,
    usuario,
    cifrado: c.cifrado,
    certInvalido: c.certInvalido === true,
    rutaLocal,
    rutaRemota: posix.normalize(rutaRemota),
    // Los dos solo tienen sentido con SFTP: con otro protocolo se descartan.
    ...(c.cifrado === "sftp" && c.rutaClave ? { rutaClave: validarRutaClave(c.rutaClave) } : {}),
    ...(c.cifrado === "sftp" && c.huella ? { huella: validarHuella(c.huella) } : {}),
  };
}

/**
 * Lectura estricta: ausente = lista vacía; ilegible, bloqueado o con una entrada inválida LANZA,
 * para que nunca se reescriba el fichero perdiendo conexiones.
 */
function leer(): Guardada[] {
  const file = ftpFile();
  try {
    if (statSync(file).size > MAX_BYTES) throw new Error("es demasiado grande");
    const raw = JSON.parse(readFileSync(file, "utf8")) as { conexiones?: unknown } | null;
    if (!raw || !Array.isArray(raw.conexiones)) throw new Error("la raíz no tiene una lista `conexiones`");
    if (raw.conexiones.length > MAX_CONEXIONES) throw new Error(`hay más de ${MAX_CONEXIONES} conexiones`);
    return (raw.conexiones as Guardada[]).map((c) => {
      if (!c || typeof c.clave !== "string") throw new Error("hay una conexión sin campo `clave`");
      return { ...validar(c), clave: c.clave };
    });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error(`No se pudieron leer las conexiones FTP (${file}): ${mensaje(err)}`);
  }
}

/** Conexiones guardadas, sin contraseña. */
export function leerConexiones(): { conexiones: ConexionFtp[]; error?: string } {
  try {
    return { conexiones: leer().map(({ clave: _clave, ...c }) => c) };
  } catch (err) {
    return { conexiones: [], error: mensaje(err) };
  }
}

// ponytail: cola solo de este proceso y relectura en cada mutación; dos ventanas que guarden en el
// mismo instante pueden pisarse. Si pasa, el cerrojo de `todo/store.ts`.
let cola: Promise<unknown> = Promise.resolve();

function mutar(fn: (lista: Guardada[]) => Guardada[]): Promise<void> {
  const p = cola.then(async () => {
    const conexiones = fn(leer());
    await writeAtomic(ftpFile(), Buffer.from(JSON.stringify({ version: 1, conexiones }, null, 2), "utf8"));
  });
  cola = p.catch(() => undefined);
  return p;
}

/** Crea o actualiza (por `id`; vacío = nueva). `clave` undefined conserva la que haya. */
export function guardarConexion(c: ConexionFtp, clave?: string): Promise<void> {
  return mutar((lista) => {
    const nueva = validar({ ...c, id: c.id || randomUUID() });
    if (clave !== undefined && (clave.length > 1000 || /[\r\n\0]/.test(clave)))
      throw new Error("La contraseña no puede tener saltos de línea ni pasar de 1000 caracteres.");
    const nombre = nueva.nombre.toLowerCase();
    if (lista.some((x) => x.id !== nueva.id && x.nombre.toLowerCase() === nombre))
      throw new Error(`Ya existe una conexión "${nueva.nombre}".`);
    const i = lista.findIndex((x) => x.id === nueva.id);
    if (i < 0 && lista.length >= MAX_CONEXIONES)
      throw new Error(`No se pueden guardar más de ${MAX_CONEXIONES} conexiones.`);
    // La huella es de un servidor concreto: se conserva si es el mismo y se descarta si cambia,
    // salvo que llegue otra distinta (recién aceptada).
    const antes = lista[i];
    if (antes && nueva.cifrado === "sftp") {
      const mismo =
        antes.host.toLowerCase() === nueva.host.toLowerCase() &&
        antes.puerto === nueva.puerto &&
        antes.cifrado === nueva.cifrado;
      if (mismo) nueva.huella ??= antes.huella;
      else if (nueva.huella === antes.huella) delete nueva.huella;
    }
    // Lo guardado es la contraseña o la frase de paso según haya `rutaClave`: al pasar de una cosa a
    // otra no se reutiliza (una frase de paso acabaría enviada al servidor como contraseña).
    const sirve = !!antes?.rutaClave === !!nueva.rutaClave;
    const cifrada = clave === undefined ? (sirve ? (antes?.clave ?? "") : "") : clave ? cifrar(clave) : "";
    const guardada = { ...nueva, clave: cifrada };
    if (i < 0) lista.push(guardada);
    else lista[i] = guardada;
    return lista;
  });
}

/** Solo tras aceptarla el usuario en el panel. */
export function guardarHuella(id: string, huella: string): Promise<void> {
  return mutar((lista) => {
    const c = lista.find((x) => x.id === id);
    if (!c) throw new Error("No existe esa conexión FTP.");
    if (c.cifrado !== "sftp") throw new Error("Solo las conexiones SFTP tienen huella.");
    c.huella = validarHuella(huella);
    return lista;
  });
}

export function borrarConexion(id: string): Promise<void> {
  return mutar((lista) => lista.filter((x) => x.id !== id));
}

/** Contraseña descifrada; solo host y MCP, jamás al webview. */
export function claveDe(id: string): string {
  const c = leer().find((x) => x.id === id);
  if (!c) throw new Error("No existe esa conexión FTP.");
  return c.clave ? descifrar(c.clave) : "";
}
