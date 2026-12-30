/**
 * Generación de imágenes con Antigravity CLI (`agy`), sin `vscode`. Genera con su herramienta
 * `generate_image` y deja la imagen en `~/.gemini/antigravity-cli/brain/<conversación>/`; aquí
 * se lanza oculto, se espera, se localiza y se devuelven sus bytes (el original no se toca).
 *
 * Seguridad: el prompt puede venir de otro agente y agy puede estar configurado para aprobarlo
 * todo, así que cada ejecución lleva sus propios ajustes (`--settings`) que deniegan comandos,
 * escritura, MCP y lectura de URL (su búsqueda web no tiene regla que la deniegue). Va sin shell,
 * con el prompt por stdin y en una carpeta temporal propia.
 * No se reintenta nunca: cada intento gasta cuota.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { resolveCommand } from "../agents/executable";
import { codexAvailable, generateCodex, killTree } from "./codex";
import type { CodexImageInput } from "./codex";

const TIMEOUT_MS = 5 * 60_000;
const MODEL = "gemini-4-hydrogen-low";
const MAX_REFS = 3;
const RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9"];
/** Ajustes solo de esta ejecución: mandan sobre el `settings.json` de la persona, que no se toca. */
const SETTINGS = JSON.stringify({
  toolPermission: "strict",
  agentMode: "",
  permissions: {
    deny: ["command(*)", "write_file(*)", "mcp(*)", "read_url(*)", "execute_url(*)"],
  },
});

/** ¿Está el ejecutable? Solo mira el disco: se llama cada 5 s mientras se comparte. */
export async function agyAvailable(): Promise<boolean> {
  if (process.platform === "win32") {
    const target = resolveCommand("agy");
    return target.prefix.length > 0 || path.isAbsolute(target.file);
  }
  return (process.env.PATH ?? "").split(path.delimiter).some((dir) => dir && existsSync(path.join(dir, "agy")));
}

/** Proporción admitida más cercana (en escala logarítmica: 2:1 queda tan lejos como 1:2). */
function nearestRatio(width: number, height: number): { ratio: string; exact: boolean } {
  const distance = (ratio: string): number => {
    const [w, h] = ratio.split(":").map(Number);
    return Math.abs(Math.log(width / height / (w / h)));
  };
  const ratio = RATIOS.reduce((best, r) => (distance(r) < distance(best) ? r : best));
  return { ratio, exact: distance(ratio) < 0.01 };
}

/** La imagen más reciente (posterior a `since`) del primer nivel de la carpeta de la conversación. */
async function findImage(conversation: string, since: number): Promise<string | undefined> {
  const dir = path.join(os.homedir(), ".gemini", "antigravity-cli", "brain", conversation);
  let best: { file: string; time: number } | undefined;
  for (const name of await readdir(dir).catch(() => [])) {
    if (!/\.(png|jpe?g)$/i.test(name)) continue;
    const file = path.join(dir, name);
    const info = await stat(file).catch(() => undefined);
    if (info?.isFile() && info.mtimeMs >= since && (!best || info.mtimeMs > best.time)) {
      best = { file, time: info.mtimeMs };
    }
  }
  return best?.file;
}

export async function generateAgy(input: CodexImageInput): Promise<{ bytes: Buffer; note?: string }> {
  const all = input.references ?? [];
  const refs = all.slice(0, MAX_REFS);
  for (const file of refs) {
    if (!path.isAbsolute(file) || /[\r\n]/.test(file) || !(await stat(file).catch(() => undefined))?.isFile()) {
      throw new Error(`Imagen de referencia no válida: ${file}`);
    }
  }
  const { ratio, exact } = nearestRatio(input.width, input.height);
  const cwd = await mkdtemp(path.join(os.tmpdir(), "alfred-agy-"));
  const since = Date.now() - 2000;
  try {
    // Se copian a la carpeta de trabajo: en modo estricto agy no tiene que leer nada de fuera.
    const copies: string[] = [];
    for (const [i, file] of refs.entries()) {
      const copy = path.join(cwd, `referencia-${i + 1}${path.extname(file)}`);
      await copyFile(file, copy);
      copies.push(copy);
    }
    const request = [
      // La raíz no tiene `generate_image`: la tiene su subagente. Y sin el veto tira de MCP que generan imágenes.
      "Usa la herramienta de generación de imágenes (generate_image, con tu subagente image-generator) UNA sola vez, con esta descripción. No uses herramientas MCP, aunque alguna genere imágenes:",
      "<<<",
      input.prompt,
      ">>>",
      ...(copies.length ? ["Imágenes de referencia (pásalas en ImagePaths):", ...copies.map((f) => `- ${f}`)] : []),
      `Proporción: ${ratio}. No reintentes si falla. No escribas otros ficheros ni ejecutes comandos. Cuando termine, responde solo «hecho» o el error exacto.`,
    ].join("\n");

    if (input.signal?.aborted) throw new Error("Generación cancelada.");
    const target = resolveCommand("agy");
    const child = spawn(
      target.file,
      [
        ...target.prefix,
        "--model", MODEL,
        "--output-format", "json",
        "--print-timeout", `${TIMEOUT_MS / 1000}s`,
        // Sin servidor compartido: los ajustes valen para esta ejecución y cancelar la detiene.
        "--no-server",
        "--sandbox",
        "--disable-slash-commands",
        "--settings", SETTINGS,
      ],
      { windowsHide: true, cwd }
    );
    let out = "";
    let err = "";
    let state: "aborted" | "timeout" | undefined;
    input.onProgress?.("Generando con Antigravity…");
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
    const stop = (why: "aborted" | "timeout"): void => {
      state ??= why;
      killTree(child.pid, () => child.kill());
    };
    const timer = setTimeout(() => stop("timeout"), TIMEOUT_MS);
    const onAbort = (): void => stop("aborted");
    input.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdin.on("error", () => {});
    child.stdin.end(request);
    const failed = await new Promise<NodeJS.ErrnoException | undefined>((resolve) => {
      child.once("error", resolve);
      child.once("close", () => resolve(undefined));
    });
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onAbort);

    if (state === "aborted") throw new Error("Generación cancelada.");
    if (state === "timeout") throw new Error("Antigravity no terminó en 5 minutos.");
    if (failed?.code === "ENOENT") throw new Error("Antigravity CLI (agy) no está instalado o no está en el PATH.");

    let body: { conversation_id?: unknown; response?: unknown; error?: unknown } | undefined;
    try {
      body = JSON.parse(out.trim());
    } catch {
      // Sin JSON válido: abajo se decide el mensaje con lo que haya en stderr.
    }
    const id = typeof body?.conversation_id === "string" ? body.conversation_id : "";
    const file = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ? await findImage(id, since) : undefined;
    if (!file) {
      const detail = [body?.error, body?.response].filter((t) => typeof t === "string" && t).join(" ").trim();
      // La respuesta del modelo no cuenta como error de sesión: puede citar el propio prompt.
      const system = `${typeof body?.error === "string" ? body.error : ""}\n${err}\n${body ? "" : out}`;
      if (/not (logged|signed) in|please (log|sign) in|authentication required|agy login/i.test(system)) {
        throw new Error("Sin sesión de Antigravity en este equipo: inicia sesión con agy login.");
      }
      if (/quota/i.test(system) || /\b429\b|RESOURCE_EXHAUSTED|quota (exceeded|exhausted)/i.test(`${system}\n${detail}`)) {
        throw new Error(`Cuota de Antigravity agotada o límite alcanzado: ${(detail || err).trim().slice(0, 300)}`);
      }
      if (/timed? ?out|deadline exceeded/i.test(detail)) throw new Error("Antigravity agotó el tiempo de espera.");
      const last = (detail || err || failed?.message || "").trim();
      throw new Error(`Antigravity no generó ninguna imagen${last ? `: ${last.slice(-300)}` : "."}`);
    }
    const note = [
      exact ? "" : `Antigravity usó la proporción ${ratio}, no la del tamaño pedido.`,
      all.length > MAX_REFS ? `Antigravity solo admite ${MAX_REFS} referencias; se ignoraron las demás.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    return { bytes: await readFile(file), note: note || undefined };
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

/** Los proveedores que son un CLI: sin servidor, clave ni modelo, solo prompt, tamaño y referencias. */
export const CLI_IMAGE = {
  codex: {
    name: "Codex",
    detail: "Codex CLI",
    missing: "Codex no encontrado: instala codex-cli e inicia sesión.",
    available: codexAvailable,
    generate: generateCodex,
  },
  agy: {
    name: "Antigravity",
    detail: "Antigravity CLI",
    missing: "Antigravity no encontrado: instala agy e inicia sesión.",
    available: agyAvailable,
    generate: generateAgy,
  },
};

export type CliProvider = keyof typeof CLI_IMAGE;

export function isCliProvider(provider: unknown): provider is CliProvider {
  return provider === "codex" || provider === "agy";
}
