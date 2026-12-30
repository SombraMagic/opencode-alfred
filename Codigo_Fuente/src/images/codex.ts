/**
 * Generación de imágenes con Codex CLI (`codex exec`), sin `vscode`. Codex genera con su
 * herramienta interna y deja el PNG en `<CODEX_HOME>/generated_images/<hilo>/`; aquí se
 * lanza oculto, se espera, se localiza ese PNG y se devuelven sus bytes (el original no se toca).
 *
 * Seguridad: el comando va por el shell y es constante (el prompt va por stdin) y el
 * `cwd` es una carpeta temporal vacía propia, para que cmd.exe no ejecute un `codex.cmd` ajeno.
 */
import { execFile, spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { desktopCodex } from "../agents/executable";

const TIMEOUT_MS = 5 * 60_000;
const HEAD_ARGS = ["exec", "--json", "--ephemeral", "--skip-git-repo-check"];
const TAIL_ARGS = ["-s", "read-only", "-"];

export interface CodexImageInput {
  prompt: string;
  width: number;
  height: number;
  /** Imágenes de referencia (rutas absolutas): van con `-i` y se nombran en el prompt. */
  references?: string[];
  signal?: AbortSignal;
  onProgress?: (text: string) => void;
}

function codexHome(): string {
  const home = process.env.CODEX_HOME?.trim();
  return home && path.isAbsolute(home) ? home : path.join(os.homedir(), ".codex");
}

/** ¿Responde `codex --version`? Constante y con el cwd en la carpeta personal. */
export function codexAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    const exe = desktopCodex();
    const done = (err: Error | null): void => resolve(!err);
    if (exe) {
      execFile(exe, ["--version"], { windowsHide: true, cwd: os.homedir(), timeout: 15_000 }, done);
    } else {
      execFile("codex --version", { windowsHide: true, cwd: os.homedir(), timeout: 15_000, shell: true }, done);
    }
  });
}

export function killTree(pid: number | undefined, fallback: () => void): void {
  if (process.platform === "win32" && pid) {
    execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => {});
  } else {
    fallback();
  }
}

/** PNG más reciente (mtime posterior a `since`) de la carpeta del hilo. */
async function findPng(thread: string, since: number): Promise<string | undefined> {
  const dir = path.join(codexHome(), "generated_images", thread);
  let best: { file: string; time: number } | undefined;
  for (const name of await readdir(dir).catch(() => [])) {
    if (!/\.png$/i.test(name)) continue;
    const file = path.join(dir, name);
    const time = (await stat(file).catch(() => undefined))?.mtimeMs ?? 0;
    if (time >= since && (!best || time > best.time)) best = { file, time };
  }
  return best?.file;
}

export async function generateCodex(input: CodexImageInput): Promise<{ bytes: Buffer; note?: string }> {
  const refs = input.references ?? [];
  for (const file of refs) {
    // Van como argumentos (y, con shell, entre comillas): nada que el shell pueda interpretar.
    if (!path.isAbsolute(file) || /["%^&|<>$`\r\n]/.test(file) || !(await stat(file).catch(() => undefined))?.isFile()) {
      throw new Error(`Imagen de referencia no válida: ${file}`);
    }
  }
  const request = [
    "Usa la herramienta de generación de imágenes UNA sola vez, con esta descripción:",
    "<<<",
    input.prompt,
    ">>>",
    ...(refs.length ? ["Imágenes de referencia (adjuntas):", ...refs.map((f) => `- ${f}`)] : []),
    `Tamaño aproximado: ${input.width}x${input.height}. No escribas ficheros ni ejecutes comandos. Cuando termine, responde solo «hecho».`,
  ].join("\n");
  const cwd = await mkdtemp(path.join(os.tmpdir(), "alfred-codex-"));
  const since = Date.now() - 2000;
  try {
    const exe = desktopCodex();
    const options = { windowsHide: true, cwd };
    // `-i` admite varios valores: el `-s` que sigue lo corta, así `-` (stdin) no se lo traga.
    const args = [...HEAD_ARGS, ...refs.flatMap((f) => ["-i", f]), ...TAIL_ARGS];
    const child = exe
      ? spawn(exe, args, options)
      : spawn(["codex", ...args.map((a) => (refs.includes(a) ? `"${a}"` : a))].join(" "), { ...options, shell: true });
    let out = "";
    let err = "";
    let state: "aborted" | "timeout" | undefined;
    input.onProgress?.("Generando con Codex…");
    child.stdout.on("data", (d: Buffer) => (out += d));
    child.stderr.on("data", (d: Buffer) => (err += d));
    const stop = (why: "aborted" | "timeout"): void => {
      state ??= why;
      killTree(child.pid, () => child.kill());
    };
    const timer = setTimeout(() => stop("timeout"), TIMEOUT_MS);
    const onAbort = (): void => stop("aborted");
    if (input.signal?.aborted) onAbort();
    input.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdin.on("error", () => {});
    child.stdin.end(request);
    const code = await new Promise<number | null>((resolve) => {
      child.once("error", (e) => {
        err += String(e);
        resolve(-1);
      });
      child.once("close", resolve);
    });
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onAbort);

    if (state === "aborted") throw new Error("Generación cancelada.");
    if (state === "timeout") throw new Error("Codex no terminó en 5 minutos.");
    if (code !== 0 && !out.includes('"thread_id"') && /not recognized|no se reconoce|not found|ENOENT/i.test(err)) {
      throw new Error("Codex no está instalado o no está en el PATH.");
    }
    const thread = /"thread_id"\s*:\s*"([^"]+)"/.exec(out)?.[1];
    const file = thread && /^[\w-]+$/.test(thread) ? await findPng(thread, since) : undefined;
    if (!file) {
      if (/log ?in|sign ?in|auth|401|iniciar sesi/i.test(out + err)) {
        throw new Error("Codex no tiene sesión iniciada: ejecuta `codex login`.");
      }
      let last = "";
      for (const line of out.split(/\r?\n/)) {
        try {
          const ev = JSON.parse(line);
          const text = ev?.item?.text ?? ev?.msg?.message ?? ev?.message;
          if (typeof text === "string" && text) last = text;
        } catch {
          // Línea que no es JSON.
        }
      }
      throw new Error(`Codex no generó ninguna imagen${last ? `: ${last.slice(0, 300)}` : "."}`);
    }
    return { bytes: await readFile(file) };
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}
