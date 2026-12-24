/**
 * Lectura y edición de la configuración de Codex (`~/.codex/config.toml`) para el
 * Explorador. Las escrituras son quirúrgicas: solo tocan la clave pedida, vía
 * `setValue` de `toml.ts`, y el fichero solo se reescribe si el texto cambia.
 * También lee los agentes (`agents/*.toml`) y los rollouts de sesión, todo por disco.
 */
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
} from "fs";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import * as zlib from "zlib";
import { isSamePath } from "../agents/paths";
import { writeAtomic } from "../agents/store";
import type { ExplorerAgent, ExplorerCatalogItem } from "../panels/explorerPanel";
import type { ContextWindowInfo } from "../stats/contextWindow";
import { apportion } from "./claude";
import { findTable, getValue, listTables, setValue } from "./toml";

export interface CodexExplorer {
  agents: { project: ExplorerAgent[]; global: ExplorerAgent[]; builtin: ExplorerAgent[] };
  mcp: ExplorerCatalogItem[];
  skills: ExplorerCatalogItem[];
  plugins: ExplorerCatalogItem[];
  autoAccept: boolean;
  /** Agentes en marcha ahora mismo (la sesión principal se llama `CODEX`). */
  activity: CodexActivity[];
  /** Tokens del proyecto: histórico de rollouts y sesión en curso. */
  tokens: CodexTokens;
}

/* --------------------------------- rutas --------------------------------- */

export function codexHome(): string {
  const dir = process.env.CODEX_HOME?.trim();
  return dir ? path.normalize(dir) : path.join(os.homedir(), ".codex");
}

export function codexConfigFile(): string {
  return path.join(codexHome(), "config.toml");
}

export function codexInstructionsFile(
  scope: "project" | "global",
  projectRoot: string | undefined
): string {
  if (scope === "global") {
    return path.join(codexHome(), "AGENTS.md");
  }
  if (!projectRoot) {
    throw new Error("No hay un proyecto abierto.");
  }
  // El mismo AGENTS.md que lee opencode en el proyecto: aquí solo se devuelve la ruta.
  return path.join(projectRoot, "AGENTS.md");
}

/** Capas del proyecto, de la carpeta abierta a la raíz del repositorio. */
function projectCodexDirs(root?: string): string[] {
  const dirs: string[] = [];
  if (!root) return dirs;
  let current = path.resolve(root);
  while (!isSamePath(current, os.homedir())) {
    const dir = path.join(current, ".codex");
    if (isSamePath(dir, codexHome())) break;
    dirs.push(dir);
    const parent = path.dirname(current);
    if (parent === current || existsSync(path.join(current, ".git"))) break;
    current = parent;
  }
  return dirs;
}

/* --------------------------------- lectura -------------------------------- */

function readText(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

function names(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function agentRow(
  name: string,
  scope: "project" | "global",
  filePath: string,
  description: string | undefined,
  model?: string
): ExplorerAgent {
  return {
    name,
    mode: "subagent",
    scope,
    description,
    model,
    filePath,
    working: false,
    streaming: false,
    tokens: 0,
    tokensTotal: 0,
    tokensSession: 0,
    workMs: 0,
    cost: 0,
  };
}

/** Un agente por TOML; el nombre es la clave `name`, sin ella Codex no lo carga. */
function readAgentFiles(dir: string, scope: "project" | "global"): ExplorerAgent[] {
  const out = new Map<string, ExplorerAgent>();
  for (const entry of names(dir).sort()) {
    if (!entry.toLowerCase().endsWith(".toml")) {
      continue;
    }
    const file = path.join(dir, entry);
    const text = readText(file);
    const name = getValue(text, [], "name")?.trim();
    if (name && !out.has(name)) {
      out.set(
        name,
        agentRow(name, scope, file, getValue(text, [], "description"), getValue(text, [], "model"))
      );
    }
  }
  return [...out.values()].sort(byName);
}

/** Roles declarados en config.toml. Se abren desde el Explorador. */
function readConfigAgents(
  text: string, file: string, scope: "project" | "global" = "global"
): ExplorerAgent[] {
  return listTables(text, ["agents"]).map((name) =>
    agentRow(name, scope, file, getValue(text, ["agents", name], "description"))
  );
}

/** Subagentes con fichero TOML propio, de proyecto y globales: lo que pinta el tablero. */
export function codexSubagents(projectRoot: string | undefined): {
  project: ExplorerAgent[];
  global: ExplorerAgent[];
} {
  const byAgent = new Map<string, ExplorerAgent>();
  for (const dir of projectCodexDirs(projectRoot)) {
    for (const agent of readAgentFiles(path.join(dir, "agents"), "project")) {
      if (!byAgent.has(agent.name)) byAgent.set(agent.name, agent);
    }
  }
  const project = [...byAgent.values()].sort(byName);
  const shadowing = new Set(project.map((a) => a.name));
  const global = readAgentFiles(path.join(codexHome(), "agents"), "global").map((a) =>
    shadowing.has(a.name) ? { ...a, shadowed: true } : a
  );
  return { project, global };
}

function readMcp(text: string, file: string, scope: "project" | "global"): ExplorerCatalogItem[] {
  return listTables(text, ["mcp_servers"])
    .map((name) => {
      const table = ["mcp_servers", name];
      const command = getValue(text, table, "command")?.trim();
      return {
        name,
        scope,
        // `enabled` ausente = servidor activo.
        enabled: getValue(text, table, "enabled") !== "false",
        detail: command || (getValue(text, table, "url") ? "http" : undefined),
        filePath: file,
      };
    })
    .sort(byName);
}

function readPlugins(text: string, file: string, scope: "project" | "global"): ExplorerCatalogItem[] {
  return listTables(text, ["plugins"])
    .map((name) => {
      const at = name.lastIndexOf("@");
      return {
        name,
        scope,
        enabled: getValue(text, ["plugins", name], "enabled") !== "false",
        detail: at > 0 ? name.slice(at + 1) : undefined,
        filePath: file,
      };
    })
    .sort(byName);
}

export function codexExplorer(
  projectRoot: string | undefined,
  skills: ExplorerCatalogItem[] = [],
  liveMcp: ExplorerCatalogItem[] = []
): CodexExplorer {
  const file = codexConfigFile();
  const text = readText(file);
  const layers = projectCodexDirs(projectRoot).map((dir) => {
    const file = path.join(dir, "config.toml");
    return { file, text: readText(file) };
  });
  const projectMcp = new Map<string, ExplorerCatalogItem>();
  const projectPlugins = new Map<string, ExplorerCatalogItem>();
  for (const layer of layers) {
    for (const item of readPlugins(layer.text, layer.file, "project")) {
      if (!projectPlugins.has(item.name)) projectPlugins.set(item.name, item);
    }
    for (const item of readMcp(layer.text, layer.file, "project")) {
      if (!projectMcp.has(item.name)) projectMcp.set(item.name, item);
    }
  }
  const mcp = [...readMcp(text, file, "global"), ...projectMcp.values()];
  const declared = new Set(mcp.map((item) => item.name));

  const rollouts = projectRollouts(projectRoot);
  const tokens = tokensOf(rollouts);
  const activity = activityOf(rollouts);
  const withActivity = (agents: ExplorerAgent[]): ExplorerAgent[] =>
    agents.map((agent) => {
      const live = activity.find((a) => a.agent === agent.name);
      // Cada fila lleva lo suyo: la sesión principal el histórico del proyecto, un subagente
      // el de su último subhilo de la sesión en curso.
      const own = tokens.byAgent.get(agent.name) ?? 0;
      const main = agent.mode === "builtin";
      return {
        ...agent,
        working: !!live,
        streaming: live?.streaming === true,
        tokensTotal: main ? tokens.total : own,
        tokensSession: main ? tokens.session : own,
      };
    });

  const { project, global } = codexSubagents(projectRoot);
  const projectNames = new Set(project.map((a) => a.name));
  for (const layer of layers) {
    for (const agent of readConfigAgents(layer.text, layer.file, "project")) {
      if (projectNames.has(agent.name)) continue;
      projectNames.add(agent.name);
      project.push(agent);
    }
  }
  const taken = new Set(global.map((a) => a.name));
  const legacy = readConfigAgents(text, file)
    .filter((a) => !taken.has(a.name));
  const main: ExplorerAgent = {
    ...agentRow(
      "CODEX",
      "global",
      codexInstructionsFile(projectRoot ? "project" : "global", projectRoot),
      undefined
    ),
    mode: "builtin",
    scope: "builtin",
  };
  return {
    agents: {
      project: withActivity(project.sort(byName)),
      global: withActivity([...global, ...legacy].sort(byName).map((agent) =>
        projectNames.has(agent.name) ? { ...agent, shadowed: true } : agent
      )),
      builtin: withActivity([main]),
    },
    mcp: [
      ...mcp,
      ...liveMcp.filter((item) => !declared.has(item.name)),
    ].sort(byName),
    skills,
    plugins: [
      ...readPlugins(text, file, "global"),
      ...projectPlugins.values(),
    ],
    autoAccept: getValue(text, [], "approval_policy") === "never",
    activity,
    tokens,
  };
}

/* -------------------------------- rollouts -------------------------------- */

/** Rollouts que se miran, de todos los proyectos. */
const MAX_ROLLOUTS = 200;
/** Un turno abierto sin escrituras en este tiempo es un cierre brusco. */
const ACTIVE_WINDOW_MS = 15 * 60_000;
/** Un rollout tocado en los últimos 3 s se considera generando. */
const STREAMING_WINDOW_MS = 3000;

type ZstdZlib = typeof zlib & { zstdDecompressSync?: (buf: Buffer) => Buffer };

/** Lo que no cambia en la vida de un rollout: su `session_meta`. */
interface RolloutHead {
  id: string;
  /** Sesión raíz a la que pertenece. */
  session: string;
  parent: string;
  cwd: string;
  root: boolean;
  /** Rol de un subagente lanzado; las revisiones internas no tienen. */
  agent?: string;
}

interface Rollout {
  file: string;
  at: number;
  sig: string;
  head: RolloutHead;
}

/** Caracteres de cada parte del contexto. */
interface Chars {
  system: number;
  memory: number;
  user: number;
  assistant: number;
  toolUse: number;
  toolResult: number;
}

interface RolloutData {
  used: number;
  limit: number;
  model: string;
  /** El último evento de turno es `task_started`. */
  open: boolean;
  chars: Chars;
  usage?: ContextWindowInfo["codexUsage"];
}

const headCache = new Map<string, RolloutHead>();
const dataCache = new Map<string, { sig: string; data: RolloutData }>();

type Json = Record<string, unknown>;
type RolloutLine = { type?: string; payload?: Json };

function obj(value: unknown): Json | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : undefined;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function parseLine<T>(line: string): T | undefined {
  try {
    return JSON.parse(line) as T;
  } catch {
    return undefined; // Línea a medio escribir de una sesión viva.
  }
}

/** Texto de un rollout; `undefined` si no se puede leer (o es `.zst` y el host no trae zstd). */
function readRollout(file: string): string | undefined {
  try {
    if (!file.endsWith(".zst")) {
      return readFileSync(file, "utf8");
    }
    const unzstd = (zlib as ZstdZlib).zstdDecompressSync;
    return unzstd ? unzstd(readFileSync(file)).toString("utf8") : undefined;
  } catch {
    return undefined;
  }
}

/** Primera línea completa sin leer el fichero entero (salvo `.zst`, que hay que descomprimir). */
function firstLine(file: string): string | undefined {
  if (file.endsWith(".zst")) {
    return readRollout(file)?.split("\n", 1)[0];
  }
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const chunks: Buffer[] = [];
    // `base_instructions` ocupa decenas de KB; 4 MB de tope.
    for (let at = 0; at < 4 << 20; ) {
      const buffer = Buffer.alloc(65536);
      const read = readSync(fd, buffer, 0, buffer.length, at);
      const end = buffer.subarray(0, read).indexOf(10);
      chunks.push(buffer.subarray(0, end < 0 ? read : end));
      if (end >= 0) {
        return Buffer.concat(chunks).toString("utf8");
      }
      if (read === 0) {
        break;
      }
      at += read;
    }
    return undefined; // Cabecera a medio escribir.
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
    }
  }
}

function rolloutHead(file: string): RolloutHead | undefined {
  const hit = headCache.get(file);
  if (hit) {
    return hit;
  }
  const meta = parseLine<RolloutLine>(firstLine(file) ?? "");
  const p = meta?.type === "session_meta" ? meta.payload : undefined;
  if (!p) {
    return undefined;
  }
  const subagent = obj(p.source)?.subagent;
  const spawn = obj(obj(subagent)?.thread_spawn);
  const parent = str(p.parent_thread_id) || str(spawn?.parent_thread_id);
  const id = str(p.id) || str(p.session_id);
  const head: RolloutHead = {
    id,
    session: str(p.session_id) || id,
    parent,
    cwd: str(p.cwd).replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, ""),
    root: !parent && !subagent,
    agent: spawn ? str(spawn.agent_role) || str(spawn.agent_nickname) || undefined : undefined,
  };
  headCache.set(file, head);
  return head;
}

function subdirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** Rollouts del proyecto entre los 200 últimos, el escrito más recientemente primero. */
function projectRollouts(projectRoot: string | undefined): Rollout[] {
  if (!projectRoot) {
    return [];
  }
  const base = path.join(codexHome(), "sessions");
  const out: Rollout[] = [];
  let seen = 0;
  // La carpeta y el nombre llevan la fecha, así que ordenan solos.
  for (const year of subdirs(base).sort().reverse()) {
    for (const month of subdirs(path.join(base, year)).sort().reverse()) {
      for (const day of subdirs(path.join(base, year, month)).sort().reverse()) {
        const dir = path.join(base, year, month, day);
        // El mismo rollout puede estar en `.jsonl` y `.jsonl.zst`: gana el más nuevo.
        const newest = new Map<string, { file: string; at: number; sig: string }>();
        for (const name of names(dir)) {
          if (!name.startsWith("rollout-") || !/\.jsonl(\.zst)?$/.test(name)) {
            continue;
          }
          const file = path.join(dir, name);
          let at: number;
          let sig: string;
          try {
            const st = statSync(file);
            at = st.mtimeMs;
            sig = `${st.mtimeMs}:${st.size}`;
          } catch {
            continue;
          }
          const stem = name.replace(/\.zst$/, "");
          if (at > (newest.get(stem)?.at ?? -1)) {
            newest.set(stem, { file, at, sig });
          }
        }
        for (const stem of [...newest.keys()].sort().reverse()) {
          if (++seen > MAX_ROLLOUTS) {
            return out.sort((a, b) => b.at - a.at);
          }
          const item = newest.get(stem)!;
          const head = rolloutHead(item.file);
          if (head && isSamePath(head.cwd, projectRoot)) {
            out.push({ ...item, head });
          }
        }
      }
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Caracteres de texto de una cadena o lista de bloques; las imágenes no cuentan. */
function textLength(content: unknown): number {
  if (typeof content === "string") {
    return content.length;
  }
  return Array.isArray(content)
    ? content.reduce((n: number, part) => n + str(obj(part)?.text).length, 0)
    : 0;
}

function addItem(chars: Chars, item: Json): void {
  const type = str(item.type);
  if (type === "message") {
    if (item.role === "developer") {
      chars.system += textLength(item.content);
    } else if (item.role === "assistant") {
      chars.assistant += textLength(item.content);
    } else if (Array.isArray(item.content)) {
      for (const part of item.content) {
        const text = str(obj(part)?.text);
        const start = text.trimStart();
        if (start.startsWith("# AGENTS.md") || start.startsWith("<user_instructions>")) {
          chars.memory += text.length;
        } else if (start.startsWith("<environment_context>")) {
          chars.system += text.length;
        } else {
          chars.user += text.length;
        }
      }
    }
  } else if (type === "function_call" || type === "tool_search_call") {
    chars.toolUse += str(item.arguments).length;
  } else if (type === "custom_tool_call") {
    chars.toolUse += str(item.input).length;
  } else if (type.endsWith("_output")) {
    chars.toolResult += textLength(item.output ?? item.content);
  } else if (type === "reasoning") {
    chars.assistant += textLength(item.summary) + textLength(item.content);
  }
}

function parseRollout(text: string): RolloutData {
  const chars: Chars = { system: 0, memory: 0, user: 0, assistant: 0, toolUse: 0, toolResult: 0 };
  const data: RolloutData = { used: 0, limit: 0, model: "", open: false, chars };
  let base: number | undefined;
  for (const line of text.split("\n")) {
    // Filtro barato: el resto de eventos repite contenido y no se parsea.
    if (
      !/"(session_meta|turn_context|response_item|compacted|token_count|task_started|task_complete|turn_aborted)"/.test(
        line
      )
    ) {
      continue;
    }
    const item = parseLine<RolloutLine>(line);
    const payload = obj(item?.payload);
    if (!item || !payload) {
      continue;
    }
    if (item.type === "session_meta") {
      // Solo la primera: es la propia del rollout.
      base ??= str(obj(payload.base_instructions)?.text ?? payload.base_instructions).length;
    } else if (item.type === "turn_context") {
      data.model = str(payload.model).trim() || data.model;
    } else if (item.type === "response_item") {
      addItem(chars, payload);
    } else if (item.type === "compacted") {
      // Lo anterior ya no viaja al modelo: queda el resumen.
      chars.user = chars.assistant = chars.toolUse = chars.toolResult = 0;
      const history = Array.isArray(payload.replacement_history) ? payload.replacement_history : [];
      chars.assistant =
        history.reduce((n: number, entry) => n + textLength(obj(entry)?.content), 0) ||
        str(payload.message).length;
    } else if (item.type === "event_msg") {
      if (payload.type === "task_started") {
        data.open = true;
      } else if (payload.type === "task_complete" || payload.type === "turn_aborted") {
        data.open = false;
      } else if (payload.type === "token_count") {
        const info = obj(payload.info);
        // `info: null` sólo refresca los rate limits: no borra la última medición.
        if (info) {
          // Tras compactar, `used` no cambia hasta el siguiente `token_count` con uso.
          const last = obj(info.last_token_usage);
          const input = num(last?.input_tokens);
          const output = num(last?.output_tokens);
          const used = num(last?.total_tokens) || input + output;
          if (used <= 0) continue;
          data.used = used;
          data.usage = {
            input,
            cached: num(last?.cached_input_tokens),
            output,
            reasoning: num(last?.reasoning_output_tokens),
          };
          // El texto posterior a la medición pertenece a la próxima petición.
          data.chars = { ...chars, system: chars.system + (base ?? 0) };
          data.limit = num(info.model_context_window) || data.limit;
        }
      }
    }
  }
  if (!data.used) chars.system += base ?? 0;
  return data;
}

/** Datos del rollout, cacheados por firma: un fichero solo se relee si cambió. */
function rolloutData(rollout: Rollout): RolloutData {
  const hit = dataCache.get(rollout.file);
  if (hit && hit.sig === rollout.sig) {
    return hit.data;
  }
  // Sin desalojo: cada pasada recorre como mucho 200 ficheros por proyecto.
  const data = parseRollout(readRollout(rollout.file) ?? "");
  dataCache.set(rollout.file, { sig: rollout.sig, data });
  return data;
}

/* -------------------------------- actividad ------------------------------- */

export interface CodexActivity {
  agent: string;
  streaming: boolean;
}

function activityOf(rollouts: Rollout[]): CodexActivity[] {
  const live = new Map<string, boolean>();
  for (const rollout of rollouts) {
    const age = Date.now() - rollout.at;
    const agent = rollout.head.root ? "CODEX" : rollout.head.agent;
    if (age >= ACTIVE_WINDOW_MS || !agent || rollout.file.endsWith(".zst")) {
      continue;
    }
    if (rolloutData(rollout).open) {
      live.set(agent, (live.get(agent) ?? false) || age <= STREAMING_WINDOW_MS);
    }
  }
  return [...live].map(([agent, streaming]) => ({ agent, streaming }));
}

/** Agentes en marcha ahora mismo: la sesión principal (`CODEX`) y los subagentes lanzados. */
export function codexActivity(projectRoot: string | undefined): CodexActivity[] {
  return activityOf(projectRollouts(projectRoot));
}

/* -------------------------------- contexto -------------------------------- */

let contextCache: { key: string; info: ContextWindowInfo } | undefined;

/** Título del hilo: Codex lo guarda aparte, en `session_index.jsonl` (solo se añade). */
function threadTitle(id: string): string | undefined {
  if (!id) {
    return undefined;
  }
  let title: string | undefined;
  for (const line of readText(path.join(codexHome(), "session_index.jsonl")).split("\n")) {
    if (!line.includes(id)) {
      continue;
    }
    const item = parseLine<{ id?: unknown; thread_name?: unknown }>(line);
    if (item?.id === id && typeof item.thread_name === "string" && item.thread_name.trim()) {
      title = item.thread_name.trim();
    }
  }
  return title;
}

function noSession(scannedAt: number): ContextWindowInfo {
  return {
    ok: false,
    error: "Ninguna sesión de Codex de este proyecto tiene una respuesta medida todavía.",
    used: 0,
    limit: 0,
    slices: [],
    scannedAt,
  };
}

/** Firma de caché de un fichero: fecha + tamaño. */
function fileSignature(file: string): string {
  try {
    const st = statSync(file);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return "0:0";
  }
}

/** Partes estimadas (chars/4) que suman `used`; lo no atribuido cae en «Sistema». */
function contextSlices(chars: Chars, used: number): ContextWindowInfo["slices"] {
  const parts = [chars.memory, chars.user, chars.assistant, chars.toolUse, chars.toolResult].map(
    (n) => Math.round(n / 4)
  );
  const rest = used - parts.reduce((a, b) => a + b, 0);
  const [system, memory, user, assistant, toolUse, toolResult] =
    rest >= chars.system / 4
      ? [rest, ...parts]
      : apportion([Math.round(chars.system / 4), ...parts], used);
  return [
    { key: "core/system", label: "Sistema", tokens: system, estimated: true },
    { key: "core/memory", label: "Archivos de memoria", tokens: memory, estimated: true },
    { key: "user", label: "Usuario", tokens: user, estimated: true },
    { key: "assistant", label: "Asistente", tokens: assistant, estimated: true },
    { key: "tool_use", label: "Llamadas a herramientas", tokens: toolUse, estimated: true },
    { key: "tool_result", label: "Resultados de herramientas", tokens: toolResult, estimated: true },
  ].filter((slice) => slice.tokens > 0);
}

/** La sesión en curso: el rollout raíz con medición escrito más recientemente. */
function measuredSession(rollouts: Rollout[]): Rollout | undefined {
  return rollouts.find((r) => r.head.root && rolloutData(r).used > 0);
}

/** Contexto de la sesión más reciente del proyecto con medición; cacheado por firmas. */
export function codexContext(projectRoot: string | undefined): ContextWindowInfo {
  const scannedAt = Date.now();
  const current = measuredSession(projectRollouts(projectRoot));
  if (!current) {
    return noSession(scannedAt);
  }
  const index = fileSignature(path.join(codexHome(), "session_index.jsonl"));
  const key = `${current.file}:${current.sig}|${index}`;
  if (contextCache?.key === key) {
    return contextCache.info;
  }
  const { used, limit, model, chars, usage } = rolloutData(current);
  const info: ContextWindowInfo = {
    ok: true,
    sessionId: current.head.id || undefined,
    title: threadTitle(current.head.id),
    agent: "codex",
    model: model || undefined,
    used,
    limit,
    slices: contextSlices(chars, used),
    codexUsage: usage,
    scannedAt,
  };
  contextCache = { key, info };
  return info;
}

/* --------------------------------- tokens --------------------------------- */

export interface CodexTokens {
  /** Suma del último uso medido de cada rollout del proyecto, subhilos incluidos. */
  total: number;
  /** Último uso medido de la sesión raíz en curso. */
  session: number;
  /** Último uso del subhilo más reciente de cada rol en la sesión en curso. */
  byAgent: Map<string, number>;
}

function tokensOf(rollouts: Rollout[]): CodexTokens {
  const current = measuredSession(rollouts);
  const byAgent = new Map<string, number>();
  let total = 0;
  for (const rollout of rollouts) {
    const { used } = rolloutData(rollout);
    total += used;
    const { agent, session, parent } = rollout.head;
    const id = current?.head.id;
    if (agent && id && (session === id || parent === id) && !byAgent.has(agent)) {
      byAgent.set(agent, used);
    }
  }
  return { total, session: current ? rolloutData(current).used : 0, byAgent };
}

/**
 * Tokens del proyecto de Codex.
 * ponytail: solo mira los 200 rollouts más recientes (MAX_ROLLOUTS).
 */
export function codexTokens(projectRoot: string | undefined): CodexTokens {
  return tokensOf(projectRollouts(projectRoot));
}

/* -------------------------------- escritura ------------------------------- */

/** Lee, aplica y escribe solo si el texto cambia. Un fichero ausente se trata como vacío. */
async function editConfig(
  apply: (text: string) => string,
  file: string = codexConfigFile()
): Promise<void> {
  let text = "";
  try {
    text = await fs.readFile(file, "utf8");
  } catch (err) {
    // Solo «no existe» parte de vacío: con otro error se machacaría el fichero.
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
  }
  const next = apply(text);
  if (next !== text) {
    await writeAtomic(file, next);
  }
}

/** `file` es el config.toml que declara el elemento (global o de proyecto). */
export async function setCodexItem(
  kind: "mcp" | "plugin",
  name: string,
  on: boolean,
  file?: string
): Promise<void> {
  const table = kind === "mcp" ? ["mcp_servers", name] : ["plugins", name];
  await editConfig((text) => {
    if (!findTable(text, table)) {
      throw new Error(
        kind === "mcp"
          ? "Ese servidor MCP no está en la configuración de Codex."
          : "Ese plugin no está en la configuración de Codex."
      );
    }
    return setValue(text, table, "enabled", on);
  }, file);
}

export async function setCodexAutoAccept(on: boolean): Promise<void> {
  await editConfig((text) => setValue(text, [], "approval_policy", on ? "never" : "on-request"));
}

/* ---------------------------- modelos y agentes --------------------------- */

/** `model` del preámbulo de config.toml; "" si no hay. */
export function codexMainModel(): string {
  return getValue(readText(codexConfigFile()), [], "model")?.trim() ?? "";
}

export async function setCodexMainModel(model: string): Promise<void> {
  await editConfig((text) => setValue(text, [], "model", model.trim() || undefined));
}

export async function setCodexAgentModel(file: string, model: string): Promise<void> {
  // En config.toml, `model` es el de la sesión principal, no el de un agente antiguo.
  if (isSamePath(file, codexConfigFile()) || !existsSync(file)) {
    throw new Error("Ese agente no tiene fichero TOML propio.");
  }
  await editConfig((text) => setValue(text, [], "model", model.trim() || undefined), file);
}

export function codexAgentFile(
  scope: "project" | "global",
  name: string,
  projectRoot: string | undefined
): string {
  if (scope === "project" && !projectRoot) {
    throw new Error("No hay un proyecto abierto.");
  }
  const base = scope === "project"
    ? projectCodexDirs(projectRoot).find((dir) => existsSync(dir)) ?? path.join(projectRoot!, ".codex")
    : codexHome();
  return path.join(base, "agents", `${name}.toml`);
}

export async function createCodexAgent(
  scope: "project" | "global",
  name: string,
  projectRoot: string | undefined
): Promise<string> {
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) {
    throw new Error("Usa minúsculas, dígitos, guion y guion bajo (sin espacios ni puntos).");
  }
  const file = codexAgentFile(scope, name, projectRoot);
  const taken = [
    ...readAgentFiles(path.dirname(file), scope),
    ...(scope === "global" ? readConfigAgents(readText(codexConfigFile()), "") : []),
  ];
  if (existsSync(file) || taken.some((a) => a.name === name)) {
    throw new Error(`Ya existe un agente "${name}" en ese scope.`);
  }
  await writeAtomic(
    file,
    [
      `name = "${name}"`,
      'description = "Describe cuándo debe usarse este agente."',
      'developer_instructions = """',
      `Eres el agente ${name}. Describe aquí su cometido, sus límites y qué debe entregar.`,
      '"""',
      "",
    ].join("\n")
  );
  return file;
}
