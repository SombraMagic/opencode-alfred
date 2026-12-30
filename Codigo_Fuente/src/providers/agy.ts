/**
 * Lectura y edición de la configuración de Antigravity CLI (`agy`, el sucesor de Gemini CLI)
 * para el Explorador. Las escrituras solo tocan la clave pedida; nunca se leen credenciales
 * (viven en el almacén del sistema). Sin `vscode`.
 */
import { existsSync, readdirSync, readFileSync } from "fs";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { applyEdits, modify, parse as parseJsonc, type ParseError } from "jsonc-parser";
import { parseAgentFile } from "../agents/parser";
import { isSamePath } from "../agents/paths";
import { writeAtomic } from "../agents/store";
import type { ExplorerAgent, ExplorerCatalogItem } from "../panels/explorerPanel";

type AgyScope = "project" | "global";

export interface AgyExplorer {
  agents: { project: ExplorerAgent[]; global: ExplorerAgent[]; builtin: ExplorerAgent[] };
  mcp: ExplorerCatalogItem[];
  skills: ExplorerCatalogItem[];
  plugins: ExplorerCatalogItem[];
  autoAccept: boolean;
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

export function agyExplorer(projectRoot: string | undefined): AgyExplorer {
  const dirs = projectDirs(projectRoot);
  const plugins = readMap(pluginStateFile()).plugins;
  const state = isMap(plugins) ? plugins : {};
  const project = unique(dirs.flatMap((dir) => readAgents(path.join(dir, "agents"), "project")));
  const taken = new Set(project.map((a) => a.name));
  const main = agentRow("GEMINI", "global", agyInstructionsFile(projectRoot ? "project" : "global", projectRoot));
  return {
    agents: {
      project,
      global: unique(readAgents(path.join(configDir(), "agents"), "global")).map((a) =>
        taken.has(a.name) ? { ...a, shadowed: true } : a
      ),
      builtin: [{ ...main, mode: "builtin", scope: "builtin" }],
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
