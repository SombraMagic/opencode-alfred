/**
 * Cliente de la API oficial de Codex, `codex app-server` (JSON-RPC), sin `vscode`.
 *
 * Dos destinos: un app-server propio y efímero (lecturas y configuración) y, con
 * `codex app-server proxy`, el demonio vivo que comparten la TUI y la app de escritorio
 * (hilos abiertos, cola de prompts y compactado). El proxy no arranca ningún demonio.
 *
 * Seguridad: los comandos van por el shell y son constantes (nunca se interpola nada) y
 * el `cwd` es la carpeta personal, porque cmd.exe busca antes en el `cwd` y un
 * repositorio ajeno podría traer un `codex.cmd`.
 */
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as os from "node:os";
import * as path from "node:path";
import { createInterface } from "node:readline";
import { Duplex } from "node:stream";
import WebSocket from "ws";
import { isSamePath } from "../agents/paths";
import { desktopCodex } from "../agents/executable";
import type { ExplorerCatalogItem } from "../panels/explorerPanel";
import type { SessionGroup, SessionItem } from "../panels/sessionsPanel";

const OWN_SERVER = "codex app-server";
const DAEMON_PROXY = "codex app-server proxy";
const REQUEST_TIMEOUT_MS = 15_000;
/** Margen para que el proceso salga solo al cerrar stdin antes de matarlo. */
const EXIT_GRACE_MS = 1_000;
const CLOSED_SESSION = "La sesión de Codex ya no está abierta.";

type Call = <T>(method: string, params?: unknown) => Promise<T>;

interface Pending {
  resolve(value: unknown): void;
  reject(err: Error): void;
}

/** El texto del servidor puede citar la cuenta: fuera correos y credenciales. */
function redact(message: string): string {
  return message
    .split(/\r?\n/)[0]
    .replace(/[^\s@"']+@[^\s@"']+/g, "…")
    .replace(/(Bearer\s+)?\b(eyJ|sk-)[A-Za-z0-9._-]+/g, "…")
    .slice(0, 200);
}

/** Abre una conexión, la inicializa, ejecuta `work` y cierra siempre el proceso. */
async function withCodex<T>(daemon: boolean, work: (call: Call) => Promise<T>): Promise<T> {
  const executable = desktopCodex();
  const options = { windowsHide: true, cwd: os.homedir() };
  const child = executable
    ? spawn(executable, daemon ? ["app-server", "proxy"] : ["app-server"], options)
    : spawn(daemon ? DAEMON_PROXY : OWN_SERVER, { ...options, shell: true });
  const pending = new Map<number, Pending>();
  let dead: Error | undefined;
  let lastId = 0;

  const fail = (): void => {
    dead ??= new Error("Codex se cerró sin contestar (¿está instalado codex-cli?).");
    for (const waiting of [...pending.values()]) {
      waiting.reject(dead);
    }
  };
  /** Promesa registrada con `id`, con tope de tiempo. */
  const expect = <R>(id: number, method: string): Promise<R> =>
    new Promise<R>((resolve, reject) => {
      if (dead) {
        reject(dead);
        return;
      }
      const done = (): void => {
        clearTimeout(timer);
        pending.delete(id);
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error(`Codex no respondió a tiempo (${method}).`));
      }, REQUEST_TIMEOUT_MS);
      pending.set(id, {
        resolve: (value) => {
          done();
          resolve(value as R);
        },
        reject: (err) => {
          done();
          reject(err);
        },
      });
    });
  const receive = (text: string): void => {
    let msg: { id?: number; method?: string; result?: unknown; error?: { message?: unknown } };
    try {
      msg = JSON.parse(text);
    } catch {
      return; // Aviso suelto que no es JSON.
    }
    // Con `method` es una notificación o una petición del servidor: no se atienden.
    const waiting = msg?.method === undefined ? pending.get(msg?.id as number) : undefined;
    if (!waiting) {
      return;
    }
    if (msg.error) {
      waiting.reject(new Error(`Codex devolvió un error: ${redact(String(msg.error.message ?? ""))}`));
    } else {
      waiting.resolve(msg.result);
    }
  };

  child.on("error", fail);
  child.on("close", fail);
  child.stdin.on("error", fail);
  child.stderr.resume(); // Se consume sin guardarlo: puede llevar datos de la cuenta.

  let socket: WebSocket | undefined;
  let send: (text: string) => void;
  try {
    if (daemon) {
      const stream = Duplex.from({ readable: child.stdout, writable: child.stdin } as never);
      stream.on("error", fail);
      // `ws` espera un socket: se le dan los métodos que un Duplex no tiene.
      const fake = stream as unknown as Record<string, () => Duplex>;
      for (const name of ["setTimeout", "setNoDelay", "setKeepAlive", "ref", "unref"]) {
        fake[name] = () => stream;
      }
      const open = expect<void>(0, "conexión");
      socket = new WebSocket("ws://localhost/", {
        createConnection: () => stream as never,
        perMessageDeflate: false,
        handshakeTimeout: REQUEST_TIMEOUT_MS,
      });
      socket.on("open", () => pending.get(0)?.resolve(undefined));
      socket.on("error", fail);
      socket.on("close", fail);
      socket.on("message", (data) => receive(String(data)));
      const ws = socket;
      send = (text) => ws.send(text);
      await open;
    } else {
      createInterface({ input: child.stdout }).on("line", receive);
      send = (text) => void child.stdin.write(`${text}\n`);
    }

    const call: Call = <R>(method: string, params?: unknown): Promise<R> => {
      const id = ++lastId;
      const reply = expect<R>(id, method);
      if (!dead) {
        send(JSON.stringify({ id, method, params }));
      }
      return reply;
    };
    await call("initialize", {
      clientInfo: { name: "alfred", title: "Alfred", version: "1" },
      capabilities: { experimentalApi: true },
    });
    send(JSON.stringify({ method: "initialized" }));
    return await work(call);
  } finally {
    socket?.terminate();
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) {
      const timer = setTimeout(() => {
        if (process.platform === "win32" && child.pid) {
          // El hijo directo es cmd.exe: se mata el árbol del proceso propio.
          execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {});
        } else {
          child.kill();
        }
      }, EXIT_GRACE_MS);
      child.once("exit", () => clearTimeout(timer));
    }
  }
}

/** Peticiones a un app-server propio y efímero (lecturas y config). Lanza con mensaje en español. */
export function codexCall<T>(method: string, params?: unknown): Promise<T> {
  return withCodex(false, (call) => call<T>(method, params));
}

/** Recorre una lista paginada por `nextCursor`, con tope de elementos. */
async function allPages<T>(call: Call, method: string, params: object, max = 1000): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  do {
    const page = await call<{ data?: T[]; nextCursor?: string | null }>(method, { ...params, cursor });
    out.push(...(page.data ?? []));
    cursor = page.nextCursor ?? undefined;
  } while (cursor && out.length < max);
  return out.slice(0, max);
}

/* ------------------------------- hilos vivos ------------------------------ */

export interface CodexLiveThread {
  id: string;
  title: string;
  cwd: string;
  status: "idle" | "active" | "otro";
  waiting: boolean;
}

interface Thread {
  id: string;
  name?: string | null;
  preview?: string;
  cwd?: string;
  parentThreadId?: string | null;
  ephemeral?: boolean;
  updatedAt?: number;
  recencyAt?: number | null;
  status?: { type?: string; activeFlags?: string[] };
}

/** Quita el prefijo de ruta larga de Windows (`\\?\`), que no casa con la del proyecto. */
function plainPath(value: string): string {
  return value.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
}

function titleOf(thread: Thread): string {
  const text = (thread.name || thread.preview || "").trim();
  return text.split(/\r?\n/)[0].trim().slice(0, 80) || thread.id;
}

/** Hilos cargados en el demonio vivo, solo raíces; [] sin demonio. Sin `projectRoot`, todos. */
export async function codexLiveThreads(projectRoot?: string): Promise<CodexLiveThread[]> {
  try {
    return await withCodex(true, async (call) => {
      const ids = await allPages<string>(call, "thread/loaded/list", {});
      const threads = await Promise.all(
        ids.map((threadId) =>
          call<{ thread: Thread }>("thread/read", { threadId, includeTurns: false }).then(
            (res) => res.thread,
            () => undefined // Se ha descargado entre la lista y la lectura.
          )
        )
      );
      const out: CodexLiveThread[] = [];
      for (const thread of threads) {
        if (!thread || thread.parentThreadId || thread.ephemeral) {
          continue;
        }
        const cwd = plainPath(thread.cwd ?? "");
        if (projectRoot && !(cwd && isSamePath(cwd, projectRoot))) {
          continue;
        }
        const type = thread.status?.type;
        const flags = thread.status?.activeFlags ?? [];
        out.push({
          id: thread.id,
          title: titleOf(thread),
          cwd,
          status: type === "idle" || type === "active" ? type : "otro",
          waiting: flags.includes("waitingOnApproval") || flags.includes("waitingOnUserInput"),
        });
      }
      return out;
    });
  } catch {
    return []; // Sin demonio (o sin Codex) no hay sesiones vivas.
  }
}

/** Ejecuta `work` en el demonio solo si el hilo sigue cargado. */
async function onLoadedThread(threadId: string, work: (call: Call) => Promise<unknown>): Promise<void> {
  let connected = false;
  try {
    await withCodex(true, async (call) => {
      connected = true;
      const ids = await allPages<string>(call, "thread/loaded/list", {});
      if (!ids.includes(threadId)) {
        throw new Error(CLOSED_SESSION);
      }
      await work(call);
    });
  } catch (err) {
    // Sin conexión no hay demonio: para la persona, la sesión no está abierta.
    throw connected ? err : new Error(CLOSED_SESSION);
  }
}

/** Encola un prompt en un hilo cargado en el demonio: libre entra ya, ocupado al acabar el turno. */
export function codexQueuePrompt(threadId: string, text: string): Promise<void> {
  // Sin la comprobación, un hilo cerrado lo guardaría y saltaría al reabrirlo, días después.
  return onLoadedThread(threadId, (call) =>
    call("thread/queue/add", {
      threadId,
      clientUserMessageId: randomUUID(),
      input: [{ type: "text", text, text_elements: [] }],
    })
  ).catch((err: Error) => {
    // Agotado el tope con la petición ya mandada: el demonio puede haberla aceptado.
    if (err.message === "Codex no respondió a tiempo (thread/queue/add).") {
      throw new Error(
        "Codex no confirmó el envío: puede que ya esté en su cola. Compruébalo antes de reenviarlo."
      );
    }
    throw err;
  });
}

/** Compacta un hilo cargado en el demonio que no esté trabajando. */
export function codexCompact(threadId: string): Promise<void> {
  return onLoadedThread(threadId, async (call) => {
    const { thread } = await call<{ thread: Thread }>("thread/read", { threadId, includeTurns: false });
    if (thread.status?.type === "active") {
      throw new Error("Codex está trabajando: espera a que termine el turno.");
    }
    await call("thread/compact/start", { threadId });
  });
}

/* -------------------------------- sesiones -------------------------------- */

/** Proyectos y sesiones para el panel SESIONES: el más nuevo arriba, 50 por proyecto y 50 proyectos. */
export async function codexSessionGroups(): Promise<{ groups: SessionGroup[]; error?: string }> {
  try {
    const [threads, live] = await Promise.all([
      withCodex(false, (call) =>
        // Sin `sourceKinds`: las fuentes interactivas (sin subagentes). `modelProviders`
        // vacío = todos los proveedores.
        allPages<Thread>(call, "thread/list", {
          limit: 100,
          sortKey: "recency_at",
          useStateDbOnly: true,
          modelProviders: [],
        })
      ),
      codexLiveThreads(),
    ]);
    const active = new Set(live.map((t) => t.id));
    const projects = new Map<string, { dir: string; sessions: SessionItem[] }>();
    for (const thread of threads) {
      const cwd = plainPath(thread.cwd ?? "");
      if (!cwd || thread.parentThreadId || thread.ephemeral) {
        continue;
      }
      const norm = path.normalize(cwd);
      const key = process.platform === "win32" ? norm.toLowerCase() : norm;
      let project = projects.get(key);
      if (!project) {
        project = { dir: cwd, sessions: [] };
        projects.set(key, project);
      }
      project.sessions.push({
        id: thread.id,
        title: titleOf(thread),
        active: active.has(thread.id),
        // El servidor da segundos; el panel usa milisegundos.
        updated: (thread.recencyAt ?? thread.updatedAt ?? 0) * 1000,
      });
    }
    const groups = [...projects.values()].map(({ dir, sessions }) => ({
      dir,
      name: path.basename(dir) || dir,
      sessions: sessions.sort((a, b) => b.updated - a.updated).slice(0, 50),
    }));
    groups.sort((a, b) => b.sessions[0].updated - a.sessions[0].updated);
    return { groups: groups.slice(0, 50) };
  } catch {
    return { groups: [], error: "No se pudieron leer las sesiones de Codex." };
  }
}

/* ---------------------------- skills y modelos ---------------------------- */

interface Skill {
  name: string;
  description?: string;
  path: string;
  scope: string;
  enabled: boolean;
}

/** Codex también aporta servidores desde plugins y otras capas de configuración.
 * Solo se conserva el nombre y el estado. Los transportes pueden contener secretos. */
export async function codexMcp(projectRoot?: string): Promise<ExplorerCatalogItem[]> {
  const executable = desktopCodex();
  const cli = new Promise<Array<{ name: string; enabled: boolean }>>((resolve, reject) => {
    execFile(
      executable ?? "codex mcp list --json",
      executable ? ["mcp", "list", "--json"] : [],
      { cwd: os.homedir(), shell: !executable, windowsHide: true, timeout: REQUEST_TIMEOUT_MS },
      (error, stdout) => {
        if (error) return reject(error);
        try {
          resolve(JSON.parse(stdout));
        } catch (err) {
          reject(err);
        }
      }
    );
  });
  const [servers, config] = await Promise.all([
    cli.catch(() => []),
    codexCall<{
      layers?: Array<{ name: { type: string }; config: { mcp_servers?: Record<string, { enabled?: boolean }> } }>;
    }>("config/read", { cwd: projectRoot ?? os.homedir(), includeLayers: true }).catch(() => undefined),
  ]);
  const items = new Map<string, ExplorerCatalogItem>();
  for (const { name, enabled } of servers) {
    if (typeof name !== "string" || typeof enabled !== "boolean") continue;
    items.set(name, { name, enabled, scope: "global", toggleable: false, detail: "Codex" });
  }
  for (const layer of config?.layers ?? []) {
    if (layer.name.type !== "project") continue;
    for (const [name, server] of Object.entries(layer.config.mcp_servers ?? {})) {
      items.set(name, {
        name, enabled: server.enabled !== false, scope: "project", toggleable: false, detail: "Codex",
      });
    }
  }
  return [...items.values()];
}

/** Skills del usuario y del proyecto (las de sistema no se listan). */
export async function codexSkills(projectRoot?: string): Promise<ExplorerCatalogItem[]> {
  const res = await codexCall<{ data?: Array<{ skills?: Skill[] }> }>("skills/list", {
    cwds: [projectRoot ?? os.homedir()],
  });
  const byPath = new Map<string, ExplorerCatalogItem>();
  for (const skill of (res.data ?? []).flatMap((entry) => entry.skills ?? [])) {
    if (skill.scope === "system") {
      continue;
    }
    const filePath = plainPath(skill.path);
    byPath.set(filePath, {
      name: skill.name,
      scope: skill.scope === "repo" ? "project" : "global",
      enabled: skill.enabled,
      detail: skill.description,
      filePath,
      toggleable: true,
    });
  }
  return [...byPath.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function setCodexSkill(filePath: string, on: boolean): Promise<void> {
  await codexCall("skills/config/write", { path: filePath, enabled: on });
}

export interface CodexModel {
  id: string;
  name: string;
  description?: string;
  isDefault: boolean;
}

export async function codexModels(): Promise<CodexModel[]> {
  type Raw = { id: string; model?: string; displayName?: string; description?: string; hidden?: boolean; isDefault?: boolean };
  const models = await withCodex(false, (call) => allPages<Raw>(call, "model/list", {}));
  return models
    .filter((m) => !m.hidden)
    .map((m) => ({
      // `model` es lo que se escribe en la configuración; `id` es el del catálogo.
      id: m.model || m.id,
      name: m.displayName || m.id,
      ...(m.description ? { description: m.description } : {}),
      isDefault: m.isDefault === true,
    }));
}
