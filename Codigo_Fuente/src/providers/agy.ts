/**
 * Lectura y edición de la configuración de Antigravity CLI (`agy`, el sucesor de Gemini CLI)
 * para el Explorador. Las escrituras solo tocan la clave pedida; nunca se leen credenciales
 * (viven en el almacén del sistema). Sin `vscode`.
 */
import { execFile } from "child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "fs";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { applyEdits, modify, parse as parseJsonc, type ParseError } from "jsonc-parser";
import { resolveCommand } from "../agents/executable";
import { parseAgentFile, serializeAgentFile } from "../agents/parser";
import { isSamePath } from "../agents/paths";
import { writeAtomic } from "../agents/store";
import type { ExplorerAgent, ExplorerCatalogItem } from "../panels/explorerPanel";
import type { SessionGroup } from "../panels/sessionsPanel";
import { openSqliteReadOnly } from "../stats/opencodeStats";

type AgyScope = "project" | "global";

export interface AgyExplorer {
  agents: { project: ExplorerAgent[]; global: ExplorerAgent[]; builtin: ExplorerAgent[] };
  mcp: ExplorerCatalogItem[];
  skills: ExplorerCatalogItem[];
  plugins: ExplorerCatalogItem[];
  autoAccept: boolean;
  activity: AgyActivity[];
}

export interface AgyActivity {
  agent: string;
  streaming: boolean;
}

/* --------------------------------- rutas --------------------------------- */

const geminiHome = (): string => path.join(os.homedir(), ".gemini");
const configDir = (): string => path.join(geminiHome(), "config");
const settingsFile = (): string => path.join(geminiHome(), "antigravity-cli", "settings.json");
/** Aquí apunta agy qué plugins están encendidos, por nombre de carpeta. */
const pluginStateFile = (): string => path.join(configDir(), "config.json");

export function agyMcpFile(): string {
  return path.join(configDir(), "mcp_config.json");
}

export function agyInstructionsFile(scope: AgyScope, projectRoot: string | undefined): string {
  if (scope === "global") {
    return path.join(geminiHome(), "AGENTS.md");
  }
  if (!projectRoot) {
    throw new Error("No hay un proyecto abierto.");
  }
  return path.join(projectRoot, "AGENTS.md");
}

/** Carpetas `.agents`, de la carpeta abierta a la raíz del repositorio. */
function projectDirs(root: string | undefined): string[] {
  const dirs: string[] = [];
  if (!root) return dirs;
  let current = path.resolve(root);
  while (!isSamePath(current, os.homedir())) {
    dirs.push(path.join(current, ".agents"));
    const parent = path.dirname(current);
    if (parent === current || existsSync(path.join(current, ".git"))) break;
    current = parent;
  }
  return dirs;
}

/* --------------------------------- lectura -------------------------------- */

const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name);

function names(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

function isMap(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Mapa JSON de un fichero; vacío si falta o está roto (solo para pintar). */
function readMap(file: string): Record<string, unknown> {
  try {
    const value: unknown = parseJsonc(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    return isMap(value) ? value : {};
  } catch {
    return {};
  }
}

/** `name` y `description` del frontmatter; `undefined` si el fichero no se puede leer. */
function readHead(file: string): { name?: string; description?: string; model?: string } | undefined {
  try {
    const head = parseAgentFile(readFileSync(file, "utf8")).frontmatter as Record<string, unknown>;
    const text = (key: string): string | undefined =>
      typeof head[key] === "string" ? head[key].trim() || undefined : undefined;
    return { name: text("name"), description: text("description"), model: text("model") };
  } catch {
    return undefined;
  }
}

function agentRow(name: string, scope: AgyScope, filePath: string): ExplorerAgent {
  return { name, mode: "subagent", scope, filePath, working: false, streaming: false, tokens: 0, workMs: 0, cost: 0 };
}

/** Agentes de una carpeta: `<nombre>.md` o `<nombre>/agent.md`. */
function readAgents(dir: string, scope: AgyScope): ExplorerAgent[] {
  const out: ExplorerAgent[] = [];
  for (const entry of names(dir)) {
    const file = /\.md$/i.test(entry) ? path.join(dir, entry) : path.join(dir, entry, "agent.md");
    const head = readHead(file);
    if (head) {
      out.push({
        ...agentRow(head.name ?? entry.replace(/\.md$/i, ""), scope, file),
        description: head.description,
        model: head.model,
      });
    }
  }
  return out;
}

function readMcp(file: string, scope: AgyScope): ExplorerCatalogItem[] {
  const servers = readMap(file).mcpServers;
  return Object.entries(isMap(servers) ? servers : {})
    .filter((entry): entry is [string, Record<string, unknown>] => isMap(entry[1]))
    .map(([name, server]) => ({
      name,
      scope,
      enabled: server.disabled !== true,
      detail: typeof server.command === "string" ? server.command : server.serverUrl ? "http" : undefined,
      filePath: file,
    }));
}

/** agy no tiene interruptor por skill: solo se listan. */
function readSkills(dir: string, scope: AgyScope): ExplorerCatalogItem[] {
  const out: ExplorerCatalogItem[] = [];
  for (const entry of names(dir)) {
    const file = path.join(dir, entry, "SKILL.md");
    const head = readHead(file);
    if (head) {
      out.push({
        name: head.name ?? entry,
        scope,
        enabled: true,
        detail: head.description,
        filePath: file,
        toggleable: false,
      });
    }
  }
  return out;
}

function readPlugins(dir: string, scope: AgyScope, state: Record<string, unknown>): ExplorerCatalogItem[] {
  const out: ExplorerCatalogItem[] = [];
  for (const name of names(dir)) {
    const file = [
      path.join(dir, name, "plugin.json"),
      path.join(dir, name, ".antigravity-plugin", "plugin.json"),
    ].find((f) => existsSync(f));
    if (!file) continue;
    const manifest = readMap(file);
    const own = state[name];
    // Manda lo apuntado en config.json; sin entrada, lo que declara el propio plugin.
    const enabled = isMap(own) && typeof own.enabled === "boolean" ? own.enabled : manifest.disabled !== true;
    const detail = typeof manifest.version === "string" ? manifest.version : undefined;
    out.push({ name, scope, enabled, detail, filePath: file });
  }
  return out;
}

/** El primero de cada nombre gana: las carpetas llegan de más a menos prioritaria. */
function unique<T extends { name: string }>(items: T[]): T[] {
  const out = new Map<string, T>();
  for (const item of items) {
    if (!out.has(item.name)) out.set(item.name, item);
  }
  return [...out.values()].sort(byName);
}

/* ----------------------------- conversaciones ----------------------------- */

/** Una marca sin escrituras en este tiempo es un agy que murió sin quitarla. */
const ACTIVE_WINDOW_MS = 15 * 60_000;
const STREAMING_WINDOW_MS = 3000;
/** El id acaba en un comando de terminal: solo UUID. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUSY = ["RUNNING", "BUSY", "CANCELING"].map((s) => `CASCADE_RUN_STATUS_${s}`);
const COLUMNS = [
  "conversation_id", "title", "preview", "last_modified_time", "workspace_uris", "status", "agent_name",
  "parent_conversation_id", "spawner_conversation_id", "killed", "not_fully_idle", "has_waiting_steps",
  "non_top_level", "app_data_dir",
];

export interface AgyConversation {
  id: string;
  title: string;
  dir: string;
  updated: number;
  running: boolean;
  waiting: boolean;
  /** Conversación que la lanzó; "" si es raíz. */
  parent: string;
  agent: string;
  topLevel: boolean;
}

function toConversation(row: Record<string, unknown>): AgyConversation | undefined {
  const text = (key: string): string => (typeof row[key] === "string" ? (row[key] as string).trim() : "");
  const flag = (key: string): boolean => Number(row[key]) === 1;
  // La base la comparte el editor de escritorio; sin la columna, se da por buena.
  if (text("app_data_dir") && text("app_data_dir") !== "antigravity-cli") return undefined;
  let dir = "";
  try {
    const uris: unknown = JSON.parse(text("workspace_uris"));
    dir = path.normalize(fileURLToPath(String((uris as unknown[])[0])));
  } catch {
    return undefined; // Sin carpeta legible no se puede situar ni reabrir.
  }
  // Viene como «2026-12-30 19:25:54.8700927+00:00».
  const updated = Date.parse(text("last_modified_time").replace(" ", "T").replace(/(\.\d{3})\d+/, "$1"));
  const killed = flag("killed");
  return {
    id: text("conversation_id"),
    title: (text("title") || text("preview")).split(/\r?\n/)[0].trim().slice(0, 80),
    dir,
    updated: Number.isFinite(updated) ? updated : 0,
    running: !killed && (flag("not_fully_idle") || BUSY.includes(text("status"))),
    waiting: !killed && flag("has_waiting_steps"),
    parent: text("parent_conversation_id") || text("spawner_conversation_id"),
    agent: text("agent_name"),
    topLevel: !flag("non_top_level"),
  };
}

let conversationCache: { sig: string; rows: AgyConversation[] } | undefined;

/** Lanza si la base existe y no se puede leer. Solo la reabre si cambió ella o su `-wal`. */
function readConversations(): AgyConversation[] {
  const file = path.join(geminiHome(), "antigravity-cli", "conversation_summaries.db");
  const stamp = (f: string): string => {
    try {
      const s = statSync(f);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return "";
    }
  };
  if (!stamp(file)) return [];
  const sig = `${file}|${stamp(file)}|${stamp(`${file}-wal`)}`;
  if (conversationCache?.sig === sig) return conversationCache.rows;
  const db = openSqliteReadOnly(file);
  if (!db) throw new Error(`No se puede abrir ${file}`);
  try {
    const present = new Set(
      (db.prepare("PRAGMA table_info(conversation_summaries)").all() as { name: string }[]).map((c) => c.name)
    );
    const columns = COLUMNS.filter((c) => present.has(c));
    const rows = (db.prepare(`SELECT ${columns.join(", ")} FROM conversation_summaries`).all() as Record<string, unknown>[])
      .map(toConversation)
      .filter((c): c is AgyConversation => !!c);
    conversationCache = { sig, rows };
    return rows;
  } finally {
    db.close();
  }
}

/** Para el sondeo: con la base bloqueada vale lo último leído. */
export function agyConversations(): AgyConversation[] {
  try {
    return readConversations();
  } catch {
    return conversationCache?.rows ?? [];
  }
}

const recent = (c: AgyConversation): boolean => Date.now() - c.updated < ACTIVE_WINDOW_MS;

/** `GEMINI` es la conversación principal (o un `agy -p`); las hijas, su `agent_name`. */
export function agyActivity(projectRoot: string | undefined): AgyActivity[] {
  const live = new Map<string, boolean>();
  for (const c of projectRoot ? agyConversations() : []) {
    const agent = c.parent ? c.agent : "GEMINI";
    if (!agent || !recent(c) || !(c.running || (!c.parent && c.waiting)) || !isSamePath(c.dir, projectRoot!)) continue;
    const streaming = c.running && Date.now() - c.updated <= STREAMING_WINDOW_MS;
    live.set(agent, (live.get(agent) ?? false) || streaming);
  }
  return [...live].map(([agent, streaming]) => ({ agent, streaming }));
}

/** Una espera más vieja que esto se da por resto de un agy muerto. */
const WAITING_WINDOW_MS = 24 * 60 * 60_000;

/**
 * Si teclear en el agy de esa carpeta es arriesgado: un diálogo puede llevar horas abierto, y en
 * una hija. Ante una base que no se puede leer, ocupado.
 */
export function agyBusy(dir: string): boolean {
  let rows: AgyConversation[];
  try {
    rows = readConversations();
  } catch {
    return true;
  }
  const here = rows.filter((c) => isSamePath(c.dir, dir)).sort((a, b) => b.updated - a.updated);
  const last = here.find((c) => c.topLevel);
  return (
    !!(last && (last.running || last.waiting)) ||
    here.some((c) => (c.running && recent(c)) || (c.waiting && Date.now() - c.updated < WAITING_WINDOW_MS))
  );
}

/* ----------------------------- sesiones vivas ----------------------------- */

/** `trabajando`, `espera` (diálogo abierto) y `desconocido` no admiten que se teclee. */
export type AgyState = "libre" | "trabajando" | "espera" | "desconocido";

export interface AgyLiveSession {
  pid: number;
  /** Arranque del proceso según su log (ms): descarta un PID reciclado. */
  startedAt: number;
  conversationId?: string;
  title: string;
  state: AgyState;
}

/** La primera línea del log: `I1230 20:40:53.915104 … with pid 26660`. */
function logHead(file: string): string {
  const buffer = Buffer.alloc(512);
  const fd = openSync(file, "r");
  try {
    return buffer.toString("utf8", 0, readSync(fd, buffer, 0, buffer.length, 0)).split("\n")[0];
  } finally {
    closeSync(fd);
  }
}

/** Hora local de la primera línea; el año sale del nombre (`cli-AAAAMMDD_…`). */
function logStart(name: string, head: string): number | undefined {
  const file = /^cli-(\d{4})(\d\d)\d\d_\d{6}\.log$/.exec(name);
  const line = /^[IWEF](\d\d)(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{3})/.exec(head);
  if (!file || !line) return undefined;
  const [month, day, hour, minute, second, ms] = line.slice(1).map(Number);
  // Nombre de diciembre y línea de enero: el proceso arrancó sobre la medianoche del 31.
  const year = Number(file[1]) + (month < Number(file[2]) ? 1 : 0);
  return new Date(year, month - 1, day, hour, minute, second, ms).getTime();
}

function conversationState(rows: AgyConversation[], id: string): AgyState {
  const own = rows.find((c) => c.id === id);
  if (!own) return "desconocido";
  if (own.waiting) return "espera";
  if (own.running) return "trabajando";
  // Madre, hermanas e hijas comparten terminal: el diálogo de cualquiera de ellas sale ahí.
  const family = new Set([id]);
  for (let size = 0; size !== family.size; ) {
    size = family.size;
    for (const c of rows) {
      if (family.has(c.parent)) family.add(c.id);
      else if (c.parent && family.has(c.id)) family.add(c.parent);
    }
  }
  const others = rows.filter((c) => c.id !== id && family.has(c.id));
  if (others.some((c) => c.waiting && Date.now() - c.updated < WAITING_WINDOW_MS)) return "espera";
  return others.some((c) => c.running && recent(c)) ? "trabajando" : "libre";
}

/**
 * Los `agy` interactivos vivos de esa carpeta, el más reciente primero, según el log que abre
 * cada proceso. Lee disco: solo al pulsar ENVIAR, nunca en el sondeo.
 */
export function agyLiveSessions(projectRoot: string | undefined): AgyLiveSession[] {
  if (!projectRoot) return [];
  const dir = path.join(geminiHome(), "antigravity-cli", "log");
  let rows: AgyConversation[] | undefined;
  try {
    rows = readConversations();
  } catch {
    rows = undefined; // Sin base no se sabe si hay un diálogo abierto.
  }
  const trusted = readMap(settingsFile()).trustedWorkspaces;
  const isTrusted = Array.isArray(trusted) && trusted.some((t) => typeof t === "string" && isSamePath(t, projectRoot));
  const seen = new Set<number>();
  const out: AgyLiveSession[] = [];
  // El nombre lleva la hora: de nuevo a viejo, y de un PID repetido solo vale el primero.
  for (const name of names(dir).reverse()) {
    try {
      const file = path.join(dir, name);
      if (!/^cli-.*\.log$/.test(name)) continue;
      const head = logHead(file);
      const pid = Number(/with pid (\d+)/.exec(head)?.[1]);
      const startedAt = logStart(name, head);
      if (!pid || !startedAt || seen.has(pid)) continue;
      seen.add(pid);
      try {
        process.kill(pid, 0);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EPERM") continue;
      }
      const log = readFileSync(file, "utf8");
      // Varias carpetas van separadas por espacio: se corta solo delante de otra ruta absoluta.
      const dirs = /workspaceDirs=\[(.*?)\] appDataDir=/.exec(log)?.[1].split(/ (?=[A-Za-z]:[\\/]|[\\/])/);
      if (log.includes("Print mode:") || !dirs?.some((d) => isSamePath(d, projectRoot))) continue;
      const conversationId = [...log.matchAll(/Streaming conversation ([0-9a-f-]{36})/g)].pop()?.[1];
      out.push({
        pid,
        startedAt,
        conversationId,
        title: conversationId
          ? rows?.find((c) => c.id === conversationId)?.title || `conversación ${conversationId.slice(0, 8)}`
          : "sesión nueva",
        // Sin conversación en una carpeta sin confiar puede estar el diálogo de confianza.
        state: conversationId
          ? rows ? conversationState(rows, conversationId) : "desconocido"
          : isTrusted ? "libre" : "desconocido",
      });
    } catch {
      continue; // Log borrado o ilegible.
    }
  }
  return out;
}

/** Proyectos y conversaciones para el panel SESIONES. */
export function agySessionGroups(): { groups: SessionGroup[]; error?: string } {
  let rows: AgyConversation[];
  try {
    rows = readConversations();
  } catch {
    return { groups: [], error: "No se pudieron leer las sesiones de Antigravity." };
  }
  const groups = new Map<string, SessionGroup>();
  // Ya ordenadas: el primer grupo creado es el más reciente.
  for (const c of [...rows].sort((a, b) => b.updated - a.updated)) {
    if (!c.topLevel || !UUID.test(c.id)) continue;
    const key = process.platform === "win32" ? c.dir.toLowerCase() : c.dir;
    let group = groups.get(key);
    if (!group) {
      group = { dir: c.dir, name: path.basename(c.dir) || c.dir, sessions: [] };
      groups.set(key, group);
    }
    if (group.sessions.length < 50) {
      group.sessions.push({
        id: c.id,
        title: c.title || c.id,
        active: (c.running || c.waiting) && recent(c),
        updated: c.updated,
      });
    }
  }
  return { groups: [...groups.values()].slice(0, 50) };
}

export function isAgySessionId(id: string): boolean {
  return UUID.test(id);
}

export function agyExplorer(projectRoot: string | undefined): AgyExplorer {
  const dirs = projectDirs(projectRoot);
  const plugins = readMap(pluginStateFile()).plugins;
  const state = isMap(plugins) ? plugins : {};
  const project = unique(dirs.flatMap((dir) => readAgents(path.join(dir, "agents"), "project")));
  const taken = new Set(project.map((a) => a.name));
  const main = agentRow("GEMINI", "global", agyInstructionsFile(projectRoot ? "project" : "global", projectRoot));
  const activity = agyActivity(projectRoot);
  const withActivity = (agents: ExplorerAgent[]): ExplorerAgent[] =>
    agents.map((agent) => {
      const live = activity.find((a) => a.agent === agent.name);
      return { ...agent, working: !!live, streaming: live?.streaming === true };
    });
  return {
    activity,
    agents: {
      project: withActivity(project),
      global: withActivity(
        unique(readAgents(path.join(configDir(), "agents"), "global")).map((a) =>
          taken.has(a.name) ? { ...a, shadowed: true } : a
        )
      ),
      builtin: withActivity([{ ...main, mode: "builtin", scope: "builtin" }]),
    },
    mcp: [
      ...readMcp(agyMcpFile(), "global").sort(byName),
      ...unique(dirs.flatMap((dir) => readMcp(path.join(dir, "mcp_config.json"), "project"))),
    ],
    skills: [
      ...unique(
        [
          path.join(geminiHome(), "antigravity-cli", "skills"),
          path.join(geminiHome(), "skills"),
          path.join(configDir(), "skills"),
          path.join(os.homedir(), ".agents", "skills"),
        ].flatMap((dir) => readSkills(dir, "global"))
      ),
      ...unique(dirs.flatMap((dir) => readSkills(path.join(dir, "skills"), "project"))),
    ],
    plugins: [
      ...readPlugins(path.join(configDir(), "plugins"), "global", state),
      ...unique(dirs.flatMap((dir) => readPlugins(path.join(dir, "plugins"), "project", state))),
    ],
    autoAccept: readMap(settingsFile()).toolPermission === "always-proceed",
  };
}

/* -------------------------------- escritura ------------------------------- */

/** Cambia una clave conservando el resto. Un JSON roto o ilegible lanza: no se machaca. */
async function setKey(file: string, key: string[], value: unknown): Promise<void> {
  let text = "";
  try {
    text = (await fs.readFile(file, "utf8")).replace(/^\uFEFF/, "");
  } catch (err) {
    // Solo «no existe» parte de vacío: con otro error se machacaría el fichero.
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  text = text.trim() ? text : "{}\n";
  const errors: ParseError[] = [];
  const current: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length > 0 || !isMap(current)) {
    throw new Error(`JSON ilegible en ${file}`);
  }
  const formattingOptions = { insertSpaces: true, tabSize: 2, eol: text.includes("\r\n") ? "\r\n" : "\n" };
  const next = applyEdits(text, modify(text, key, value, { formattingOptions }));
  if (next !== text) {
    await writeAtomic(file, next);
  }
}

/** `item` viene de `agyExplorer`: en un MCP, `filePath` es el JSON que lo declara. */
export async function setAgyItem(kind: "mcp" | "plugin", item: ExplorerCatalogItem, on: boolean): Promise<void> {
  if (kind === "plugin") {
    await setKey(pluginStateFile(), ["plugins", item.name, "enabled"], on);
  } else if (item.filePath) {
    await setKey(item.filePath, ["mcpServers", item.name, "disabled"], on ? undefined : true);
  }
}

export async function setAgyAutoAccept(on: boolean): Promise<void> {
  await setKey(settingsFile(), ["toolPermission"], on ? "always-proceed" : "request-review");
}

/* --------------------------------- modelos -------------------------------- */

/** Los únicos valores de `model:` que admite un agente: con otro, agy descarta el agente. */
export const AGY_TIERS = ["flash_lite", "flash", "pro"];

/** Nombres visibles de la salida de `agy models` (`id<TAB>Nombre`): es lo que entiende settings.json. */
export function parseAgyModels(stdout: string): string[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.split("\t")[1]?.trim() ?? "")
    .filter(Boolean);
}

export function agyModels(): Promise<string[]> {
  const target = resolveCommand("agy");
  return new Promise((resolve, reject) => {
    const child = execFile(
      target.file,
      [...target.prefix, "models"],
      { windowsHide: true, cwd: os.homedir(), timeout: 20_000 },
      (err, stdout) => {
        const models = parseAgyModels(stdout);
        if (models.length > 0) resolve(models);
        else reject(err ?? new Error("agy no devolvió ningún modelo."));
      }
    );
    child.stdin?.end();
  });
}

/** `model` de settings.json: el de las sesiones nuevas; "" si no hay. */
export function agyMainModel(): string {
  const model = readMap(settingsFile()).model;
  return typeof model === "string" ? model.trim() : "";
}

export async function setAgyMainModel(model: string): Promise<void> {
  await setKey(settingsFile(), ["model"], model || undefined);
}

/** Fija o borra ("") el `model` del frontmatter; el resto de claves y el cuerpo quedan igual. */
export async function setAgyAgentModel(file: string, model: string): Promise<void> {
  const { frontmatter, prompt } = parseAgentFile(await fs.readFile(file, "utf8"));
  if (frontmatter.model === (model || undefined)) return;
  const next = { ...frontmatter };
  if (model) next.model = model;
  else delete next.model;
  await writeAtomic(file, serializeAgentFile(next, prompt));
}

export async function createAgyAgent(
  scope: AgyScope,
  name: string,
  projectRoot: string | undefined
): Promise<string> {
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) {
    throw new Error("Usa minúsculas, dígitos, guion y guion bajo (sin espacios ni puntos).");
  }
  if (scope === "project" && !projectRoot) {
    throw new Error("No hay un proyecto abierto.");
  }
  if (agyExplorer(projectRoot).agents[scope].some((a) => a.name === name)) {
    throw new Error(`Ya existe un agente "${name}" en ese scope.`);
  }
  const base = scope === "project" ? path.join(projectRoot!, ".agents") : configDir();
  const file = path.join(base, "agents", `${name}.md`);
  if (existsSync(file)) {
    throw new Error(`Ya existe el fichero ${file}.`);
  }
  await writeAtomic(
    file,
    `---\nname: ${name}\ndescription: Describe cuándo debe usarse este agente.\n---\n\n` +
      `Eres el agente ${name}. Describe aquí su cometido, sus límites y qué debe entregar.\n`
  );
  return file;
}
