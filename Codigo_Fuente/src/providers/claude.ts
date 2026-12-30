import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
  type Dirent,
} from "fs";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { applyEdits, FormattingOptions, modify, parse as parseJsonc, ParseError } from "jsonc-parser";
import { parseAgentFile, serializeAgentFile } from "../agents/parser";
import { isSamePath } from "../agents/paths";
import { writeAtomic } from "../agents/store";
import type { RegistryModel } from "../agents/config";
import type { AgentFrontmatter } from "../agents/types";
import type { ValidationIssue } from "../agents/validate";
import type { ModelEntry } from "../panels/assignPanel";
import type { SessionGroup } from "../panels/sessionsPanel";
import type { ExplorerAgent, ExplorerCatalogItem } from "../panels/explorerPanel";
import type { ContextWindowInfo } from "../stats/contextWindow";

export type ClaudeScope = "project" | "global";

export interface ClaudeExplorer {
  agents: { project: ExplorerAgent[]; global: ExplorerAgent[]; builtin: ExplorerAgent[] };
  mcp: ExplorerCatalogItem[];
  skills: ExplorerCatalogItem[];
  plugins: ExplorerCatalogItem[];
  autoAccept: boolean;
  /** Agentes en marcha ahora mismo (la sesión principal se llama `CLAUDE`). */
  activity: ClaudeActivity[];
  /** Tokens del proyecto: histórico, última sesión y subagentes. */
  tokens: ClaudeTokens;
}

type JsonObject = Record<string, unknown>;

const FMT: FormattingOptions = { insertSpaces: true, tabSize: 2 };

function asObject(value: unknown): JsonObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

/* --------------------------------- rutas --------------------------------- */

export function claudeHome(): string {
  const dir = process.env.CLAUDE_CONFIG_DIR?.trim();
  return dir ? path.normalize(dir) : path.join(os.homedir(), ".claude");
}

/** Estado global de la app. Con CLAUDE_CONFIG_DIR, Claude mueve también `.claude.json` ahí. */
export function globalStateFile(): string {
  const dir = process.env.CLAUDE_CONFIG_DIR?.trim();
  return dir ? path.join(path.normalize(dir), ".claude.json") : path.join(os.homedir(), ".claude.json");
}

function settingsFile(): string {
  return path.join(claudeHome(), "settings.json");
}

function installedPluginsFile(): string {
  return path.join(claudeHome(), "plugins", "installed_plugins.json");
}

function projectAgentsDir(root: string): string {
  return path.join(root, ".claude", "agents");
}

function projectSkillsDir(root: string): string {
  return path.join(root, ".claude", "skills");
}

function projectMcpFile(root: string): string {
  return path.join(root, ".mcp.json");
}

function projectLocalSettingsFile(root: string): string {
  return path.join(root, ".claude", "settings.local.json");
}

export function claudeAgentFile(
  name: string,
  scope: ClaudeScope,
  projectRoot: string | undefined
): string | undefined {
  if (scope === "project") {
    return projectRoot ? path.join(projectAgentsDir(projectRoot), `${name}.md`) : undefined;
  }
  return path.join(claudeHome(), "agents", `${name}.md`);
}

export function claudeInstructionsFile(scope: ClaudeScope, projectRoot: string | undefined): string {
  if (scope === "global") {
    return path.join(claudeHome(), "CLAUDE.md");
  }
  if (!projectRoot) {
    throw new Error("No hay un proyecto abierto.");
  }
  const claudeMd = path.join(projectRoot, "CLAUDE.md");
  if (existsSync(claudeMd)) {
    return claudeMd;
  }
  // Sin CLAUDE.md, Claude carga el AGENTS.md del proyecto.
  const agentsMd = path.join(projectRoot, "AGENTS.md");
  return existsSync(agentsMd) ? agentsMd : claudeMd;
}

/* --------------------------------- lectura -------------------------------- */

/** JSON de configuración; un fichero ausente o roto se trata como vacío. */
function readJson(file: string): JsonObject | undefined {
  try {
    const errors: ParseError[] = [];
    const parsed = parseJsonc(readFileSync(file, "utf8"), errors, { allowTrailingComma: true });
    return errors.length === 0 ? asObject(parsed) : undefined;
  } catch {
    return undefined;
  }
}

/** Nombre de color de Claude → hex (paleta Alfred): el webview solo pinta hex. */
const CLAUDE_COLOR_HEX: Record<string, string> = {
  red: "#ff5c5c",
  blue: "#4a9eff",
  green: "#23d18b",
  yellow: "#ffd23f",
  purple: "#a970ff",
  orange: "#ff9a3c",
  pink: "#ff2d95",
  cyan: "#00e5ff",
};

function readAgents(dir: string, scope: ClaudeScope): ExplorerAgent[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: ExplorerAgent[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) {
      continue;
    }
    const file = path.join(dir, entry.name);
    try {
      const { frontmatter } = parseAgentFile(readFileSync(file, "utf8"));
      out.push({
        name: entry.name.slice(0, -3),
        mode: "subagent",
        scope,
        description: frontmatter.description,
        model: frontmatter.model,
        color:
          typeof frontmatter.color === "string"
            ? (CLAUDE_COLOR_HEX[frontmatter.color.trim().toLowerCase()] ?? frontmatter.color)
            : frontmatter.color,
        filePath: file,
        working: false,
        streaming: false,
        tokens: 0,
        // Sin transcript propio conocido: los rellena claudeTokens cuando lo haya.
        tokensTotal: 0,
        tokensSession: 0,
        workMs: 0,
        cost: 0,
      });
    } catch {
      // Frontmatter ilegible: se omite ese agente y la lista sigue.
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function readSkills(dir: string, scope: ClaudeScope): ExplorerCatalogItem[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: ExplorerCatalogItem[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const file = path.join(dir, entry.name, "SKILL.md");
    try {
      const { frontmatter } = parseAgentFile(readFileSync(file, "utf8"));
      out.push({
        name: entry.name,
        scope,
        // Claude no documenta forma de desactivar una skill: solo se muestra.
        enabled: true,
        toggleable: false,
        detail: frontmatter.description,
        filePath: file,
      });
    } catch {
      // Sin SKILL.md o con frontmatter ilegible: no es una skill utilizable.
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function mcpDetail(entry: JsonObject): string | undefined {
  if (typeof entry.command === "string" && entry.command.trim()) {
    return entry.command;
  }
  return typeof entry.type === "string" || typeof entry.url === "string" ? "http" : undefined;
}

/** Servidores `name → entrada` de un mapa `mcpServers`; las entradas que no son objeto se omiten. */
function mcpEntries(servers: unknown): Array<{ name: string; entry: JsonObject }> {
  const map = asObject(servers);
  if (!map) {
    return [];
  }
  return Object.entries(map)
    .map(([name, entry]) => ({ name, entry: asObject(entry) }))
    .filter((item): item is { name: string; entry: JsonObject } => item.entry !== undefined);
}

function readMcpFile(file: string): Array<{ name: string; entry: JsonObject }> {
  return mcpEntries(readJson(file)?.mcpServers);
}

/**
 * Estados de `~/.claude.json` de este proyecto. La misma carpeta puede estar anotada
 * varias veces cambiando la caja de la unidad; se casan todas con `isSamePath`.
 */
function projectStates(projectRoot: string): JsonObject[] {
  const projects = asObject(readJson(globalStateFile())?.projects);
  if (!projects) {
    return [];
  }
  return Object.entries(projects)
    .filter(([dir]) => isSamePath(dir, projectRoot))
    .map(([, state]) => asObject(state))
    .filter((state): state is JsonObject => state !== undefined);
}

function readMcp(projectRoot: string | undefined): ExplorerCatalogItem[] {
  const out: ExplorerCatalogItem[] = [];
  const globalFile = globalStateFile();
  const states = projectRoot ? projectStates(projectRoot) : [];
  const disabled = new Set<string>();
  for (const state of states) {
    const names = state.disabledMcpServers;
    if (Array.isArray(names)) {
      for (const name of names) {
        if (typeof name === "string") {
          disabled.add(name);
        }
      }
    }
  }
  for (const { name, entry } of readMcpFile(globalFile)) {
    out.push({
      name,
      scope: "global",
      enabled: !disabled.has(name),
      detail: mcpDetail(entry),
      filePath: globalFile,
      // No hay interruptor en settings: se pide `/mcp disable|enable` a la sesión y el
      // CLI lo persiste por proyecto. ~/.claude.json no se escribe a mano (guarda la cuenta).
      toggleable: true,
    });
  }
  if (!projectRoot) {
    return out;
  }
  // Locales del proyecto: también en ~/.claude.json (`projects[<ruta>].mcpServers`). Con
  // varias claves para la misma carpeta se juntan por nombre; gana la última.
  const local = new Map<string, JsonObject>();
  for (const state of states) {
    for (const { name, entry } of mcpEntries(state.mcpServers)) {
      local.set(name, entry);
    }
  }
  for (const [name, entry] of local) {
    out.push({
      name,
      scope: "project",
      enabled: !disabled.has(name),
      detail: mcpDetail(entry),
      filePath: globalFile,
      // Igual que los de usuario: se alternan desde la sesión, no escribiendo el fichero.
      toggleable: true,
    });
  }
  // Compartidos: `<raíz>/.mcp.json`, aprobados desde settings.local.json (sí se escribe).
  const file = projectMcpFile(projectRoot);
  const disabledJson = readJson(projectLocalSettingsFile(projectRoot))?.disabledMcpjsonServers;
  const disabledNames = Array.isArray(disabledJson)
    ? disabledJson.filter((n) => typeof n === "string")
    : [];
  for (const { name, entry } of readMcpFile(file)) {
    out.push({
      name,
      scope: "project",
      enabled: !disabledNames.includes(name),
      detail: mcpDetail(entry),
      filePath: file,
    });
  }
  return out;
}

function readPlugins(settings: JsonObject | undefined): ExplorerCatalogItem[] {
  const installed = asObject(readJson(installedPluginsFile())?.plugins);
  if (!installed) {
    return [];
  }
  const enabledMap = asObject(settings?.enabledPlugins) ?? {};
  return Object.keys(installed)
    .map((name) => {
      const installs = installed[name];
      const first = Array.isArray(installs) ? asObject(installs[0]) : undefined;
      return {
        name,
        scope: "global" as const,
        enabled: enabledMap[name] === true,
        detail: typeof first?.version === "string" ? first.version : undefined,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** `permissions.defaultMode` de settings.json, sin interpretar. */
export function claudePermissionMode(): string | undefined {
  const mode = asObject(readJson(settingsFile())?.permissions)?.defaultMode;
  return typeof mode === "string" ? mode : undefined;
}

export function claudeExplorer(projectRoot: string | undefined): ClaudeExplorer {
  const settings = readJson(settingsFile());
  const defaultMode = claudePermissionMode();
  const tokens = claudeTokens(projectRoot);
  const activity = claudeActivity(projectRoot);
  const withActivity = (agents: ExplorerAgent[]): ExplorerAgent[] =>
    agents.map((agent) => {
      const live = activity.find((a) => a.agent === agent.name);
      // Cada fila lleva lo suyo: la sesión principal el histórico del proyecto, un subagente
      // el de su último transcript. Sin dato, 0 (el panel pinta «—»).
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
  return {
    agents: {
      project: projectRoot ? withActivity(readAgents(projectAgentsDir(projectRoot), "project")) : [],
      global: withActivity(readAgents(path.join(claudeHome(), "agents"), "global")),
      // Claude no publica agentes integrados: la única fila es la sesión principal.
      builtin: withActivity([
        {
          name: "CLAUDE",
          mode: "builtin",
          scope: "builtin",
          filePath: claudeInstructionsFile(projectRoot ? "project" : "global", projectRoot),
          working: false,
          streaming: false,
          tokens: 0,
          tokensTotal: 0,
          tokensSession: 0,
          workMs: 0,
          cost: 0,
        },
      ]),
    },
    mcp: readMcp(projectRoot),
    skills: [
      ...readSkills(path.join(claudeHome(), "skills"), "global"),
      ...(projectRoot ? readSkills(projectSkillsDir(projectRoot), "project") : []),
    ],
    plugins: readPlugins(settings),
    // `auto` es el modo automático del CLI; `bypassPermissions`, aceptar sin ningún filtro.
    // `acceptEdits` solo acepta ediciones: no es "aceptar todo".
    autoAccept: defaultMode === "auto" || defaultMode === "bypassPermissions",
    activity,
    tokens,
  };
}

/* --------------------------------- modelos -------------------------------- */

/** Sufijo de ventana (`[1m]`): no forma parte del nombre, pero decide el límite. */
const MODEL_SUFFIX = /\[[^\]]*\]$/;

/** Alias oficiales de Claude, en el orden del selector del CLI. */
const CLAUDE_ALIASES = ["fable", "opus", "sonnet", "haiku", "opusplan"] as const;

/** Variable de modelo en el `env` del fichero (sin caer al entorno). */
function fileEnvModel(settings: JsonObject | undefined, name: string): string {
  const fromFile = asObject(settings?.env)?.[name];
  return typeof fromFile === "string" ? fromFile.trim() : "";
}

/** Variable de modelo: manda el `env` de settings.json y, si falta, el entorno. */
function envModel(settings: JsonObject | undefined, name: string): string {
  const fromFile = fileEnvModel(settings, name);
  if (fromFile) {
    return fromFile;
  }
  const fromProcess = process.env[name];
  return typeof fromProcess === "string" ? fromProcess.trim() : "";
}

/** Modelo con el que arrancan las sesiones nuevas: `ANTHROPIC_MODEL` tapa a `settings.model`. */
function effectiveModel(settings: JsonObject | undefined): string {
  const fromEnv = envModel(settings, "ANTHROPIC_MODEL");
  if (fromEnv) {
    return fromEnv;
  }
  const configured = settings?.model;
  if (typeof configured === "string" && configured.trim()) {
    return configured.trim();
  }
  return envModel(settings, "ANTHROPIC_DEFAULT_MODEL");
}

/** Carpeta de sesiones del proyecto: la ruta con todo lo no alfanumérico en `-`. */
export function projectSessionsDir(root: string): string | undefined {
  const base = path.join(claudeHome(), "projects");
  const slug = root.replace(/[^a-zA-Z0-9]/g, "-").toLowerCase();
  try {
    // La caja del slug cambia entre versiones de Claude: se compara sin distinguirla.
    const name = readdirSync(base).find((entry) => entry.toLowerCase() === slug);
    return name ? path.join(base, name) : undefined;
  } catch {
    return undefined;
  }
}

/** Los `.jsonl` de la carpeta, del más reciente al más viejo; `limit` corta la lista. */
export function sessionFiles(dir: string, limit?: number): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: Array<{ file: string; at: number }> = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".jsonl")) {
      continue;
    }
    const file = path.join(dir, entry.name);
    try {
      files.push({ file, at: statSync(file).mtimeMs });
    } catch {
      // Sesión borrada entre el listado y el stat.
    }
  }
  return files
    .sort((a, b) => b.at - a.at)
    .slice(0, limit ?? files.length)
    .map((item) => item.file);
}

/* -------------------------------- contexto -------------------------------- */

let contextCache: { key: string; info: ContextWindowInfo } | undefined;
/** Ficheros de memoria, agentes y skills de la última lectura: su firma entra en la clave de caché. */
let sourceFiles: string[] = [];

type ClaudeLine = {
  type?: string;
  isCompactSummary?: boolean;
  message?: { model?: unknown; usage?: Record<string, unknown>; content?: unknown };
};

function strLen(value: unknown): number {
  return typeof value === "string" ? value.length : 0;
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Caracteres del contenido de un mensaje, por tipo de bloque. */
interface MsgChars {
  user: number;
  assistant: number;
  toolUse: number;
  toolResult: number;
}

function blockChars(content: unknown, role: string | undefined): MsgChars {
  const out: MsgChars = { user: 0, assistant: 0, toolUse: 0, toolResult: 0 };
  // El texto de un mensaje `user` es del usuario; el de un `assistant`, del asistente.
  const own: "user" | "assistant" = role === "assistant" ? "assistant" : "user";
  if (typeof content === "string") {
    out[own] += content.length;
    return out;
  }
  if (!Array.isArray(content)) {
    return out;
  }
  for (const part of content as Array<Record<string, unknown>>) {
    if (part?.type === "text" && typeof part.text === "string") {
      out[own] += part.text.length;
    } else if (part?.type === "thinking" && typeof part.thinking === "string") {
      out.assistant += part.thinking.length;
    } else if (part?.type === "tool_use") {
      out.toolUse += JSON.stringify(part.input ?? "").length;
    } else if (part?.type === "tool_result") {
      const c = part.content;
      out.toolResult += typeof c === "string" ? c.length : c === undefined ? 0 : JSON.stringify(c).length;
    }
  }
  return out;
}

/** Reparte `total` (entero) en proporción a `weights` por resto mayor: la suma es exactamente `total`. */
export function apportion(weights: number[], total: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (total <= 0 || sum <= 0) {
    return weights.map(() => 0);
  }
  const exact = weights.map((w) => (w * total) / sum);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length, left--) {
    out[order[k].i]++;
  }
  return out;
}

/* Partes fijas del prompt (estimadas): ficheros de memoria, agentes y skills. */

const MEMORY_MAX_DEPTH = 3;
const MEMORY_MAX_FILES = 20;

/** Rutas `@ruta` de un Markdown (sin bloques ni código en línea); las que no existen se descartan luego. */
function memoryImports(text: string, from: string): string[] {
  const clean = text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ");
  const out: string[] = [];
  for (const m of clean.matchAll(/(?:^|\s)@(\S+)/g)) {
    const raw = m[1].replace(/[.,;:!?)\]]+$/, "");
    out.push(
      raw.startsWith("~/") ? path.join(os.homedir(), raw.slice(2)) : path.resolve(path.dirname(from), raw)
    );
  }
  return out;
}

/** Ficheros de memoria que Claude carga más sus importaciones por `@` (profundidad 3, sin ciclos). */
function memoryFiles(projectRoot: string | undefined): Array<{ file: string; chars: number }> {
  const roots = [path.join(claudeHome(), "CLAUDE.md")];
  if (projectRoot) {
    roots.push(
      path.join(projectRoot, "CLAUDE.md"),
      path.join(projectRoot, ".claude", "CLAUDE.md"),
      path.join(projectRoot, "CLAUDE.local.md")
    );
  }
  const seen = new Set<string>();
  const out: Array<{ file: string; chars: number }> = [];
  const visit = (file: string, depth: number): void => {
    const id = path.normalize(file).toLowerCase();
    if (seen.has(id) || out.length >= MEMORY_MAX_FILES) {
      return;
    }
    seen.add(id);
    let text: string;
    try {
      const st = statSync(file);
      // Tope de 1 MB: solo se cuentan caracteres y se relee en cada cambio de sesión.
      if (!st.isFile() || st.size > 1_000_000) {
        return;
      }
      text = readFileSync(file, "utf8");
    } catch {
      return; // Ausente o ilegible: no cuenta.
    }
    out.push({ file, chars: text.length });
    if (depth < MEMORY_MAX_DEPTH) {
      for (const target of memoryImports(text, file)) {
        visit(target, depth + 1);
      }
    }
  };
  for (const file of roots) {
    visit(file, 0);
  }
  return out;
}

/** Chars de `name` + `description` de agentes y skills (los que lista el Explorador; sin plugins). */
function catalogChars(projectRoot: string | undefined): {
  agents: number;
  skills: number;
  files: string[];
} {
  const agents = [
    ...(projectRoot ? readAgents(projectAgentsDir(projectRoot), "project") : []),
    ...readAgents(path.join(claudeHome(), "agents"), "global"),
  ];
  const skills = [
    ...readSkills(path.join(claudeHome(), "skills"), "global"),
    ...(projectRoot ? readSkills(projectSkillsDir(projectRoot), "project") : []),
  ];
  return {
    // El frontmatter puede traer escalares no string (`description: 2026`): cuentan 0.
    agents: agents.reduce((n, a) => n + strLen(a.name) + strLen(a.description), 0),
    skills: skills.reduce((n, s) => n + strLen(s.name) + strLen(s.detail), 0),
    files: [...agents.map((a) => a.filePath), ...skills.map((s) => s.filePath)].filter((f): f is string => !!f),
  };
}

/** Quita las etiquetas XML con su contenido: los comandos locales no son parte del mensaje. */
export function plainText(text: string): string {
  return text
    .replace(/<[^>]*>[\s\S]*?<\/[^>]*>/g, " ")
    .replace(/<\/?[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Primer mensaje de usuario que no sea un comando local, en 60 caracteres. */
function sessionTitle(content: unknown): string | undefined {
  const raw = Array.isArray(content)
    ? (content.find((part) => (part as { type?: unknown })?.type === "text") as
        | { text?: unknown }
        | undefined)?.text
    : content;
  const text = typeof raw === "string" ? plainText(raw) : "";
  return text ? text.slice(0, 60) : undefined;
}

/**
 * Familia y versión (`mayor * 100 + menor`) de un id de Claude, también dentro de uno de
 * Bedrock (`us.anthropic.claude-opus-5-5-v1:0`). La menor tiene 1-2 dígitos: una fecha
 * (`claude-opus-4-5-20251101`) no cuenta como menor.
 */
function claudeVersion(model: string): { family: string; version: number } | undefined {
  const match = /claude-(fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2})(?!\d))?/i.exec(model);
  return match
    ? { family: match[1].toLowerCase(), version: Number(match[2]) * 100 + Number(match[3] ?? 0) }
    : undefined;
}

/**
 * Ventana del modelo. `message.model` llega sin sufijo (`deepseek-flash`), así que si coincide
 * con el configurado se usa el configurado (`deepseek-flash[1m]`): el sufijo manda. Sin él,
 * traen 1M Fable, Mythos, Opus y Sonnet desde 4.6 y Haiku desde 5; lo demás, 200k.
 */
function contextLimit(model: string): number {
  // shortcut: regla por familia y versión, no catálogo; una familia nueva cae en 200k hasta
  // que se añada aquí.
  const configured = effectiveModel(readJson(settingsFile()));
  const name = configured.replace(MODEL_SUFFIX, "").toLowerCase() === model.toLowerCase()
    ? configured
    : model;
  const v = claudeVersion(name);
  const million =
    MODEL_SUFFIX.test(name) ||
    v?.family === "fable" ||
    v?.family === "mythos" ||
    ((v?.family === "opus" || v?.family === "sonnet") && v.version >= 406) ||
    (v?.family === "haiku" && v.version >= 500);
  return million ? 1_000_000 : 200_000;
}

/** Último assistant con uso real y primer mensaje del usuario; `undefined` si no hay medición. */
function readContext(
  file: string,
  sessionId: string,
  scannedAt: number,
  projectRoot: string | undefined
): ContextWindowInfo | undefined {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  // Los comandos locales (`<synthetic>`) llegan con todo a cero: no pisan la última medición.
  // Tras compactar, `used` sigue siendo el de antes hasta la siguiente respuesta medida.
  let used = 0;
  let model = "";
  let title: string | undefined;
  // Todo son estimaciones chars/4 sobre el texto guardado. Sistema = total de la primera
  // respuesta medida (system prompt, herramientas, memoria, agentes, skills): de ahí se restan
  // las estimaciones de memoria, agentes y skills y el resto queda en «Sistema». Los esquemas
  // de MCP/herramientas no se persisten, así que también caen en «Sistema».
  // Mensajes: caracteres de los bloques desde el último resumen.
  let system = 0;
  const chars: MsgChars = { user: 0, assistant: 0, toolUse: 0, toolResult: 0 };
  for (const line of text.split("\n")) {
    if (!line.includes('"type":"assistant"') && !line.includes('"type":"user"')) {
      continue;
    }
    let item: ClaudeLine;
    try {
      item = JSON.parse(line) as ClaudeLine;
    } catch {
      continue; // Línea a medio escribir de una sesión viva.
    }
    if (item.isCompactSummary) {
      chars.user = chars.assistant = chars.toolUse = chars.toolResult = 0;
    }
    const block = blockChars(item.message?.content, item.type);
    chars.user += block.user;
    chars.assistant += block.assistant;
    chars.toolUse += block.toolUse;
    chars.toolResult += block.toolResult;
    if (item.type === "assistant") {
      const usage = item.message?.usage;
      if (usage) {
        const total = usageTotal(usage);
        if (total > 0) {
          used = total;
          system ||= total;
          model = typeof item.message?.model === "string" ? item.message.model.trim() : "";
        }
      }
      continue;
    }
    if (item.type === "user" && !title) {
      title = sessionTitle(item.message?.content);
    }
  }
  if (used <= 0) {
    return undefined;
  }
  system = Math.min(system, used);
  const rest = used - system;
  const memory = memoryFiles(projectRoot).reduce((n, f) => n + f.chars, 0) / 4;
  const catalog = catalogChars(projectRoot);
  const agents = catalog.agents / 4;
  const skills = catalog.skills / 4;
  // Si las tres estimaciones no caben en el bloque fijo, `apportion` las escala juntas.
  const [sysMemory, sysAgents, sysSkills, sysRest] = apportion(
    [memory, agents, skills, Math.max(0, system - memory - agents - skills)],
    system
  );
  // Sin ningún texto medido, los mensajes se atribuyen al asistente para que la suma cuadre.
  const weights = [chars.user, chars.assistant, chars.toolUse, chars.toolResult];
  const [user, assistant, toolUse, toolResult] = apportion(
    weights.some((w) => w > 0) ? weights : [0, 1, 0, 0],
    rest
  );
  const slices: ContextWindowInfo["slices"] = [
    { key: "core/system", label: "Sistema", tokens: sysRest, estimated: true },
    { key: "core/memory", label: "Archivos de memoria", tokens: sysMemory, estimated: true },
    { key: "core/agents", label: "Agentes", tokens: sysAgents, estimated: true },
    { key: "core/skills", label: "Skills", tokens: sysSkills, estimated: true },
    { key: "user", label: "Usuario", tokens: user, estimated: true },
    { key: "assistant", label: "Asistente", tokens: assistant, estimated: true },
    { key: "tool_use", label: "Llamadas a herramientas", tokens: toolUse, estimated: true },
    { key: "tool_result", label: "Resultados de herramientas", tokens: toolResult, estimated: true },
  ].filter((slice) => slice.tokens > 0);
  return {
    ok: true,
    sessionId,
    title,
    agent: "claude",
    model: model || undefined,
    used,
    limit: contextLimit(model),
    slices,
    scannedAt,
  };
}

function noSession(scannedAt: number): ContextWindowInfo {
  return {
    ok: false,
    error: "Ninguna sesión de Claude de este proyecto tiene una respuesta medida todavía.",
    used: 0,
    limit: 0,
    slices: [],
    scannedAt,
  };
}

/** Firma de caché de un fichero: ruta + fecha + tamaño. */
function fileSignature(file: string): string {
  try {
    const st = statSync(file);
    return `${file}:${st.mtimeMs}:${st.size}`;
  } catch {
    return `${file}:0:0`;
  }
}

/** Contexto de la sesión más reciente del proyecto que tenga medición; cacheado por firmas. */
export function claudeContext(projectRoot: string | undefined): ContextWindowInfo {
  const scannedAt = Date.now();
  const dir = projectRoot ? projectSessionsDir(projectRoot) : undefined;
  const files = dir ? sessionFiles(dir, 5) : [];
  if (files.length === 0) {
    return noSession(scannedAt);
  }
  // Además de settings y sesiones: lo leído la vez anterior y las carpetas de agentes y skills
  // (altas y bajas). Solo stats de ficheros: el sondeo no relee contenido.
  const signature = (): string =>
    [
      settingsFile(),
      ...files,
      ...new Set([
        path.join(claudeHome(), "CLAUDE.md"),
        path.join(claudeHome(), "agents"),
        path.join(claudeHome(), "skills"),
        ...(projectRoot
          ? [
              path.join(projectRoot, "CLAUDE.md"),
              path.join(projectRoot, ".claude", "CLAUDE.md"),
              path.join(projectRoot, "CLAUDE.local.md"),
              projectAgentsDir(projectRoot),
              projectSkillsDir(projectRoot),
            ]
          : []),
        ...sourceFiles,
      ]),
    ]
      .map(fileSignature)
      .join("|");
  if (contextCache?.key === signature()) {
    return contextCache.info;
  }
  sourceFiles = [...memoryFiles(projectRoot).map((f) => f.file), ...catalogChars(projectRoot).files];
  let info = noSession(scannedAt);
  for (const file of files) {
    const measured = readContext(file, path.basename(file, ".jsonl"), scannedAt, projectRoot);
    if (measured) {
      info = measured;
      break;
    }
  }
  contextCache = { key: signature(), info };
  return info;
}

/* --------------------------------- tokens --------------------------------- */

export interface ClaudeTokens {
  /** Histórico del proyecto: suma de todos los transcripts de sesión de su carpeta. */
  total: number;
  /** La sesión más reciente del proyecto. */
  session: number;
  /** Tokens del último transcript de cada subagente, por nombre de agente. */
  byAgent: Map<string, number>;
}

/** Tokens por transcript, cacheados por firma: un fichero solo se relee si cambió. */
const transcriptCache = new Map<string, { sig: string; tokens: number }>();

/** Uso medido de un mensaje: la misma cuenta que la ventana de contexto. */
function usageTotal(usage: Record<string, unknown> | undefined): number {
  return (
    num(usage?.input_tokens) +
    num(usage?.cache_read_input_tokens) +
    num(usage?.cache_creation_input_tokens)
  );
}

/** Suma del uso de los assistant de un transcript; 0 si no se puede leer. */
function transcriptTokens(file: string): number {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return 0;
  }
  let total = 0;
  for (const line of text.split("\n")) {
    // Filtro barato: el uso solo viaja en las líneas del assistant.
    if (!line.includes('"usage"')) {
      continue;
    }
    let item: ClaudeLine;
    try {
      item = JSON.parse(line) as ClaudeLine;
    } catch {
      continue; // Línea a medio escribir de una sesión viva.
    }
    if (item.type === "assistant") {
      total += usageTotal(item.message?.usage);
    }
  }
  return total;
}

function cachedTranscriptTokens(file: string): number {
  const sig = fileSignature(file);
  const hit = transcriptCache.get(file);
  if (hit && hit.sig === sig) {
    return hit.tokens;
  }
  const tokens = transcriptTokens(file);
  // Sin desalojo a propósito: `claudeTokens` recorre TODOS los transcripts del proyecto en
  // cada pasada, así que cualquier tope por debajo de ese número relee los desalojados en
  // cada sondeo (medido con 500 ficheros y tope 400: 501 lecturas por pasada).
  transcriptCache.set(file, { sig, tokens });
  return tokens;
}

/** Fecha de modificación del fichero; 0 si no se puede leer. */
function fileTime(file: string): number {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

/** El transcript más nuevo de cada subagente de una sesión, por nombre de agente. */
function subagentTokens(sessionDir: string): Map<string, number> {
  const dir = path.join(sessionDir, "subagents");
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return new Map(); // Sesión sin subagentes.
  }
  const newest = new Map<string, { at: number; tokens: number }>();
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".jsonl")) {
      continue;
    }
    const stem = entry.name.slice(0, -".jsonl".length);
    // El meta es el que dice a qué agente pertenece el transcript.
    const agent = readJson(path.join(dir, `${stem}.meta.json`))?.agentType;
    if (typeof agent !== "string" || !agent.trim()) {
      continue;
    }
    const file = path.join(dir, entry.name);
    const at = fileTime(file);
    const prev = newest.get(agent);
    if (prev && prev.at >= at) {
      continue;
    }
    // Solo se leen los transcripts que ganan: uno por agente.
    newest.set(agent, { at, tokens: cachedTranscriptTokens(file) });
  }
  return new Map([...newest].map(([agent, item]) => [agent, item.tokens]));
}

/**
 * Tokens del proyecto de Claude: el histórico, el de su sesión más reciente y el último
 * transcript de cada subagente. Cacheado por firma de fichero.
 */
export function claudeTokens(projectRoot: string | undefined): ClaudeTokens {
  const dir = projectRoot ? projectSessionsDir(projectRoot) : undefined;
  // shortcut: el histórico suma los transcripts de sesión (raíz de la carpeta), no los de
  // subagente: sumarlos costaría releer una veintena de ficheros por sesión en cada sondeo.
  const files = dir ? sessionFiles(dir) : [];
  let total = 0;
  for (const file of files) {
    total += cachedTranscriptTokens(file);
  }
  return {
    total,
    session: files.length > 0 ? cachedTranscriptTokens(files[0]) : 0,
    byAgent:
      dir && files.length > 0
        ? subagentTokens(path.join(dir, path.basename(files[0], ".jsonl")))
        : new Map(),
  };
}

/* ------------------------------ sesiones vivas ----------------------------- */

export interface ClaudeLiveSession {
  pid: number;
  sessionId: string;
  cwd: string;
  kind?: string;
  name?: string;
  status?: string;
  startedAt?: number;
}

/** `kill(pid, 0)` no mata: solo pregunta. `EPERM` significa que existe, pero es de otro usuario. */
function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Sesiones de Claude vivas (proceso existente) para este proyecto, la más reciente primero.
 * Sin carpeta abierta no hay proyecto con el que casar: lista vacía.
 */
export function claudeLiveSessions(projectRoot: string | undefined): ClaudeLiveSession[] {
  if (!projectRoot) {
    return [];
  }
  const dir = path.join(claudeHome(), "sessions");
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: ClaudeLiveSession[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".json")) {
      continue;
    }
    let item: JsonObject | undefined;
    try {
      item = asObject(JSON.parse(readFileSync(path.join(dir, entry.name), "utf8")));
    } catch {
      continue; // Fichero a medio escribir o de otra versión.
    }
    const pid = item?.pid;
    const sessionId = item?.sessionId;
    const cwd = item?.cwd;
    if (typeof pid !== "number" || typeof sessionId !== "string" || typeof cwd !== "string") {
      continue;
    }
    if (!pidAlive(pid) || !isSamePath(cwd, projectRoot)) {
      continue;
    }
    out.push({
      pid,
      sessionId,
      cwd,
      kind: typeof item?.kind === "string" ? item.kind : undefined,
      name: typeof item?.name === "string" ? item.name : undefined,
      status: typeof item?.status === "string" ? item.status : undefined,
      startedAt: typeof item?.startedAt === "number" ? item.startedAt : undefined,
    });
  }
  // Una sesión en segundo plano no tiene terminal: si hay interactivas, mandan ellas.
  const interactive = out.filter((session) => session.kind !== "bg");
  return (interactive.length > 0 ? interactive : out).sort(
    (a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0)
  );
}

export interface ClaudeActivity {
  agent: string;
  streaming: boolean;
}

/** Un transcript tocado en los últimos 3 s se considera generando (no dentro de una tool). */
const STREAMING_WINDOW_MS = 3000;

function writtenRecently(file: string): boolean {
  try {
    return Date.now() - statSync(file).mtimeMs <= STREAMING_WINDOW_MS;
  } catch {
    return false;
  }
}

/**
 * Agentes en marcha ahora mismo: la sesión principal (`CLAUDE`) si su registro está
 * `busy`/`waiting`, y los subagentes con meta sin `finished`. El CLI escribe ese meta al
 * lanzarlos, así que su ausencia marca la ejecución.
 */
export function claudeActivity(projectRoot: string | undefined): ClaudeActivity[] {
  const dir = projectRoot ? projectSessionsDir(projectRoot) : undefined;
  if (!dir) {
    return [];
  }
  const live = new Map<string, boolean>();
  const add = (agent: string, streaming: boolean): void => {
    live.set(agent, (live.get(agent) ?? false) || streaming);
  };
  for (const session of claudeLiveSessions(projectRoot)) {
    if (session.status === "busy" || session.status === "waiting") {
      add("CLAUDE", writtenRecently(path.join(dir, `${session.sessionId}.jsonl`)));
    }
    const subagents = path.join(dir, session.sessionId, "subagents");
    let entries: Dirent[];
    try {
      entries = readdirSync(subagents, { withFileTypes: true });
    } catch {
      continue; // Sesión sin subagentes.
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".meta.json")) {
        continue;
      }
      const meta = readJson(path.join(subagents, entry.name));
      const agent = meta?.agentType;
      if (meta?.finished === true || typeof agent !== "string" || !agent.trim()) {
        continue;
      }
      const transcript = `${entry.name.slice(0, -".meta.json".length)}.jsonl`;
      add(agent, writtenRecently(path.join(subagents, transcript)));
    }
  }
  return [...live].map(([agent, streaming]) => ({ agent, streaming }));
}

export interface ClaudeSessionMode {
  mode: string;
  /** Posición absoluta del evento en el transcript: cambia cuando el CLI anota otro turno. */
  offset: number;
}

/**
 * Último modo de permisos anotado en el transcript de la sesión. El CLI escribe un
 * evento `permission-mode` al empezar cada turno; con su posición se distingue un
 * evento nuevo de uno ya leído. Se busca hacia atrás por si el último turno fue enorme.
 */
export function claudeSessionMode(
  projectRoot: string | undefined,
  sessionId: string
): ClaudeSessionMode | undefined {
  const dir = projectRoot ? projectSessionsDir(projectRoot) : undefined;
  if (!dir) {
    return undefined;
  }
  const chunk = 1024 * 1024;
  try {
    const fd = openSync(path.join(dir, `${sessionId}.jsonl`), "r");
    try {
      const size = fstatSync(fd).size;
      // Se busca el byte literal: así el offset no se mezcla con índices de caracteres.
      const needle = Buffer.from('"type":"permission-mode","permissionMode":"');
      // 8 MiB de tope: el evento de un turno normal queda mucho más cerca.
      for (let end = size; end > 0 && size - end <= 8 * chunk; end = Math.max(0, end - chunk)) {
        const start = Math.max(0, end - chunk);
        // Solape corto con el bloque siguiente por si el evento cae en el corte.
        const readEnd = Math.min(size, end + 512);
        const buffer = Buffer.alloc(readEnd - start);
        readSync(fd, buffer, 0, buffer.length, start);
        const at = buffer.lastIndexOf(needle);
        if (at >= 0) {
          const from = at + needle.length;
          const quote = buffer.indexOf(0x22, from);
          if (quote > from) {
            return {
              mode: buffer.subarray(from, quote).toString("utf8"),
              offset: start + at,
            };
          }
        }
        if (start === 0) {
          break;
        }
      }
      return undefined;
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

/**
 * Pulsaciones de Shift+Tab para pasar de un modo a otro. El CLI cicla
 * `auto → default → acceptEdits → plan → auto` (los modos opcionales van tras plan).
 */
export function claudeModePresses(from: string | undefined, to: string): number | undefined {
  const cycle = ["auto", "default", "acceptEdits", "plan"];
  const source = from === "manual" ? "default" : from;
  const a = source ? cycle.indexOf(source) : -1;
  const b = cycle.indexOf(to);
  return a < 0 || b < 0 ? undefined : (b - a + cycle.length) % cycle.length;
}

/* -------------------------------- escritura ------------------------------- */

async function modifyJsonFile(
  file: string,
  keyPath: Array<string | number>,
  value: unknown
): Promise<void> {
  let text = "{}\n";
  try {
    text = (await fs.readFile(file, "utf8")).replace(/^\uFEFF/, "");
  } catch (err) {
    // Solo «no existe» parte de vacío: con otro error se machacaría el fichero.
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
  }
  if (text.trim()) {
    const errors: ParseError[] = [];
    parseJsonc(text, errors, { allowTrailingComma: true });
    if (errors.length > 0) {
      throw new Error(`${path.basename(file)} tiene un JSON inválido; no se ha modificado.`);
    }
  }
  const edits = modify(text, keyPath, value, { formattingOptions: FMT });
  if (edits.length > 0) {
    await writeAtomic(file, applyEdits(text, edits));
  }
}

export async function setClaudeItem(
  kind: "mcp" | "skill" | "plugin",
  name: string,
  scope: ClaudeScope,
  on: boolean,
  projectRoot: string | undefined
): Promise<void> {
  if (kind === "skill") {
    throw new Error("Claude no permite activar ni desactivar skills desde la configuración.");
  }
  if (kind === "mcp") {
    if (scope !== "project" || !projectRoot) {
      throw new Error("Los servidores MCP globales de Claude no se pueden desactivar desde aquí.");
    }
    const file = projectLocalSettingsFile(projectRoot);
    // Sin readJson: se traga los errores y la lista se reescribiría incompleta.
    let text = "";
    try {
      text = (await fs.readFile(file, "utf8")).replace(/^\uFEFF/, "");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
      }
    }
    const current = asObject(parseJsonc(text, [], { allowTrailingComma: true }))?.disabledMcpjsonServers;
    const list = Array.isArray(current) ? current.filter((n): n is string => typeof n === "string") : [];
    const next = on
      ? list.filter((n) => n !== name)
      : list.includes(name)
        ? list
        : [...list, name];
    // Sin nombres desactivados, la clave sobra: quitarla deja el fichero como estaba.
    await modifyJsonFile(file, ["disabledMcpjsonServers"], next.length > 0 ? next : undefined);
    return;
  }
  const installed = asObject(readJson(installedPluginsFile())?.plugins) ?? {};
  if (!Object.prototype.hasOwnProperty.call(installed, name)) {
    throw new Error("Ese plugin no está instalado.");
  }
  await modifyJsonFile(settingsFile(), ["enabledPlugins", name], on);
}

export async function setClaudeAutoAccept(on: boolean): Promise<void> {
  // `auto` aprueba sin preguntar y respeta las reglas deny; `acceptEdits` solo acepta
  // ediciones. Al desactivar se escribe `default` (manual): desde 2.1.283 el CLI arranca
  // en `auto` por su cuenta, así que borrar la clave no apagaría nada.
  await modifyJsonFile(settingsFile(), ["permissions", "defaultMode"], on ? "auto" : "default");
}

/* ---------------------------- agentes (subagentes) --------------------------- */

/** Paleta de Claude: el CLI solo pinta nombres, un hex no se ve. */
export const CLAUDE_AGENT_COLORS = [
  "red",
  "blue",
  "green",
  "yellow",
  "purple",
  "orange",
  "pink",
  "cyan",
] as const;

/** Herramientas del CLI que se ofrecen por defecto; los MCP van como `mcp__servidor__*`. */
export const CLAUDE_AGENT_TOOLS = [
  "Read",
  "Write",
  "Edit",
  "Bash",
  "PowerShell",
  "Glob",
  "Grep",
  "LSP",
  "WebFetch",
  "WebSearch",
  "Agent",
  "TodoWrite",
  "NotebookEdit",
  "Skill",
  "ToolSearch",
  "EnterWorktree",
  "ExitWorktree",
  "Monitor",
  "TaskStop",
  "SendMessage",
  "Artifact",
  "ListAgents",
] as const;

const CLAUDE_PERMISSION_MODES = [
  "default",
  "acceptEdits",
  "auto",
  "dontAsk",
  "bypassPermissions",
  "plan",
  "manual",
] as const;

const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

/** Claves que escribe este editor; el resto del frontmatter se conserva tal cual. */
const CLAUDE_MANAGED_KEYS = new Set([
  "name",
  "description",
  "tools",
  "model",
  "color",
  "permissionMode",
  "effort",
  "maxTurns",
  "skills",
  "memory",
  "isolation",
  "omitClaudeMd",
  "background",
]);

export interface ClaudeAgentFields {
  description: string;
  /** Tal cual: admite `mcp__servidor__*` y `Agent(tipo1, tipo2)`. */
  tools: string[];
  /** "", sonnet, opus, haiku, fable, id completo o inherit. */
  model: string;
  /** "", o un nombre de `CLAUDE_AGENT_COLORS`. */
  color: string;
  permissionMode: string;
  effort: string;
  /** Número válido o el texto tecleado, para que la validación pueda señalarlo. */
  maxTurns?: number | string;
  skills: string[];
  memory: string;
  isolation: string;
  omitClaudeMd: boolean;
  background: boolean;
}

export interface ClaudeAgentData {
  file: string;
  name: string;
  /** El original completo, con las claves que este editor no gestiona. */
  frontmatter: AgentFrontmatter;
  prompt: string;
  fields: ClaudeAgentFields;
}

function trimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Lista de `tools`/`skills`: array YAML o cadena separada por comas. Las comas dentro
 * de paréntesis (`Agent(explore, general)`) no separan entradas.
 */
function splitList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(trimmed).filter((item) => item !== "");
  }
  const text = trimmed(value);
  if (!text) {
    return [];
  }
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth = Math.max(0, depth - 1);
    }
    if (ch === "," && depth === 0) {
      out.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  out.push(current);
  return out.map((item) => item.trim()).filter((item) => item !== "");
}

/**
 * `maxTurns` del YAML o del panel: número válido, o el texto tal cual (aunque no sea
 * numérico) para que el editor lo muestre y la validación lo marque. Nunca `NaN`.
 */
function maxTurnsOf(value: unknown): number | string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value);
  }
  const text = String(value).trim();
  return text === "" ? undefined : text;
}

/** Lee un fichero de agente de Claude y normaliza los campos gestionables. */
export function readClaudeAgent(file: string): ClaudeAgentData {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Error(`No existe el fichero del agente ${path.basename(file)}.`);
  }
  let parsed: ReturnType<typeof parseAgentFile>;
  try {
    parsed = parseAgentFile(text);
  } catch (err) {
    throw new Error(
      `${path.basename(file)}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  const fm = parsed.frontmatter;
  return {
    file,
    name: trimmed(fm.name) || path.basename(file, ".md"),
    frontmatter: fm,
    prompt: parsed.prompt,
    fields: {
      description: trimmed(fm.description),
      tools: splitList(fm.tools),
      model: trimmed(fm.model),
      color: trimmed(fm.color),
      permissionMode: trimmed(fm.permissionMode),
      effort: trimmed(fm.effort),
      maxTurns: maxTurnsOf(fm.maxTurns),
      skills: splitList(fm.skills),
      memory: trimmed(fm.memory),
      isolation: trimmed(fm.isolation),
      omitClaudeMd: fm.omitClaudeMd === true,
      background: fm.background === true,
    },
  };
}

/** Alias oficiales con su mapeo actual (`ANTHROPIC_DEFAULT_*_MODEL`), para el desplegable. */
export function claudeModelAliases(): { alias: string; mapped: string }[] {
  const settings = readJson(settingsFile());
  return CLAUDE_ALIASES.map((alias) => ({
    alias,
    mapped: envModel(settings, `ANTHROPIC_DEFAULT_${alias.toUpperCase()}_MODEL`),
  }));
}

/** Valida nombre y campos; `file` excluye el propio fichero de la comprobación de duplicados. */
export function validateClaudeAgent(
  name: string,
  fields: ClaudeAgentFields,
  scope: ClaudeScope,
  projectRoot: string | undefined,
  file?: string
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const key = trimmed(name);

  if (!key) {
    issues.push({ level: "error", field: "name", message: "El nombre es obligatorio." });
  } else if (!/^[a-z0-9][a-z0-9._-]*$/.test(key)) {
    issues.push({
      level: "error",
      field: "name",
      message: "Usa minúsculas, dígitos, punto, guion y guion bajo (sin espacios ni dos puntos).",
    });
  } else if (key.length > 256) {
    issues.push({
      level: "error",
      field: "name",
      message: "El nombre no puede pasar de 256 caracteres.",
    });
  } else {
    const existing = claudeAgentFile(key, scope, projectRoot);
    if (existing && existsSync(existing) && (!file || !isSamePath(existing, file))) {
      issues.push({
        level: "error",
        field: "name",
        message: `Ya existe un agente "${key}" en ese scope.`,
      });
    }
  }

  if (scope === "project" && !projectRoot) {
    issues.push({
      level: "error",
      field: "scope",
      message: "Abre una carpeta de proyecto para guardar un agente de proyecto.",
    });
  }

  if (!trimmed(fields.description)) {
    // Sin descripción, Claude descarta el agente y el fichero no sirve de nada.
    issues.push({
      level: "error",
      field: "description",
      message: "La descripción es obligatoria: sin ella, Claude omite el agente.",
    });
  }

  const color = trimmed(fields.color);
  if (color && !(CLAUDE_AGENT_COLORS as readonly string[]).includes(color)) {
    issues.push({
      level: "error",
      field: "color",
      message: `color debe ser uno de: ${CLAUDE_AGENT_COLORS.join(", ")}.`,
    });
  }

  const model = trimmed(fields.model);
  const knownModel =
    !model ||
    model === "inherit" ||
    (CLAUDE_ALIASES as readonly string[]).includes(model) ||
    model.startsWith("claude-");
  if (!knownModel) {
    issues.push({
      level: "warning",
      field: "model",
      message: `"${model}" no es un alias de Claude: se enviará tal cual al proveedor.`,
    });
  }

  const mode = trimmed(fields.permissionMode);
  if (mode && !(CLAUDE_PERMISSION_MODES as readonly string[]).includes(mode)) {
    issues.push({
      level: "warning",
      field: "permissionMode",
      message: "Claude no reconoce ese valor; se guardará tal cual.",
    });
  } else if (mode === "bypassPermissions" || mode === "dontAsk") {
    issues.push({
      level: "warning",
      field: "permissionMode",
      message: `"${mode}" no pregunta nada al usuario: el subagente actúa sin confirmación.`,
    });
  }

  const effort = trimmed(fields.effort);
  if (effort && !(CLAUDE_EFFORTS as readonly string[]).includes(effort)) {
    issues.push({
      level: "warning",
      field: "effort",
      message: "Claude no reconoce ese valor; se guardará tal cual.",
    });
  }

  const turns = maxTurnsOf(fields.maxTurns);
  const validTurns =
    turns === undefined ||
    (typeof turns === "number"
      ? Number.isInteger(turns) && turns >= 1
      : /^\d+$/.test(turns) && Number(turns) > 0);
  if (!validTurns) {
    issues.push({
      level: "error",
      field: "maxTurns",
      message: "maxTurns debe ser un entero mayor o igual que 1.",
    });
  }

  const known = new Set<string>(CLAUDE_AGENT_TOOLS);
  for (const tool of splitList(fields.tools)) {
    if (!known.has(tool) && !tool.startsWith("mcp__") && !tool.includes("(")) {
      issues.push({
        level: "warning",
        field: "tools",
        message: `La herramienta "${tool}" no es del CLI ni un MCP: Claude la ignorará.`,
      });
    }
  }

  return issues;
}

/** Texto del fichero: claves no gestionadas del original + campos + prompt como cuerpo. */
export function claudeAgentText(
  name: string,
  original: AgentFrontmatter | undefined,
  fields: ClaudeAgentFields,
  prompt: string
): string {
  const fm: AgentFrontmatter = {};
  for (const [key, value] of Object.entries(original ?? {})) {
    if (!CLAUDE_MANAGED_KEYS.has(key)) {
      fm[key] = value;
    }
  }
  fm.name = name;
  fm.description = trimmed(fields.description);
  const tools = splitList(fields.tools);
  if (tools.length > 0) {
    fm.tools = tools.join(", ");
  }
  const model = trimmed(fields.model);
  if (model) {
    fm.model = model;
  }
  const color = trimmed(fields.color);
  if (color) {
    fm.color = color;
  }
  const mode = trimmed(fields.permissionMode);
  if (mode) {
    fm.permissionMode = mode;
  }
  const effort = trimmed(fields.effort);
  if (effort) {
    fm.effort = effort;
  }
  const turns = maxTurnsOf(fields.maxTurns);
  if (turns !== undefined) {
    fm.maxTurns = turns;
  }
  const skills = splitList(fields.skills);
  if (skills.length > 0) {
    fm.skills = skills;
  }
  const memory = trimmed(fields.memory);
  if (memory) {
    fm.memory = memory;
  }
  const isolation = trimmed(fields.isolation);
  if (isolation) {
    fm.isolation = isolation;
  }
  if (fields.omitClaudeMd === true) {
    fm.omitClaudeMd = true;
  }
  if (fields.background === true) {
    fm.background = true;
  }
  return serializeAgentFile(fm, prompt);
}

/** Guarda (crea, edita, renombra o mueve de scope); `createdDir` avisa si la carpeta nació aquí. */
export async function saveClaudeAgent(
  scope: ClaudeScope,
  name: string,
  fields: ClaudeAgentFields,
  prompt: string,
  projectRoot: string | undefined,
  currentFile?: string
): Promise<{ file: string; createdDir: boolean }> {
  const errors = validateClaudeAgent(name, fields, scope, projectRoot, currentFile).filter(
    (issue) => issue.level === "error"
  );
  if (errors.length > 0) {
    throw new Error(errors.map((issue) => issue.message).join(" "));
  }
  const target = claudeAgentFile(name.trim(), scope, projectRoot);
  if (!target) {
    throw new Error("Abre una carpeta de proyecto para guardar un agente de proyecto.");
  }
  if (existsSync(target) && (!currentFile || !isSamePath(target, currentFile))) {
    throw new Error(`Ya existe un agente "${name.trim()}" en ese scope.`);
  }
  // Las claves no gestionadas (hooks, mcpServers, disallowedTools…) viajan intactas.
  let original: AgentFrontmatter | undefined;
  if (currentFile && existsSync(currentFile)) {
    original = readClaudeAgent(currentFile).frontmatter;
  }
  const createdDir = !existsSync(path.dirname(target));
  await fs.mkdir(path.dirname(target), { recursive: true });
  await writeAtomic(target, claudeAgentText(name.trim(), original, fields, prompt));
  if (currentFile && !isSamePath(target, currentFile)) {
    await fs.rm(currentFile, { force: true });
  }
  return { file: target, createdDir };
}

/* --------------------------- asignación de modelos -------------------------- */

/** Subagentes de proyecto y globales, sin actividad ni tokens: lo que pinta el tablero. */
export function claudeSubagents(projectRoot: string | undefined): {
  project: ExplorerAgent[];
  global: ExplorerAgent[];
} {
  return {
    project: projectRoot ? readAgents(projectAgentsDir(projectRoot), "project") : [],
    global: readAgents(path.join(claudeHome(), "agents"), "global"),
  };
}

/** `model` de settings.json y el `ANTHROPIC_MODEL` que lo tapa al arrancar; "" si no hay. */
export function claudeMainModel(): { model: string; override: string } {
  const settings = readJson(settingsFile());
  return { model: trimmed(settings?.model), override: envModel(settings, "ANTHROPIC_MODEL") };
}

/** Tarifa en USD por millón: forma v1 (`cost.input`) o la v2 de opencode (`cost.text.input.price`). */
function catalogCost(raw: unknown): { input: number; output: number } | undefined {
  const cost = asObject(raw);
  const text = asObject(cost?.text);
  const input = cost?.input ?? asObject(text?.input)?.price;
  const output = cost?.output ?? asObject(text?.output)?.price;
  return typeof input === "number" && Number.isFinite(input) &&
    typeof output === "number" && Number.isFinite(output)
    ? { input, output }
    : undefined;
}

/** Familia en el orden de los alias y, dentro, de la versión más nueva a la más vieja. */
function catalogRank(id: string): number {
  const v = claudeVersion(id);
  if (!v) {
    return Number.MAX_SAFE_INTEGER; // Fuera de las familias conocidas: al final.
  }
  const family = (CLAUDE_ALIASES as readonly string[]).indexOf(v.family);
  return (family < 0 ? CLAUDE_ALIASES.length : family) * 1_000_000 - v.version;
}

/**
 * Modelos del tablero: los alias, los de Anthropic del catálogo models.dev (vacío sin
 * opencode) y los que ya usa alguna fila sin estar en ninguno de los dos.
 */
export function claudeAssignModels(
  catalog: Record<string, RegistryModel> | undefined,
  inUse: string[]
): ModelEntry[] {
  const out: ModelEntry[] = claudeModelAliases().map(({ alias, mapped }) => ({
    id: alias,
    provider: "alias",
    model: alias,
    name: alias,
    free: false,
    ...(mapped ? { hint: `→ ${mapped}` } : {}),
  }));
  const ids = Object.keys(catalog ?? {}).sort(
    (a, b) => catalogRank(a) - catalogRank(b) || a.localeCompare(b)
  );
  for (const id of ids) {
    const entry = asObject(catalog?.[id]);
    const cost = catalogCost(entry?.cost);
    out.push({
      id,
      provider: "anthropic",
      model: id,
      name: trimmed(entry?.name) || id,
      free: false,
      ...(cost ? { cost } : {}),
    });
  }
  for (const model of inUse) {
    if (model && !out.some((m) => m.id === model)) {
      out.push({ id: model, provider: "otros", model, name: model, free: false, hint: "en uso" });
    }
  }
  return out;
}

/** Fija o borra ("") el `model` del frontmatter; el resto de claves y el cuerpo quedan igual. */
export async function setClaudeAgentModel(file: string, model: string): Promise<void> {
  const { frontmatter, prompt } = readClaudeAgent(file);
  if (frontmatter.model === (model || undefined)) {
    return; // Nada que cambiar: no se reescribe el YAML.
  }
  const next: AgentFrontmatter = { ...frontmatter };
  if (model) {
    next.model = model;
  } else {
    delete next.model;
  }
  await writeAtomic(file, serializeAgentFile(next, prompt));
}

/** Fija o borra ("") el `model` de settings.json: el de las sesiones nuevas. */
export async function setClaudeMainModel(model: string): Promise<void> {
  await modifyJsonFile(settingsFile(), ["model"], model || undefined);
}

/**
 * Proyectos y sesiones de Claude para el panel SESIONES, desde `history.jsonl`. Se descartan las
 * sesiones sin transcript en disco: Claude borra las viejas y `--resume` fallaría.
 */
export function claudeSessionGroups(): { groups: SessionGroup[]; error?: string } {
  let texto: string;
  try {
    texto = readFileSync(path.join(claudeHome(), "history.jsonl"), "utf8");
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT"
      ? { groups: [] }
      : { groups: [], error: "No se pudo leer el historial de Claude." };
  }
  try {
    type Ses = { id: string; updated: number; titulo?: string; primero?: string };
    const proyectos = new Map<string, { dir: string; sesiones: Map<string, Ses> }>();
    const lineas: Array<{ display: string; timestamp: number; project: string; sessionId: string }> = [];
    for (const linea of texto.split(/\r?\n/)) {
      try {
        const o = asObject(JSON.parse(linea));
        if (o && typeof o.project === "string" && typeof o.sessionId === "string" && o.project) {
          lineas.push({
            display: typeof o.display === "string" ? o.display : "",
            timestamp: typeof o.timestamp === "number" ? o.timestamp : 0,
            project: o.project,
            sessionId: o.sessionId,
          });
        }
      } catch {
        continue; // Línea a medio escribir o ajena.
      }
    }
    lineas.sort((a, b) => a.timestamp - b.timestamp);
    for (const l of lineas) {
      const norm = path.normalize(l.project);
      const clave = process.platform === "win32" ? norm.toLowerCase() : norm;
      let proyecto = proyectos.get(clave);
      if (!proyecto) {
        proyecto = { dir: l.project, sesiones: new Map() };
        proyectos.set(clave, proyecto);
      }
      let ses = proyecto.sesiones.get(l.sessionId);
      if (!ses) {
        ses = { id: l.sessionId, updated: 0 };
        proyecto.sesiones.set(l.sessionId, ses);
      }
      ses.updated = Math.max(ses.updated, l.timestamp);
      ses.primero ??= l.display;
      if (ses.titulo === undefined && !l.display.startsWith("/")) {
        ses.titulo = l.display;
      }
    }
    const grupos: Array<{ group: SessionGroup; latest: number }> = [];
    for (const { dir, sesiones } of proyectos.values()) {
      const carpeta = projectSessionsDir(dir);
      if (!carpeta) {
        continue;
      }
      const vivas = new Set(claudeLiveSessions(dir).map((s) => s.sessionId));
      const validas = [...sesiones.values()].filter((s) => existsSync(path.join(carpeta, s.id + ".jsonl")));
      if (!validas.length) {
        continue;
      }
      // La más nueva arriba; las vivas no se adelantan, solo llevan su punto.
      validas.sort((a, b) => b.updated - a.updated);
      grupos.push({
        latest: validas[0].updated,
        group: {
          dir,
          name: path.basename(dir) || dir,
          sessions: validas.slice(0, 50).map((s) => ({
            id: s.id,
            title: (s.titulo ?? s.primero ?? "").split(/\r?\n/)[0].trim().slice(0, 80) || s.id,
            active: vivas.has(s.id),
            updated: s.updated,
          })),
        },
      });
    }
    grupos.sort((a, b) => b.latest - a.latest);
    return { groups: grupos.slice(0, 50).map((g) => g.group) };
  } catch {
    return { groups: [], error: "No se pudieron leer las sesiones de Claude." };
  }
}
