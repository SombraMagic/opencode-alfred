/**
 * Imágenes de referencia del generador, compartidas entre el panel y el MCP por
 * `%APPDATA%\voz\imagen-referencias.json` (`{ files, updatedAt }`). Sin `vscode`.
 * Solo valen ficheros que estén dentro de la carpeta de imágenes del panel.
 */
import { readFileSync } from "node:fs";
import { open, readFile, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import { stateDir } from "../voice/core/shared.js";
import { writeAtomic } from "../pizarra/files";
import { imageName } from "./share";

export const MAX_REFS = 4;
const MAX_REF_BYTES = 20 * 1024 * 1024;
const REFS_FILE = "imagen-referencias.json";

export function refsFile(): string {
  return join(stateDir(), REFS_FILE);
}

/** Tipo real por la cabecera: PNG, JPEG o WebP; `undefined` si no es una imagen admitida. */
function sniff(head: Buffer): "png" | "jpg" | "webp" | undefined {
  if (head.length >= 4 && head.readUInt32BE(0) === 0x89504e47) return "png";
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpg";
  if (head.length >= 12 && head.toString("latin1", 0, 4) === "RIFF" && head.toString("latin1", 8, 12) === "WEBP") {
    return "webp";
  }
  return undefined;
}

/** Ruta real si `file` está dentro de `dir` (enlaces resueltos, sin caja en Windows). */
async function realInside(dir: string, file: string): Promise<string | undefined> {
  try {
    const root = await realpath(dir);
    const target = await realpath(file);
    const win = process.platform === "win32";
    const rel = relative(win ? root.toLowerCase() : root, win ? target.toLowerCase() : target);
    return rel === "" || isAbsolute(rel) || rel.split(sep).includes("..") ? undefined : target;
  } catch {
    return undefined;
  }
}

/** Referencias guardadas que siguen existiendo dentro de `dir`, sin repetir y con tope de 4. */
export async function readRefs(dir: string): Promise<string[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(refsFile(), "utf8"));
  } catch {
    return [];
  }
  const list = (raw as { files?: unknown } | null)?.files;
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== "string" || out.length >= MAX_REFS) continue;
    const real = await realInside(dir, item);
    if (!real) continue;
    const key = process.platform === "win32" ? real.toLowerCase() : real;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(real);
  }
  return out;
}

export async function writeRefs(files: string[]): Promise<void> {
  const data = { files: files.slice(0, MAX_REFS), updatedAt: Date.now() };
  await writeAtomic(refsFile(), Buffer.from(JSON.stringify(data), "utf8"));
}

/**
 * Comprueba que `file` es una imagen PNG/JPEG/WebP de ≤20 MiB (por extensión y por cabecera)
 * y devuelve su ruta dentro de `dir`: la misma si ya estaba, o una copia `ref-…` si no.
 */
export async function importRef(dir: string, file: string): Promise<string> {
  if (!isAbsolute(file)) throw new Error(`La ruta no es absoluta: ${file}`);
  const ext = extname(file).toLowerCase();
  if (![".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
    throw new Error(`No es una imagen PNG, JPEG o WebP: ${file}`);
  }
  const info = await stat(file).catch(() => undefined);
  if (!info?.isFile()) throw new Error(`No existe el fichero: ${file}`);
  if (info.size > MAX_REF_BYTES) throw new Error(`La imagen pasa de 20 MiB: ${file}`);
  const handle = await open(file, "r");
  let kind: ReturnType<typeof sniff>;
  try {
    const head = Buffer.alloc(12);
    await handle.read(head, 0, 12, 0);
    kind = sniff(head);
  } finally {
    await handle.close();
  }
  if (!kind) throw new Error(`El contenido no es una imagen PNG, JPEG o WebP: ${file}`);
  const inside = await realInside(dir, file);
  if (inside) return inside;
  const target = join(dir, imageName(kind).replace(/^img-/, "ref-"));
  await writeAtomic(target, await readFile(file));
  return target;
}
