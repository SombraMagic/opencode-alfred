import * as vscode from "vscode";
import * as os from "os";
import { Agent, AgentFrontmatter, BUILTIN_AGENTS, Scope } from "./agents/types";
import {
  AgentList,
  findAgent,
  listAgents,
  loadRegistry,
  readConfigInfo,
  saveAgent,
  writeAtomic,
} from "./agents/store";
import type { Registry, RegistryModel } from "./agents/config";
import { setAgentModel } from "./agents/assign";
import {
  DisabledPlugin,
  ensureMcpCommand,
  loadAutoAccept,
  loadMcpServers,
  loadPlugins,
  loadSkills,
  McpServer,
  migrateMcpEntry,
  PluginInfo,
  SkillInfo,
  setAutoAccept,
  setDiscoveredPluginEnabled,
  setMcpEnabled,
  setPluginEnabled,
  setSkillEnabled,
  skillDeleteBlock,
} from "./agents/catalog";
import { deletePath, isWithin } from "./projectExplorer/operations";
import { globalOpencodeDir, isSamePath, projectRoot } from "./agents/paths";
import { desktopCodex, resolveCommand } from "./agents/executable";
import { validateAgentName } from "./agents/validate";
import { EditorPanel } from "./panels/editorPanel";
import {
  ExplorerAction,
  ExplorerAgent,
  ExplorerCatalogItem,
  ExplorerData,
  ExplorerPanel,
} from "./panels/explorerPanel";
import { AssignAction, AssignAgent, AssignData, AssignPanel, AssignProfile, FavoriteGroup, ModelEntry } from "./panels/assignPanel";
import { ConnectorsPanel, ConnectorAction } from "./panels/connectorsPanel";
import { MenteLocalPanel } from "./panels/menteLocalPanel";
import { TraduccionPanel } from "./panels/traduccionPanel";
import {
  ImageGenPanel,
  isImageShareEnabled,
  onImageShareChange,
  refreshImageShare,
} from "./panels/imageGenPanel";
import { ChatbotPanel } from "./panels/chatbotPanel";
import {
  benchlmFor,
  buildModelSheet,
  checkBenchlmKey,
  CompareAliasResult,
  CompareInit,
  CompareModel,
  CompareResult,
  ModelComparePanel,
  ModelSheet,
} from "./panels/modelComparePanel";
import { normalizeAlias, readAliases } from "./benchlm/aliases";
import { benchlmScores, BenchlmScores } from "./benchlm/scores";
import {
  collectState,
  liveState,
  MenteLocalState,
  readSettings,
  runAction,
  autoEncenderTraduccion,
  stopTranslation,
} from "./ollama/service";
import { startServer } from "./ollama/process";
import { workFile } from "./images/share";
import { checkImageWork, onActivityChange, setActivity } from "./panels/activity";
import { statSync } from "node:fs";
import { ollamaVersion } from "./ollama/client";
import { PizarraPanel, pizarraAdjuntosDir } from "./panels/pizarraPanel";
import { TodoPanel } from "./panels/todoPanel";
import { BlendViewerProvider } from "./panels/blendViewerPanel";
import {
  ConnectorAttempt,
  ConnectorService,
  ConnectorsData,
} from "./agents/connectors";
import { InstructionsPanel } from "./panels/instructionsPanel";
import { ClaudeAgentPanel } from "./panels/claudeAgentPanel";
import { StatsPanel } from "./panels/statsPanel";
import { PromptStatsPanel } from "./panels/promptStatsPanel";
import { ContextController } from "./panels/contextPanel";
import { ControlPanel } from "./panels/controlPanel";
import type { ControlData } from "./panels/controlPanel";
import { SessionsPanel } from "./panels/sessionsPanel";
import type { SessionGroup } from "./panels/sessionsPanel";
import { DatabasesPanel } from "./panels/databasesPanel";
import { FtpPanel } from "./panels/ftpPanel";
import { RadarPanel } from "./panels/radarPanel";
import { RadarService } from "./radar/service";
import { ProjectExplorerPanel } from "./panels/projectExplorerPanel";
import { LimitsController } from "./panels/limitsPanel";
import {
  checkAnthropicAdminKey,
  collectLimits,
  LIMITS_ADAPTER_IDS,
  repaintIfLatest,
  sanitizeLimitsIds,
  setAnthropicAdminKey,
  supportsLimits,
  supportsLimitsCached,
  withLimitsProvider,
} from "./limits/limits";
import { VozPanel } from "./panels/voicePanel";
import { VoiceSettingsPanel } from "./panels/voiceSettingsPanel";
import { VozDictado } from "./panels/dictadoPanel";
import { currentTheme, THEMES } from "./panels/theme";
import { speak, syncSharedConfig } from "./voice/service";
import { writeEntorno } from "./voice/core/shared.js";
import { installMcp, MCP_NAME, MCP_OFF_KEY, nodeBinary, serverScriptPath } from "./voice/mcpInstaller";
import { ContextWindowService } from "./stats/contextWindow";
import { formatRelative } from "./stats/format";
import { readTuiTabs } from "./stats/tuiTabs";
import { PromptStatsService } from "./stats/promptStats";
import type { PromptStatsSnapshot } from "./stats/promptFlow";
import {
  emptyActivity,
  latestSessionTokens,
  StatsService,
  StatsSnapshot,
  AgentActivity,
  SessionInfo,
} from "./stats/opencodeStats";
import {
  applyBaseline,
  BaselineMap,
  entryFromActivity,
  loadBaselines,
  saveBaselines,
} from "./stats/baseline";
import * as path from "path";
import { injectPrompt, sanearPrompt } from "./dictado/consola";
import { execFile } from "node:child_process";
import { existsSync } from "fs";
import * as fs from "fs/promises";
import {
  type ClaudeExplorer,
  type ClaudeLiveSession,
  claudeAgentFile,
  claudeAssignModels,
  claudeContext,
  claudeExplorer,
  claudeInstructionsFile,
  claudeLiveSessions,
  claudeMainModel,
  claudeModePresses,
  claudePermissionMode,
  claudeSessionMode,
  claudeSubagents,
  globalStateFile,
  setClaudeAgentModel,
  setClaudeAutoAccept,
  setClaudeItem,
  setClaudeMainModel,
  claudeSessionGroups,
} from "./providers/claude";
import {
  AGY_TIERS,
  type AgyExplorer,
  type AgyLiveSession,
  agyBusy,
  agyExplorer,
  agyInstructionsFile,
  agyLiveSessions,
  agyMainModel,
  agyModels,
  agySessionGroups,
  createAgyAgent,
  isAgySessionId,
  setAgyAgentModel,
  setAgyAutoAccept,
  setAgyItem,
  setAgyMainModel,
} from "./providers/agy";
import {
  type CodexExplorer,
  codexContext,
  codexExplorer,
  codexInstructionsFile,
  codexHome,
  codexMainModel,
  codexSubagents,
  createCodexAgent,
  setCodexAgentModel,
  setCodexAutoAccept,
  setCodexItem,
  setCodexMainModel,
} from "./providers/codex";
import {
  type CodexModel,
  codexCompact,
  codexLiveThreads,
  codexModels,
  codexQueuePrompt,
  codexSessionGroups,
  codexSkills,
  codexMcp,
  setCodexSkill,
} from "./providers/codexServer";
import { abrirTerminalExterna } from "./terminal/external";

let voicePanel: VozPanel | undefined;
let dictado: VozDictado | undefined;
/** Radar vivo: `deactivate` cierra su conexión cacheada. */
let radarService: RadarService | undefined;

/** CLIs que puede lanzar el botón de sesión, en el orden del selector. */
const SESSION_AGENTS = ["opencode", "claude", "codex", "agy"] as const;
type SessionAgent = (typeof SESSION_AGENTS)[number];
const SESSION_AGENT_KEY = "opencodeAgents.sessionAgent";

/**
 * Nombres de tema de `color:` en el frontmatter, pasados a la paleta Alfred. El webview del
 * timeline solo pinta hex de 6 dígitos, así que aquí se resuelven antes de mandar el snapshot.
 */
const PROMPT_THEME_COLORS: Record<string, string> = {
  primary: "#00e5ff",
  info: "#4a9eff",
  secondary: "#a970ff",
  accent: "#ff2d95",
  success: "#23d18b",
  warning: "#ffb000",
  error: "#e05a5a",
};

/** Rellenos de las filas del timeline cuando el agente no trae color. */
const PROMPT_FALLBACK_COLORS = {
  primary: "#ffb000",
  subagent: "#23d18b",
  builtin: "#a970ff",
};

/** Hex CSS admitido por `color:`: `#rgb`, `#rrggbb` y `#rrggbbaa`. */
function promptHex(raw: string): string | undefined {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(raw);
  if (!m) {
    return undefined;
  }
  const hex = m[1].toLowerCase();
  if (hex.length === 3) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  }
  // El alfa se cae: `--c` del panel solo entiende 6 dígitos.
  return `#${hex.slice(0, 6)}`;
}

/** `color:` del frontmatter resuelto a hex: valor CSS o nombre de tema. Sin color de relleno. */
function frontmatterHex(raw: string): string | undefined {
  const value = raw.trim().toLowerCase();
  return promptHex(value) ?? PROMPT_THEME_COLORS[value];
}

export function activate(context: vscode.ExtensionContext): void {
  const explorer = new ExplorerPanel(context.extensionUri, {
    onAction: (action) => handleAction(action),
    onReady: () => refresh(),
  });
  const control = new ControlPanel(context.extensionUri, {
    onAction: (action) => handleAction(action),
    onReady: () => updateExplorer(),
  });
  const blendViewer = new BlendViewerProvider(context);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(ExplorerPanel.viewType, explorer, {
      webviewOptions: { retainContextWhenHidden: true },
    }),

    vscode.window.registerWebviewViewProvider(ControlPanel.viewType, control, {
      webviewOptions: { retainContextWhenHidden: true },
    }),

    // Visor de .blend como editor de solo lectura: el fichero nunca se modifica.
    vscode.window.registerCustomEditorProvider(
      BlendViewerProvider.viewType,
      blendViewer,
      { webviewOptions: { retainContextWhenHidden: false } }
    )
  );

  // opencode has no "enabled" flag for plugins, so disabling removes the entry from
  // the config; remember it here so the switch can add it back.
  const DISABLED_PLUGINS = "opencodeAgents.disabledPlugins";
  const FAVORITE_MODELS = "opencodeAgents.favoriteModels";
  const FAVORITE_GROUPS = "opencodeAgents.favoriteGroups";
  const ASSIGN_GROUP = "opencodeAgents.assignGroup";
  const ASSIGN_PROFILES = "opencodeAgents.assignProfiles";
  const ASSIGN_PROFILE = "opencodeAgents.assignProfile";
  const ASSIGN_SEARCH = "opencodeAgents.assignSearch";
  const ASSIGN_PROVIDERS_OFF = "opencodeAgents.assignProvidersOff";
  const CONNECTORS_SEARCH = "opencodeAgents.connectorsSearch";
  const CONNECTORS_SELECTED = "opencodeAgents.connectorsSelected";
  const PROMPT_MONITOR = "opencodeAgents.promptMonitor";
  // Fichas de modelo ya resueltas, por clave (modelo sin proveedor), para el panel Comparar.
  const MODEL_COMPARE_CACHE = "opencodeAgents.modelCompare.cache";
  // BenchLM: la clave solo vive en `context.secrets`; al webview viaja un booleano, nunca la clave.
  const BENCHLM_KEY = "opencodeAgents.benchlm.key";
  // Alias de BenchLM por modelo (clave sin proveedor): el identificador escrito a mano cuando el
  // slug automático falla.
  const BENCHLM_ALIASES = "opencodeAgents.benchlm.aliases";

  // La detección espera procesos del sistema: se lanza sin bloquear el arranque y, cuando
  // termina, repinta el panel. Hasta entonces el selector muestra solo opencode.
  const availableAgents: SessionAgent[] = [];
  let sessionAgent: SessionAgent = "opencode";
  void detectAgents();

  // Si Mente local quedó encendida, el servidor debe volver: el proveedor ya está escrito.
  // Arranca en silencio; si falla, el panel lo cuenta al abrirse.
  void startServerIfEnabled().catch(() => {});

  let disabledPlugins: DisabledPlugin[] = context.globalState.get<DisabledPlugin[]>(DISABLED_PLUGINS, []);
  async function setPluginDisabled(
    spec: string,
    scope: Scope,
    disabled: boolean,
    filePath: string
  ): Promise<void> {
    disabledPlugins = disabledPlugins.filter((d) => !(d.spec === spec && d.scope === scope));
    if (disabled) {
      disabledPlugins.push({ spec, scope, filePath });
    }
    await context.globalState.update(DISABLED_PLUGINS, disabledPlugins);
  }

  // Una terminal integrada por sesión, reutilizada al volver a pulsar la misma.
  const sessionTerminals = new Map<string, vscode.Terminal>();
  context.subscriptions.push(
    vscode.window.onDidCloseTerminal((closed) => {
      for (const [key, term] of sessionTerminals) {
        if (term === closed) {
          sessionTerminals.delete(key);
        }
      }
    }),
    // El selector sigue a la pestaña activa: si el usuario se va a la de opencode, el panel
    // deja de mostrar Claude. Sin `show()` aquí: el evento rebotaría.
    vscode.window.onDidChangeActiveTerminal((terminal) => {
      const agent = terminal ? agentOfTerminal(terminal) : undefined;
      if (!agent || agent === sessionAgent || !availableAgents.includes(agent)) {
        return;
      }
      sessionAgent = agent;
      void context.globalState.update(SESSION_AGENT_KEY, agent);
      refresh();
    })
  );

  /** Agente al que pertenece una terminal: por el mapa (incluida la `__new__` de opencode) o por nombre. */
  function agentOfTerminal(terminal: vscode.Terminal): SessionAgent | undefined {
    for (const [key, known] of sessionTerminals) {
      // Las retomadas (`ses:<id>`) no llevan el agente en la clave: lo dice su nombre.
      if (known === terminal && !key.startsWith("ses:")) {
        return key === "__new__" ? "opencode" : (key as SessionAgent);
      }
    }
    const name = terminal.name.toLowerCase();
    // `<agente> · <título>` es como se llaman las retomadas desde Sesiones.
    const prefix = name.split(" · ")[0];
    if (prefix === "opencode") {
      return "opencode";
    }
    if (prefix === "codex" || prefix === "agy") {
      return prefix;
    }
    if (
      prefix === "claude" ||
      claudeLiveSessions(projectRoot()).some((s) => s.name?.toLowerCase() === name)
    ) {
      return "claude";
    }
    return undefined;
  }

  /** Cierra la bienvenida y los editores sin título vacíos que quedan al arrancar. */
  async function closeStarterTabs(): Promise<void> {
    const starter: vscode.Tab[] = [];
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        const input = tab.input;
        if (tab.isDirty) {
          continue;
        }
        if (
          (input instanceof vscode.TabInputWebview || input instanceof vscode.TabInputCustom) &&
          /welcome|gettingStarted/i.test(input.viewType)
        ) {
          starter.push(tab);
        } else if (/^(welcome|bienvenida)$/i.test(tab.label)) {
          // En algunas builds la bienvenida no expone viewType reconocible.
          starter.push(tab);
        } else if (input instanceof vscode.TabInputText && input.uri.scheme === "untitled") {
          const document = vscode.workspace.textDocuments.find(
            (d) => d.uri.toString() === input.uri.toString()
          );
          // Sin documento cargado se asume vacío; con contenido no se toca.
          if (!document || document.getText().trim() === "") {
            starter.push(tab);
          }
        }
      }
    }
    // Una a una y sin preservar el foco: así VS Code aplica su ajuste `closeEmptyGroups`.
    for (const tab of starter) {
      await vscode.window.tabGroups.close(tab, false);
    }
  }

  /**
   * Elimina los grupos de editor que quedaron sin pestañas.
   * VS Code no cierra solo el grupo vacío si el foco no estaba en él: hay que enfocarlo primero.
   */
  async function pruneEmptyGroups(): Promise<void> {
    // Tope de vueltas: si el foco no se mueve, no se insiste en bucle.
    for (let intento = 0; intento < 8; intento++) {
      const all = vscode.window.tabGroups.all;
      if (all.length <= 1) {
        return;
      }
      const target = all.find((group) => group.tabs.length === 0);
      if (!target) {
        return;
      }
      const steps = all.indexOf(target) - all.indexOf(vscode.window.tabGroups.activeTabGroup);
      // Los grupos van en orden de izquierda a derecha.
      const command =
        steps < 0 ? "workbench.action.focusLeftGroup" : "workbench.action.focusRightGroup";
      for (let i = 0; i < Math.abs(steps); i++) {
        await vscode.commands.executeCommand(command);
      }
      // Nunca cerrar un grupo con pestañas: si el foco no llegó, se abandona.
      if (vscode.window.tabGroups.activeTabGroup.tabs.length !== 0) {
        return;
      }
      try {
        await vscode.commands.executeCommand("workbench.action.closeEditorsAndGroup");
      } catch {
        // Builds sin el comando: se deja el grupo como esté antes que cerrar otra cosa.
        return;
      }
    }
  }

  /**
   * Abre (o enfoca) la terminal de un agente. Una por agente; por defecto en el grupo activo:
   * se cambia con la pestaña de arriba, sin abrir un grupo al lado.
   */
  function openTerminal(
    key: string,
    name: string,
    cwd: string | undefined,
    command: string,
    viewColumn: vscode.ViewColumn = vscode.ViewColumn.Active
  ): void {
    let known: vscode.Terminal | undefined = sessionTerminals.get(key);
    try {
      if (known && known.exitStatus === undefined) {
        known.show();
        return;
      }
    } catch {
      // Terminal destruida sin pasar por `onDidCloseTerminal`: la entrada del mapa está muerta.
      known = undefined;
    }
    if (known) {
      // Proceso terminado pero la pestaña sigue: se cierra para no dejar una muerta al lado.
      known.dispose();
    }
    sessionTerminals.delete(key);
    // Terminal viva de antes (abierta a mano o antes de recargar el host): se adopta.
    const live = name === "claude" ? claudeTerminal() : runningTerminal(name);
    if (live) {
      sessionTerminals.set(key, live);
      live.show();
      return;
    }
    const location = { viewColumn };
    const terminal = vscode.window.createTerminal({
      name, cwd, location,
      env: terminalEnv(command.split(" ")[0]),
    });
    terminal.show();
    terminal.sendText(command);
    sessionTerminals.set(key, terminal);
  }

  /** Terminal viva con alguno de esos nombres: también las abiertas a mano o antes de recargar. */
  function runningTerminal(...ids: string[]): vscode.Terminal | undefined {
    const names = ids.map((id) => id.toLowerCase());
    return vscode.window.terminals.find(
      (t) => t.exitStatus === undefined && names.includes(t.name.toLowerCase())
    );
  }

  /**
   * Último modo que dejamos en la terminal de Claude. Vale solo mientras el transcript
   * siga en la misma posición: en cuanto el CLI anota otro turno, manda el transcript.
   */
  let claudeModeMemo:
    | { sessionId: string; mode: string; offset: number | undefined }
    | undefined;

  /**
   * Terminal de la sesión viva de Claude. Claude pone a la terminal el `name` de su sesión,
   * así que el nombre "claude" se pierde: hay que probar también esos títulos.
   */
  function claudeTerminal(
    live = claudeLiveSessions(projectRoot())
  ): vscode.Terminal | undefined {
    const titles = live.map((session) => session.name).filter((name): name is string => !!name);
    return runningTerminal("claude", ...titles);
  }

  // shortcut: la detección es al activar; instalar un CLI después exige recargar la ventana.
  async function detectAgents(): Promise<void> {
    for (const id of SESSION_AGENTS) {
      if ((id === "codex" && desktopCodex()) || await commandExists(id)) {
        availableAgents.push(id);
      }
    }
    if (availableAgents.length === 0) {
      availableAgents.push("opencode");
    }
    const stored = context.globalState.get<SessionAgent>(SESSION_AGENT_KEY, "opencode");
    sessionAgent = availableAgents.includes(stored) ? stored : availableAgents[0];
    refresh();
  }

  /** Rota el selector de sesión entre los agentes instalados y lo guarda. */
  async function cycleAgent(delta: 1 | -1): Promise<void> {
    if (availableAgents.length < 2) {
      return;
    }
    const index = availableAgents.indexOf(sessionAgent);
    sessionAgent = availableAgents[(index + delta + availableAgents.length) % availableAgents.length];
    await context.globalState.update(SESSION_AGENT_KEY, sessionAgent);
    refresh();
  }

  const statsService = new StatsService();
  // Historial de prompts: fichero propio en el almacén global, nunca junto a la config de opencode.
  const promptStats = new PromptStatsService(
    path.join(context.globalStorageUri.fsPath, "prompt-stats.json")
  );
  let promptMonitor: boolean = context.globalState.get<boolean>(PROMPT_MONITOR, false);
  let lastPromptSnapshot: PromptStatsSnapshot | undefined;
  let promptBusy = false;
  let promptPending = false;
  const contextService = new ContextWindowService();
  // Contexto y límites no tienen vista propia: pintan en la webview de voz (`VozPanel`).
  const contextView = new ContextController(
    () => void refreshStats(true),
    () => void compactSession()
  );
  const connectorsService = new ConnectorService(opencodeApi);

  // ── Límites de consumo ───────────────────────────────────────────────────
  // El temporizador vive lo que la webview de voz: se arma al ready y se apaga al cerrarla.
  // `limitsViewOpen` = esa webview está viva y lista.
  let limitsViewOpen = false;
  // Agente de sesión con el que se armó la vista: `refresh()` la rearma solo si cambia.
  let limitsAgent: SessionAgent | undefined;
  const limitsView = new LimitsController(
    () => {
      limitsViewOpen = true;
      armLimitsTimer();
      void refreshLimits();
    },
    () => void refreshLimits(true),
    (plan) => void setGoPlan(plan),
    () => void askAnthropicAdminKey(),
    () => {
      limitsViewOpen = false;
      stopLimitsTimer();
    },
    context.globalState
  );

  /** Ids de proveedor activados en el panel: saneados y solo con adaptador conocido. */
  function limitsProviderIds(): string[] {
    return sanitizeLimitsIds(
      vscode.workspace.getConfiguration("opencodeAgents").get<unknown>("limitsProviders", [])
    );
  }

  /** Ids de la vista: con Claude o Codex de agente de sesión, solo el plan de su cuenta. */
  function limitsViewIds(): string[] {
    return sessionAgent === "opencode" ? limitsProviderIds() : [sessionAgent];
  }

  function goPlanSetting(): "go" | "go-plus" {
    return vscode.workspace.getConfiguration("opencodeAgents").get<string>("goPlan") === "go-plus"
      ? "go-plus"
      : "go";
  }

  let limitsTimer: ReturnType<typeof setInterval> | undefined;
  function stopLimitsTimer(): void {
    if (limitsTimer) {
      clearInterval(limitsTimer);
      limitsTimer = undefined;
    }
  }
  /** Sondeo de 10 min: solo con la vista abierta y lista de proveedores no vacía. */
  function armLimitsTimer(): void {
    stopLimitsTimer();
    limitsAgent = sessionAgent;
    if (!limitsViewOpen || limitsViewIds().length === 0) {
      return;
    }
    limitsTimer = setInterval(() => {
      // Doble seguro: si la vista se cerró sin evento, este tick no hace nada.
      if (!limitsViewOpen) {
        stopLimitsTimer();
        return;
      }
      void refreshLimits();
    }, 10 * 60 * 1000);
  }
  context.subscriptions.push({ dispose: () => limitsTimer && clearInterval(limitsTimer) });

  // ── Generador de imágenes compartido con los agentes ────────────────────
  // El flag lo pone el panel; aquí solo se revalida cada 5 s y se repinta el mando.
  let imageShareOn = isImageShareEnabled(context);

  /**
   * Tarjeta «GENERANDO IMAGEN» del MCP: otro proceso deja `imagen-trabajando.json`.
   * Si el proceso muere a mitad, el sello de tiempo caduca la tarjeta.
   */
  function checkImageMcpWork(): void {
    checkImageWork("imagen-mcp");
  }
  // Sondeo corto (solo stat; lee el JSON si cambió): `watchFile` a 1 s se comía las
  // generaciones breves y el renombrado atómico en Windows no avisa siempre.
  let lastWorkStamp = "";
  const workTimer = setInterval(() => {
    let stamp = "";
    try {
      const st = statSync(workFile());
      stamp = `${st.mtimeMs}:${st.size}`;
    } catch {
      stamp = "";
    }
    if (stamp !== lastWorkStamp) {
      lastWorkStamp = stamp;
      checkImageMcpWork();
    }
  }, 300);
  context.subscriptions.push({ dispose: () => clearInterval(workTimer) });
  checkImageMcpWork();

  async function probeImageShare(): Promise<void> {
    // Restos del MCP: si murió a mitad, la tarjeta se apaga aquí.
    checkImageMcpWork();
    // Se guarda antes de revalidar: el aviso a los oyentes ya deja `imageShareOn` al día.
    const wasOn = imageShareOn;
    const next = await refreshImageShare(context);
    imageShareOn = next.on;
    if (next.on !== wasOn) {
      updateExplorer(buildExplorerData());
      ImageGenPanel.current?.notifyChanged();
      if (wasOn && !next.on) {
        void vscode.window.showWarningMessage(
          "Generador de imágenes: se dejó de compartir. " + next.detail
        );
      }
    }
  }
  const imageShareTimer = setInterval(() => void probeImageShare().catch(() => undefined), 5000);
  context.subscriptions.push(
    { dispose: () => clearInterval(imageShareTimer) },
    // El interruptor del panel surte efecto al instante: el sondeo tardaría 5 s.
    onImageShareChange((on) => {
      imageShareOn = on;
      updateExplorer(buildExplorerData());
    })
  );

  // ── Mente local: brillo del botón del Explorador ─────────────────────────
  // Se sondea el servidor, no los ajustes: encendida y parada es un estado válido.
  let menteLocalOn = false;
  async function probeMenteLocal(): Promise<void> {
    let on = false;
    try {
      await ollamaVersion(readSettings(context).baseURL);
      on = true;
    } catch {
      on = false;
    }
    if (on !== menteLocalOn) {
      menteLocalOn = on;
      updateExplorer(buildExplorerData());
      void ChatbotPanel.current?.refresh();
      if (on) {
        // Traducción encendida al cerrar VS Code: un intento cada vez que Ollama pasa a responder.
        void autoEncenderTraduccion(context)
          .then((cambio) => {
            if (cambio) {
              void refreshMenteLocalPanel().catch(() => undefined);
              TraduccionPanel.current?.refresh();
            }
          })
          .catch(() => undefined);
      }
    }
  }
  const menteLocalTimer = setInterval(probeMenteLocal, 5000);
  void probeMenteLocal().catch(() => undefined);
  context.subscriptions.push(
    { dispose: () => clearInterval(menteLocalTimer) },
    // El servicio de traducción vive con la sesión: se para al desactivar la extensión.
    { dispose: () => void stopTranslation() }
  );

  // ── Radar de noticias ─────────────────────────────────────────────────────
  // Una pasada al activar si ha pasado el intervalo, y otra cada
  // `radar.intervalMinutes` con la ventana viva. Sin base de datos el servicio lo dice y
  // espera: no hay bucle de reintentos.
  const radar = new RadarService(context);
  radarService = radar;

  /** Intervalo vigente en ms; el ajuste garantiza el mínimo de 15 minutos. */
  function radarIntervaloMs(): number {
    const minutos = vscode.workspace.getConfiguration("opencodeAgents").get<number>("radar.intervalMinutes", 60);
    return Math.max(15, Number.isFinite(minutos) ? minutos : 60) * 60_000;
  }

  function radarActivo(): boolean {
    return vscode.workspace.getConfiguration("opencodeAgents").get<boolean>("radar.activo", false);
  }

  function radarToca(): boolean {
    return radarActivo() && Date.now() - (radar.ultimaPasada() ?? 0) >= radarIntervaloMs();
  }

  let radarTimer: ReturnType<typeof setTimeout> | undefined;
  /** Pasada de arranque retrasada: se cancela al re-armar o al apagar el radar. */
  let radarArranque: ReturnType<typeof setTimeout> | undefined;

  /**
   * Re-arma la espera con el intervalo configurado: cambiar `radar.*` surte efecto sin
   * recargar la ventana. `setTimeout` encadenado, no `setInterval`: el intervalo se
   * relee en cada vuelta. Apagado no deja temporizador. Con `comprobarAhora`, una
   * pasada vencida sale sin esperar.
   */
  function rearmarRadar(comprobarAhora = false): void {
    if (radarTimer) {
      clearTimeout(radarTimer);
      radarTimer = undefined;
    }
    if (radarArranque) {
      clearTimeout(radarArranque);
      radarArranque = undefined;
    }
    if (!radarActivo()) {
      return;
    }
    radarTimer = setTimeout(() => {
      radarTimer = undefined;
      if (radarToca()) {
        void radar.sync(false);
      }
      rearmarRadar();
    }, radarIntervaloMs());
    if (comprobarAhora && radarToca()) {
      void radar.sync(false);
    }
  }
  rearmarRadar();
  if (radarToca()) {
    // Retraso corto: no competir con el arranque de la ventana.
    radarArranque = setTimeout(() => {
      radarArranque = undefined;
      void radar.sync(false);
    }, 15_000);
  }
  context.subscriptions.push({
    dispose: () => {
      if (radarTimer) {
        clearTimeout(radarTimer);
      }
      if (radarArranque) {
        clearTimeout(radarArranque);
      }
    },
  });

  const ANTHROPIC_ADMIN_KEY = "opencodeAgents.limits.anthropicAdminKey";
  // La clave Admin se lee de `secrets` al activar; el primer sondeo espera a tenerla.
  const anthropicKeyReady: Promise<void> = Promise.resolve(context.secrets.get(ANTHROPIC_ADMIN_KEY)).then(
    (key) => setAnthropicAdminKey(key),
    () => undefined
  );

  /**
   * Botón llave de la tarjeta Anthropic: pide la clave Admin, la valida con el informe
   * de costes y la guarda en `secrets`. Vacío borra la guardada. La clave no se loguea
   * ni viaja al webview.
   */
  async function askAnthropicAdminKey(): Promise<void> {
    const value = await vscode.window.showInputBox({
      password: true,
      prompt: "Clave Admin de Anthropic (se guarda en el almacén de secretos). Vacío: borrar la guardada.",
      placeHolder: "sk-ant-admin…",
      ignoreFocusOut: true,
    });
    // Cancelado: no se toca nada.
    if (value === undefined) {
      return;
    }
    const secret = value.trim();
    if (secret) {
      const status = await checkAnthropicAdminKey(secret);
      if (status !== "ok") {
        void vscode.window.showErrorMessage(
          status === "no"
            ? "La clave Admin de Anthropic no es válida o no tiene permiso. No se ha guardado."
            : "No se pudo consultar Anthropic. La clave no se ha guardado."
        );
        return;
      }
      await context.secrets.store(ANTHROPIC_ADMIN_KEY, secret);
    } else {
      await context.secrets.delete(ANTHROPIC_ADMIN_KEY);
    }
    setAnthropicAdminKey(secret || undefined);
    void refreshLimits(true);
  }

  async function refreshLimits(force = false): Promise<void> {
    const agent = sessionAgent;
    await anthropicKeyReady;
    if (agent !== sessionAgent) return;
    const providers = await collectLimits(limitsViewIds(), {
      goPlan: goPlanSetting(),
      force,
      api: opencodeApi,
    });
    // El agente de sesión cambió durante la recogida: esta lista ya no es la de la vista.
    if (agent !== sessionAgent) {
      return;
    }
    limitsView.update(providers);
  }

  async function setGoPlan(plan: "go" | "go-plus"): Promise<void> {
    // La caché de `collectLimits` incluye el plan: cambiarlo ya fuerza la recolección.
    await vscode.workspace
      .getConfiguration("opencodeAgents")
      .update("goPlan", plan, vscode.ConfigurationTarget.Global);
    void refreshLimits();
  }

  /** Pinta Conectores ya con lo sondeado (caché de 10 min) o `false`: sin esperar a la red. */
  function applyCachedLimits(data: ConnectorsData): void {
    const on = new Set(limitsProviderIds());
    for (const entry of data.connectors) {
      const pid = entry.providerId || entry.id;
      entry.limitsOn = on.has(pid);
      entry.limitsSupported = entry.configured ? supportsLimitsCached(pid) : false;
    }
  }

  /**
   * Sondas reales (Copilot canjea token: segundos). Devuelve si algo cambió; el
   * panel se repinta entonces por encima del pintado inmediato de `applyCachedLimits`.
   */
  async function decorateConnectorLimits(data: ConnectorsData): Promise<boolean> {
    const on = new Set(limitsProviderIds());
    let changed = false;
    await Promise.all(
      data.connectors.map(async (entry) => {
        const pid = entry.providerId || entry.id;
        entry.limitsOn = on.has(pid);
        const next = entry.configured ? await supportsLimits(pid, opencodeApi) : false;
        if (next !== entry.limitsSupported) {
          entry.limitsSupported = next;
          changed = true;
        }
      })
    );
    return changed;
  }

  let baselines: BaselineMap = loadBaselines(context);
  let display: StatsSnapshot | undefined;
  let lastKey = "";
  let lastRaw: StatsSnapshot | undefined;
  let agentList: AgentList = { global: [], project: [], builtins: [] };
  let catalogData: { mcp: McpServer[]; skills: SkillInfo[]; plugins: PluginInfo[] } = {
    mcp: [],
    skills: [],
    plugins: [],
  };
  let autoAccept = false;
  let models: ModelEntry[] = [];
  /** Grupos persistidos; sin ninguno válido se migra la lista plana de favoritos de siempre. */
  function loadFavoriteGroups(): FavoriteGroup[] {
    const stored = context.globalState.get<FavoriteGroup[]>(FAVORITE_GROUPS);
    const groups = Array.isArray(stored)
      ? stored
          .filter((g) => g && typeof g.name === "string" && Array.isArray(g.ids))
          .map((g) => ({
            name: g.name,
            ids: g.ids.filter((id): id is string => typeof id === "string"),
          }))
      : [];
    if (groups.length > 0) {
      return groups;
    }
    const flat = context.globalState.get<string[]>(FAVORITE_MODELS, []);
    return [
      {
        name: "Favoritos",
        ids: Array.isArray(flat) ? flat.filter((id): id is string => typeof id === "string") : [],
      },
    ];
  }
  // Grupos de favoritos (pestañas del tablero). La clave plana `favoriteModels` se sigue
  // escribiendo con la unión de todos los grupos, por compatibilidad con versiones anteriores.
  const favoriteGroups: FavoriteGroup[] = loadFavoriteGroups();
  /** Índice del grupo activo a partir del nombre persistido; 0 si no casa. */
  function resolveActiveGroup(): number {
    const name = context.globalState.get<string>(ASSIGN_GROUP, "");
    const index = favoriteGroups.findIndex((g) => g.name === name);
    return index < 0 ? 0 : index;
  }
  let activeGroup = resolveActiveGroup();
  /** Guarda los grupos, refresca la clave plana (unión deduplicada) y el índice activo. */
  async function saveFavoriteGroups(): Promise<void> {
    await context.globalState.update(FAVORITE_GROUPS, favoriteGroups);
    await context.globalState.update(
      FAVORITE_MODELS,
      [...new Set(favoriteGroups.flatMap((g) => g.ids))]
    );
    activeGroup = resolveActiveGroup();
  }
  /** Nombre libre entre los grupos (sin contar el propio índice); repetido, añade sufijo. */
  function uniqueGroupName(base: string, except = -1): string {
    const taken = new Set(favoriteGroups.filter((_, i) => i !== except).map((g) => g.name));
    if (!taken.has(base)) {
      return base;
    }
    let n = 2;
    while (taken.has(`${base} ${n}`)) {
      n++;
    }
    return `${base} ${n}`;
  }
  /** «Grupo N» con el primer número libre. */
  function nextGroupName(): string {
    let n = 1;
    while (favoriteGroups.some((g) => g.name === `Grupo ${n}`)) {
      n++;
    }
    return `Grupo ${n}`;
  }
  // Configuraciones de asignación (pestañas del tablero): cada una guarda el mapa completo
  // agente→modelo y, al cambiar de activa, se escribe en los `.md`.
  /** Perfiles persistidos; caen los sin nombre, se deduplican con sufijo y se descartan modelos que no sean texto. */
  function loadAssignProfiles(): AssignProfile[] {
    const stored = context.globalState.get<AssignProfile[]>(ASSIGN_PROFILES);
    const profiles: AssignProfile[] = [];
    for (const p of Array.isArray(stored) ? stored : []) {
      if (!p || typeof p.name !== "string" || p.name.trim() === "") {
        continue;
      }
      // El activo se persigue por nombre: dos iguales dejarían el primero ganador al casar.
      const taken = new Set(profiles.map((q) => q.name));
      let name = p.name;
      for (let n = 2; taken.has(name); n++) {
        name = `${p.name} ${n}`;
      }
      profiles.push({
        name,
        assignments: Object.fromEntries(
          p.assignments && typeof p.assignments === "object"
            ? Object.entries(p.assignments).filter(([, v]) => typeof v === "string")
            : []
        ),
      });
    }
    return profiles;
  }
  const assignProfiles: AssignProfile[] = loadAssignProfiles();
  /** Índice del perfil activo a partir del nombre persistido; 0 si no casa. */
  function resolveActiveProfile(): number {
    const name = context.globalState.get<string>(ASSIGN_PROFILE, "");
    const index = assignProfiles.findIndex((p) => p.name === name);
    return index < 0 ? 0 : index;
  }
  let activeProfile = resolveActiveProfile();
  // Cadena de escrituras en masa: dos `selectProfile` seguidos no entrelazan sus aplicaciones.
  let profileWrite: Promise<void> = Promise.resolve();
  /** Guarda los perfiles y vuelve a resolver el índice activo por nombre. */
  async function saveAssignProfiles(): Promise<void> {
    await context.globalState.update(ASSIGN_PROFILES, assignProfiles);
    activeProfile = resolveActiveProfile();
  }
  /** Nombre libre entre los perfiles (sin contar el propio índice); repetido, añade sufijo. */
  function uniqueProfileName(base: string, except = -1): string {
    const taken = new Set(assignProfiles.filter((_, i) => i !== except).map((p) => p.name));
    if (!taken.has(base)) {
      return base;
    }
    let n = 2;
    while (taken.has(`${base} ${n}`)) {
      n++;
    }
    return `${base} ${n}`;
  }
  /** «Configuración N» con el primer número libre. */
  function nextProfileName(): string {
    let n = 1;
    while (assignProfiles.some((p) => p.name === `Configuración ${n}`)) {
      n++;
    }
    return `Configuración ${n}`;
  }
  // Vista del tablero de asignación: el buscador y los conectores apagados sobreviven al cierre.
  let assignSearch: string = context.globalState.get<string>(ASSIGN_SEARCH, "");
  let assignProvidersOff: string[] = context.globalState.get<string[]>(ASSIGN_PROVIDERS_OFF, []);
  // Agente con el que se abrió el tablero: decide qué datos pinta y cuándo se cierra.
  let assignKind: SessionAgent = "opencode";
  // Modelos de Anthropic de models.dev: se leen al abrir el tablero de Claude, no en cada repintado.
  let claudeCatalog: Record<string, RegistryModel> | undefined;
  // Lo mismo con los modelos de Codex (`model/list`).
  let codexCatalog: CodexModel[] = [];
  // Nombres visibles de `agy models`.
  let agyCatalog: string[] = [];
  // El catálogo de Codex se consulta al refrescar, fuera del sondeo de actividad.
  let codexCatalogCache: { root: string | undefined; skills: ExplorerCatalogItem[]; mcp: ExplorerCatalogItem[] } | undefined;
  let codexCatalogSeq = 0;
  // Vista del panel de conectores: selección y buscador sobreviven al cierre.
  let connectorsSearch: string = context.globalState.get<string>(CONNECTORS_SEARCH, "");
  let connectorsSelected: string = context.globalState.get<string>(CONNECTORS_SELECTED, "");
  let connectorsData: ConnectorsData | undefined;
  let connectorAttempt:
    | { id: string; attemptID: string; kind: "oauth" | "command"; timer?: ReturnType<typeof setTimeout> }
    | undefined;

  const refresh = () => {
    // El tablero es del agente con el que se abrió: cambiar de agente de sesión lo cierra.
    if (sessionAgent !== assignKind) {
      AssignPanel.close();
    }
    if (sessionAgent !== "opencode") {
      ConnectorsPanel.close();
    }
    // Otro agente de sesión cambia la lista de Límites (con Claude o Codex, solo su plan).
    if (limitsViewOpen && sessionAgent !== limitsAgent) {
      armLimitsTimer();
      void refreshLimits();
    }
    void refreshAgents();
    void refreshCatalog();
    void refreshModels();
    void refreshStats(true);
    updateExplorer(buildExplorerData());
    // Con el monitor apagado y la pestaña cerrada no hay nada que releer: se ahorra el escaneo.
    if (promptMonitor || PromptStatsPanel.current) {
      void refreshPrompts();
    }
  };

  /** Agente en la forma que pinta el explorador, con su actividad en vivo. */
  function explorerAgent(agent: Agent, sessionTokens: Map<string, number>): ExplorerAgent {
    const act = display?.agents.find((a) => a.agent === agent.name);
    const mode = agent.frontmatter.mode;
    // Sin mode, el explorador solo distingue integrado o primary; "all" se pinta como primary.
    const fallback: ExplorerAgent["mode"] = agent.source === "builtin" ? "builtin" : "primary";
    return {
      name: agent.name,
      mode: mode === "subagent" ? "subagent" : mode === "primary" ? "primary" : fallback,
      scope: agent.source === "builtin" ? "builtin" : agent.scope,
      description: agent.frontmatter.description,
      model: agent.frontmatter.model,
      color: agent.frontmatter.color,
      disabled: agent.frontmatter.disable === true,
      shadowed: agent.shadowed,
      overriddenBy: agent.overriddenBy,
      filePath: agent.filePath,
      ...(agent.source === "file" || agent.source === "inline" ? { source: agent.source } : {}),
      working: act?.working === true,
      streaming: act?.streaming === true,
      tokens: act?.tokens.total ?? 0,
      // El histórico es el total (ya con el reinicio de contadores aplicado); la sesión, la
      // última suya en la BD, que no pasa por el reinicio. Sin dato, 0.
      tokensTotal: act?.tokens.total ?? 0,
      tokensSession: sessionTokens.get(agent.name) ?? 0,
      workMs: act?.workMs ?? 0,
      cost: act?.cost ?? 0,
    };
  }

  /** Sesión más reciente del proyecto abierto; sin carpeta abierta, ninguna. */
  function pickSession(snapshot: StatsSnapshot): SessionInfo | undefined {
    const root = projectRoot();
    return (snapshot.sessions ?? [])
      .filter((s) => !s.parentId && !!root && isSamePath(s.directory, root))
      // `time_viewed` es la que pisa el TUI al mirar la sesión: con dos terminales gana la
      // que el usuario tiene delante; si no hay viewing (esquema viejo), vale `updated`.
      .sort((a, b) => Math.max(b.viewed, b.updated) - Math.max(a.viewed, a.updated))[0];
  }

  /**
   * Sesión de la TUI sobre la que actuar: las pestañas abiertas de esta carpeta, no la
   * primera fila por `time_updated` de la BD. Sin `tabs.json`, cae a la sesión medida.
   * Cancelar el selector no avisa; «no hay sesión» sí.
   */
  async function liveSession(): Promise<{ id: string; title: string } | undefined> {
    const root = projectRoot();
    if (!root) {
      void vscode.window.showWarningMessage(
        "opencode: abre una carpeta del proyecto para activar un agente en la sesión."
      );
      return undefined;
    }
    let snapshot = lastRaw ?? (await statsService.collect());
    const rootSessionsOf = (raw: StatsSnapshot) =>
      (raw.sessions ?? []).filter((s) => !s.parentId && isSamePath(s.directory, root));
    const { found, ids } = readTuiTabs(root);
    const abiertas = new Set(ids);
    let rootSessions = rootSessionsOf(snapshot);
    // `lastRaw` puede ir un sondeo por detrás: si una pestaña abierta no está en el
    // snapshot, se relee la BD antes de decidir (nunca actuar sobre la pestaña vieja).
    if (abiertas.size && [...abiertas].some((id) => !rootSessions.some((s) => s.id === id))) {
      snapshot = await statsService.collect();
      rootSessions = rootSessionsOf(snapshot);
    }
    const candidates = rootSessions.filter((s) => abiertas.has(s.id));
    if (candidates.length === 1) {
      return { id: candidates[0].id, title: candidates[0].title };
    }
    if (candidates.length > 1) {
      const running = await runningSessionIds();
      const enMarcha = candidates.filter((s) => running.has(s.id));
      if (enMarcha.length === 1) {
        return { id: enMarcha[0].id, title: enMarcha[0].title };
      }
      const items = [...candidates]
        .sort((a, b) => b.updated - a.updated)
        .map((s) => ({
          label: s.title || s.id,
          description: `${s.agent} · ${s.model || "—"} · ${formatRelative(s.updated)}${
            running.has(s.id) ? " · en marcha" : ""
          }`,
          session: s,
        }));
      const picked = await vscode.window.showQuickPick(items, {
        title: "SESIÓN",
        placeHolder: "¿En qué sesión de la TUI?",
      });
      return picked ? { id: picked.session.id, title: picked.session.title } : undefined;
    }
    // Hay `tabs.json` pero ninguna pestaña de esta carpeta: la TUI no tiene sesión abierta aquí.
    if (!found) {
      const medida = contextView.currentSessionId();
      if (medida) {
        return { id: medida, title: rootSessions.find((s) => s.id === medida)?.title ?? "" };
      }
    }
    return sinSesion();
  }

  /** Aviso único de «no hay sesión»; devuelve undefined para el llamador. */
  function sinSesion(): undefined {
    void vscode.window.showWarningMessage(
      "opencode: no hay ninguna sesión abierta en la TUI de esta carpeta; en la pantalla inicial no hay sesión que activar."
    );
    return undefined;
  }

  /**
   * Proyectos y sesiones de opencode para la pestaña SESIONES: sesiones raíz agrupadas por
   * su carpeta, de la más nueva a la más vieja, con las pestañas de la TUI marcadas como activas.
   */
  async function sessionGroups(): Promise<{ groups: SessionGroup[]; error?: string }> {
    const snapshot = lastRaw ?? (await statsService.collect());
    if (!snapshot.ok) {
      return { groups: [], error: "No se pudieron leer las sesiones de opencode." };
    }
    const porCarpeta = new Map<string, SessionInfo[]>();
    for (const session of snapshot.sessions) {
      // Los subagentes cuelgan de su padre y no son un destino; sin carpeta no hay proyecto.
      if (session.parentId || !session.directory) {
        continue;
      }
      const lista = porCarpeta.get(session.directory);
      if (lista) {
        lista.push(session);
      } else {
        porCarpeta.set(session.directory, [session]);
      }
    }
    const grupos: Array<{ group: SessionGroup; latest: number }> = [];
    for (const [dir, sesiones] of porCarpeta) {
      const activas = new Set(readTuiTabs(dir).ids);
      // La más nueva arriba; las activas no se adelantan, solo llevan su punto.
      const ordenadas = [...sesiones].sort((a, b) => b.updated - a.updated);
      grupos.push({
        // El proyecto se ordena por su sesión más reciente.
        latest: ordenadas[0].updated,
        group: {
          dir,
          name: path.basename(dir) || dir,
          sessions: ordenadas.slice(0, 50).map((s) => ({
            id: s.id,
            title: s.title || s.id,
            active: activas.has(s.id),
            updated: s.updated,
          })),
        },
      });
    }
    grupos.sort((a, b) => b.latest - a.latest);
    return { groups: grupos.slice(0, 50).map((g) => g.group) };
  }

  /**
   * Proyectos conocidos para los desplegables del TO_DO: carpetas de opencode, de Claude, de Codex
   * y de VS Code (abiertas y recientes). Cada fuente falla por su cuenta y se omite sin ruido.
   */
  async function todoProyectosConocidos(): Promise<string[]> {
    const dirs: string[] = [];
    try {
      dirs.push(...(await sessionGroups()).groups.map((g) => g.dir));
    } catch {
      /* sin opencode o sin base */
    }
    try {
      dirs.push(...claudeSessionGroups().groups.map((g) => g.dir));
    } catch {
      /* sin Claude */
    }
    if (availableAgents.includes("codex")) {
      try {
        dirs.push(...(await codexSessionGroups()).groups.map((g) => g.dir));
      } catch {
        /* sin Codex */
      }
    }
    if (availableAgents.includes("agy")) {
      dirs.push(...agySessionGroups().groups.map((g) => g.dir));
    }
    for (const f of vscode.workspace.workspaceFolders ?? []) {
      if (f.uri.scheme === "file") {
        dirs.push(f.uri.fsPath);
      }
    }
    try {
      // Comando interno de VS Code: puede cambiar o no existir.
      const rec = await vscode.commands.executeCommand<{
        workspaces?: Array<{ folderUri?: vscode.Uri }>;
      }>("_workbench.getRecentlyOpened");
      for (const w of rec?.workspaces ?? []) {
        if (w.folderUri && w.folderUri.scheme === "file") {
          dirs.push(w.folderUri.fsPath);
        }
      }
    } catch {
      /* recientes no disponibles */
    }
    return dirs;
  }

  /**
   * Retoma una sesión de opencode en su carpeta, en la columna de la izquierda: el árbol vive
   * a la derecha y la terminal no debe abrirse dentro del grupo del panel.
   */
  function openOpencodeSession(id: string, directory: string, title: string): void {
    const corto = title.trim().slice(0, 40) || id;
    // El prefijo del nombre impide que `runningTerminal("opencode")` adopte esta terminal.
    openTerminal(
      "ses:" + id,
      "opencode · " + corto,
      directory,
      "opencode -s " + id,
      vscode.ViewColumn.One
    );
  }

  /** Retoma una sesión de Claude en su carpeta, a la izquierda del árbol de sesiones. */
  function openClaudeSession(id: string, directory: string, title: string): void {
    const corto = title.trim().slice(0, 40) || id;
    openTerminal("ses:" + id, "claude · " + corto, directory, "claude --resume " + id, vscode.ViewColumn.One);
  }

  /** Retoma una sesión de Codex en su carpeta; el id ya lo ha validado el panel. */
  function openCodexSession(id: string, directory: string, title: string): void {
    const corto = title.trim().slice(0, 40) || id;
    openTerminal("ses:" + id, "codex · " + corto, directory, "codex resume " + id, vscode.ViewColumn.One);
  }

  /** Retoma una conversación de Antigravity en su carpeta. */
  function openAgySession(id: string, directory: string, title: string): void {
    if (!isAgySessionId(id)) return;
    const corto = title.trim().slice(0, 40) || id;
    openTerminal("ses:" + id, "agy · " + corto, directory, "agy --conversation " + id, vscode.ViewColumn.One);
  }

  /**
   * Manda un prompt a la sesión viva de la TUI por el servidor, sin teclear en ninguna
   * terminal: es el camino cuando opencode corre fuera de VS Code. Devuelve el título de la
   * sesión o undefined si no hay a qué enviarlo.
   *
   * Con Claude no hay servidor: se escribe en la consola de su proceso por PID
   * (`injectPrompt`, solo Windows) y se envía con un Enter. Con Codex va a la cola del hilo por
   * su app-server (ver `sendPromptToCodex`). Con agy, por consola como Claude
   * (`sendPromptToAgyConsole`).
   */
  async function sendPromptToLiveSession(text: string): Promise<string | undefined> {
    if (sessionAgent === "claude") return sendPromptToClaudeConsole(text);
    if (sessionAgent === "codex") return sendPromptToCodex(text);
    if (sessionAgent === "agy") return sendPromptToAgyConsole(text);
    const session = await liveSession();
    if (!session) return undefined;
    await opencodeApi("POST", `/api/session/${encodeURIComponent(session.id)}/prompt`, { text });
    return session.title || session.id;
  }

  /**
   * Encola el prompt en un hilo de Codex cargado en su demonio. No teclea nada, así que vale
   * con el hilo ocupado o con un diálogo abierto: entra al acabar el turno.
   * Siempre pregunta, aunque solo haya un hilo: el demonio lo mantiene cargado (`idle`) tras
   * cerrar su terminal, y enviar sin preguntar puede ir a una sesión sin nadie delante.
   * undefined = no se ha enviado y el llamador cae al portapapeles.
   */
  async function sendPromptToCodex(text: string): Promise<string | undefined> {
    const root = projectRoot();
    const limpio = sanearPrompt(text);
    if (!root || !limpio.trim()) return undefined;
    const live = await codexLiveThreads(root);
    if (live.length === 0) return undefined;
    const picked = await vscode.window.showQuickPick(
      live.map((t) => ({
        label: t.title,
        description: `${t.id.slice(0, 8)} · ${
          t.waiting ? "espera respuesta" : t.status === "active" ? "trabajando" : t.status === "idle" ? "libre" : "—"
        }`,
        thread: t,
      })),
      { title: "SESIÓN", placeHolder: "¿En qué sesión de Codex? Las cerradas hace poco siguen en la lista" }
    );
    if (!picked) return undefined;
    const thread = picked.thread;
    try {
      await codexQueuePrompt(thread.id, limpio);
    } catch (err) {
      void vscode.window.showWarningMessage(
        `Envío a Codex: ${err instanceof Error ? err.message : String(err)} El prompt queda en el portapapeles.`
      );
      return undefined;
    }
    return thread.title;
  }

  /**
   * Prompt a una sesión viva de Claude por la consola de su proceso (sirve fuera de VS Code).
   * undefined = no se ha enviado y el llamador cae al portapapeles.
   * La relectura de `claudeLiveSessions` NO detecta un fichero huérfano con el PID reciclado
   * (sigue existiendo): la protección real es la comprobación de `StartTime` en el script.
   * `preferSessionId` (el `sessionId` medido por el panel de Contexto, que es el nombre del
   * `.jsonl`) evita el QuickPick si coincide con una sesión viva.
   */
  async function sendPromptToClaudeConsole(
    text: string,
    preferSessionId?: string,
    /** Solo el dictado copia el texto al portapapeles si no se envía; COMPACTAR no copia nada. */
    porPortapapeles = true
  ): Promise<string | undefined> {
    if (process.platform !== "win32") return undefined;
    const live = claudeLiveSessions(projectRoot());
    if (live.length === 0) return undefined;
    const resto = porPortapapeles ? " El prompt queda en el portapapeles." : " No se ha enviado nada.";
    const etiqueta = (s: ClaudeLiveSession) => s.name || `sesión ${s.sessionId.slice(0, 8)}`;
    let session = live[0];
    const preferida = preferSessionId ? live.find((s) => s.sessionId === preferSessionId) : undefined;
    if (preferida) {
      session = preferida;
    } else if (live.length > 1) {
      const picked = await vscode.window.showQuickPick(
        live.map((s) => ({
          label: etiqueta(s),
          description: `${s.sessionId.slice(0, 8)} · ${s.status ?? "—"}`,
          session: s,
        })),
        { title: "SESIÓN", placeHolder: "¿En qué sesión de Claude?" }
      );
      if (!picked) return undefined;
      session = picked.session;
    }
    // Se relee justo antes: el `sessions/<pid>.json` puede haber cambiado (diálogo abierto) o
    // ser huérfano con el PID reciclado por otro programa, y el Enter lo ejecutaría.
    const fresca = claudeLiveSessions(projectRoot()).find(
      (s) => s.sessionId === session.sessionId && s.pid === session.pid
    );
    if (!fresca) {
      void vscode.window.showWarningMessage(
        "La sesión de Claude ya no está activa." + resto
      );
      return undefined;
    }
    // Solo con estados sin diálogo: con uno abierto (`waiting`, o cualquiera desconocido) el
    // Enter final confirmaría la opción seleccionada.
    if (fresca.status !== "idle" && fresca.status !== "busy") {
      void vscode.window.showWarningMessage(
        fresca.status === "waiting"
          ? "Claude tiene un diálogo abierto: contéstalo en su terminal." + resto
          : "No se puede confirmar que Claude esté libre para recibir texto." + resto
      );
      return undefined;
    }
    const res = await injectPrompt(
      path.join(context.extensionPath, "resources", "inyectar-consola.ps1"),
      "claude",
      fresca.pid,
      fresca.startedAt,
      text
    );
    if (!res.ok) {
      void vscode.window.showWarningMessage(
        `No se pudo enviar a Claude: ${res.error}` + resto
      );
      return undefined;
    }
    return etiqueta(session);
  }

  /**
   * Prompt a un `agy` vivo por la consola de su proceso, como con Claude. Falla cerrado: solo
   * con la conversación libre o sin conversación todavía.
   * undefined = no se ha enviado y el llamador cae al portapapeles.
   */
  async function sendPromptToAgyConsole(text: string): Promise<string | undefined> {
    if (process.platform !== "win32") return undefined;
    const live = agyLiveSessions(projectRoot());
    if (live.length === 0) return undefined;
    const resto = " El prompt queda en el portapapeles.";
    let session: AgyLiveSession = live[0];
    if (live.length > 1) {
      const estados = { libre: "libre", trabajando: "trabajando", espera: "espera respuesta", desconocido: "—" };
      const picked = await vscode.window.showQuickPick(
        live.map((s) => ({ label: s.title, description: `pid ${s.pid} · ${estados[s.state]}`, session: s })),
        { title: "SESIÓN", placeHolder: "¿En qué sesión de Antigravity?" }
      );
      if (!picked) return undefined;
      session = picked.session;
    }
    // Se relee justo antes: la conversación o su estado pueden haber cambiado.
    const fresca = agyLiveSessions(projectRoot()).find(
      (s) => s.pid === session.pid && s.startedAt === session.startedAt
    );
    if (fresca?.state !== "libre") {
      const motivo = !fresca
        ? "La sesión de Antigravity ya no está activa."
        : fresca.state === "espera"
          ? "Antigravity tiene un diálogo abierto: contéstalo en su terminal."
          : fresca.state === "trabajando"
            ? "Antigravity está trabajando."
            : "No se puede confirmar que Antigravity esté libre para recibir texto.";
      void vscode.window.showWarningMessage(motivo + resto);
      return undefined;
    }
    const res = await injectPrompt(
      path.join(context.extensionPath, "resources", "inyectar-consola.ps1"),
      "agy",
      fresca.pid,
      fresca.startedAt,
      text
    );
    if (!res.ok) {
      void vscode.window.showWarningMessage(`No se pudo enviar a Antigravity: ${res.error}` + resto);
      return undefined;
    }
    return fresca.title;
  }

  /** Sesiones con ejecución en marcha según `/api/session/active`; vacío si no responde. */
  async function runningSessionIds(): Promise<Set<string>> {
    try {
      const raw = await opencodeApi("GET", "/api/session/active");
      const body = JSON.parse(raw) as { data?: Record<string, { type?: string }> };
      return new Set(
        Object.entries(body.data ?? {})
          .filter(([, value]) => value?.type === "running")
          .map(([id]) => id)
      );
    } catch {
      return new Set();
    }
  }

  /** Compacta la conversación de la sesión medida en el panel: el equivalente a `/compact` del TUI. */
  async function compactSession(): Promise<void> {
    if (sessionAgent === "codex") {
      // Solo por la API y solo la sesión medida: la terminal `codex` podría tener otra (o un
      // shell, si la TUI ya salió).
      const measured = contextView.currentSessionId();
      if (!measured || !(await codexLiveThreads(projectRoot())).some((t) => t.id === measured)) {
        void vscode.window.showWarningMessage(
          "La sesión medida no está abierta en Codex: no se compacta."
        );
        return;
      }
      try {
        await codexCompact(measured);
        void vscode.window.setStatusBarMessage("opencode: compactación pedida a Codex.", 4000);
      } catch (err) {
        void vscode.window.showWarningMessage(
          `No se pudo compactar: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      return;
    }
    if (sessionAgent === "agy") {
      // La abierta por el botón de sesión y las retomadas desde Sesiones; con varias, solo la activa.
      const open = vscode.window.terminals.filter((t) => {
        const name = t.name.toLowerCase();
        return t.exitStatus === undefined && (name === "agy" || name.startsWith("agy · "));
      });
      const terminal = open.length === 1 ? open[0] : open.find((t) => t === vscode.window.activeTerminal);
      if (!terminal) {
        void vscode.window.showWarningMessage(
          open.length > 0
            ? "Hay varias sesiones de Antigravity abiertas: activa la terminal que quieras compactar."
            : "No hay ninguna terminal de Antigravity abierta que compactar."
        );
        return;
      }
      const cwd = (terminal.creationOptions as vscode.TerminalOptions).cwd ?? projectRoot();
      const dir = typeof cwd === "string" ? cwd : cwd?.fsPath;
      if (agyBusy(dir || os.homedir())) {
        // Con un diálogo abierto, el Enter lo confirmaría.
        void vscode.window.showWarningMessage(
          "Antigravity está trabajando o esperando respuesta, o no se ha podido comprobar: no se compacta."
        );
        return;
      }
      terminal.sendText("/compact");
      void vscode.window.setStatusBarMessage("opencode: compactación pedida a Antigravity.", 4000);
      return;
    }
    if (sessionAgent !== "opencode") {
      // En Claude `/compact` es un comando del TUI y no hay API local: se escribe en su terminal.
      const terminal = claudeTerminal();
      if (!terminal && process.platform === "win32") {
        // Claude fuera de VS Code: sin servidor, se escribe en la consola de su proceso. La
        // función avisa sola si falla, así que aquí no se duplica el aviso. Verificado con
        // Claude 2.1.310: el `/compact` de una línea, con su Enter, se ejecuta como comando
        // (el menú de autocompletado no se come el Enter); no hacen falta variantes.
        if (claudeLiveSessions(projectRoot()).length > 0) {
          const enviado = await sendPromptToClaudeConsole("/compact", contextView.currentSessionId(), false);
          if (enviado) {
            void vscode.window.setStatusBarMessage("opencode: compactación pedida a Claude.", 4000);
          }
          return;
        }
      }
      if (!terminal) {
        void vscode.window.showWarningMessage(
          "No hay ninguna terminal de Claude abierta que compactar."
        );
        return;
      }
      terminal.sendText("/compact");
      void vscode.window.setStatusBarMessage("opencode: compactación pedida a Claude.", 4000);
      return;
    }
    const id = contextView.currentSessionId();
    if (!id) {
      void vscode.window.showWarningMessage(
        "opencode: todavía no hay una sesión medida que compactar."
      );
      return;
    }
    try {
      // El endpoint exige cuerpo JSON: sin `-d` el CLI no lo manda y el servidor responde 400.
      await opencodeApi("POST", `/api/session/${id}/compact`, {});
      void vscode.window.setStatusBarMessage("opencode: compactación pedida a la sesión.", 4000);
    } catch (err) {
      void vscode.window.showErrorMessage(
        `No se pudo compactar: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  /** Skills guardadas, solo si son del proyecto abierto. */
  function codexCatalogNow() {
    return codexCatalogCache?.root === projectRoot() ? codexCatalogCache : undefined;
  }

  function currentCodexExplorer(): CodexExplorer {
    const catalog = codexCatalogNow();
    return codexExplorer(projectRoot(), catalog?.skills, catalog?.mcp);
  }

  /** `claudeData`/`codexData`/`agyData` ya calculadas (las de `refreshStats`): evitan volver a leer el disco. */
  function buildExplorerData(
    claudeData?: ClaudeExplorer,
    codexData?: CodexExplorer,
    agyData?: AgyExplorer
  ): ExplorerData {
    if (sessionAgent === "claude") {
      const claude = claudeData ?? claudeExplorer(projectRoot());
      return {
        hasProject: !!projectRoot(),
        agents: claude.agents,
        mcp: claude.mcp,
        skills: claude.skills,
        plugins: claude.plugins,
        // Claude no guarda coste ni duración de trabajo: solo entran sus tokens.
        totals: { tokens: claude.tokens.total, workMs: 0, cost: 0, working: claude.activity.length },
        autoAccept: claude.autoAccept,
        sessionAgent,
        sessionAgents: availableAgents,
        menteLocal: menteLocalOn,
        imageShare: imageShareOn,
      };
    }
    if (sessionAgent === "codex") {
      const codex = codexData ?? currentCodexExplorer();
      return {
        hasProject: !!projectRoot(),
        agents: codex.agents,
        mcp: codex.mcp,
        skills: codex.skills,
        plugins: codex.plugins,
        // Codex tampoco: sus rollouts solo traen tokens.
        totals: { tokens: codex.tokens.total, workMs: 0, cost: 0, working: codex.activity.length },
        autoAccept: codex.autoAccept,
        sessionAgent,
        sessionAgents: availableAgents,
        menteLocal: menteLocalOn,
        imageShare: imageShareOn,
      };
    }
    if (sessionAgent === "agy") {
      const { activity, ...agy } = agyData ?? agyExplorer(projectRoot());
      return {
        hasProject: !!projectRoot(),
        ...agy,
        // shortcut: sin tokens, hasta conocer el formato de sus conversaciones.
        totals: { tokens: 0, workMs: 0, cost: 0, working: activity.length },
        sessionAgent,
        sessionAgents: availableAgents,
        menteLocal: menteLocalOn,
        imageShare: imageShareOn,
      };
    }
    const totals = display?.totals;
    const root = projectRoot();
    // Mismo criterio que `pickSession`: la sesión de otro proyecto no cuenta en estas tarjetas.
    const sessionTokens = latestSessionTokens(
      (display?.sessions ?? []).filter((s) => !!root && isSamePath(s.directory, root))
    );
    return {
      hasProject: !!projectRoot(),
      agents: {
        project: agentList.project.map((a) => explorerAgent(a, sessionTokens)),
        global: agentList.global.map((a) => explorerAgent(a, sessionTokens)),
        builtin: agentList.builtins.map((a) => explorerAgent(a, sessionTokens)),
      },
      mcp: catalogData.mcp.map((s) => ({
        name: s.name,
        scope: s.scope,
        enabled: s.enabled,
        detail: s.liveOnly ? "consola de opencode" : s.type === "remote" ? "remote" : "local",
        filePath: s.filePath,
        // Solo el runtime lo conoce: no hay fichero donde alternarlo.
        toggleable: !s.liveOnly,
      })),
      skills: catalogData.skills.map((s) => ({
        name: s.name,
        scope: s.scope,
        enabled: s.enabled,
        detail: s.description,
        filePath: s.filePath,
      })),
      plugins: catalogData.plugins.map((p) => ({
        name: p.name,
        scope: p.scope,
        enabled: p.enabled,
        filePath: p.filePath,
      })),
      totals: {
        tokens: totals?.tokens.total ?? 0,
        workMs: totals?.workMs ?? 0,
        cost: totals?.cost ?? 0,
        working: display?.agents.filter((a) => a.working).length ?? 0,
      },
      autoAccept,
      sessionAgent,
      sessionAgents: availableAgents,
      menteLocal: menteLocalOn,
      imageShare: imageShareOn,
    };
  }

  function controlData(data: ExplorerData): ControlData {
    return {
      sessionAgent: data.sessionAgent,
      sessionAgents: data.sessionAgents,
      menteLocal: data.menteLocal,
      imageShare: data.imageShare,
    };
  }

  /** Un solo camino: cada repintado del Explorador repinta también la vista Control. */
  function updateExplorer(data?: ExplorerData): void {
    const snapshot = data ?? buildExplorerData();
    explorer.update(snapshot);
    control.update(controlData(snapshot));
  }

  /** Lista viva de opencode: `readConfigInfo` incluiría modelos vetados o deshabilitados. */
  async function refreshModels(): Promise<void> {
    if (sessionAgent !== "opencode") {
      // Los modelos de Claude y Codex solo los pide su tablero de asignación, al abrirse.
      return;
    }
    try {
      const raw = await opencodeApi("GET", "/api/model");
      const parsed = JSON.parse(raw) as { data?: ApiModel[] };
      if (!Array.isArray(parsed.data)) {
        throw new Error("respuesta sin lista de modelos");
      }
      models = parsed.data
        .filter(
          (m): m is ApiModel & { modelID: string; providerID: string } =>
            m.enabled !== false && !!m.providerID && !!m.modelID
        )
        .map((m) => {
          const entry: ModelEntry = {
            id: `${m.providerID}/${m.modelID}`,
            provider: m.providerID,
            model: m.modelID,
            name: m.name || m.modelID,
            // Gratis de verdad: la tarifa que publica opencode está a cero en todos los tramos.
            free: (m.cost ?? []).length > 0 && m.cost!.every((c) => c.input === 0 && c.output === 0),
          };
          // Precio del primer tramo en USD por millón: solo si opencode publica los dos números.
          const tier = m.cost?.[0];
          if (tier && Number.isFinite(tier.input) && Number.isFinite(tier.output)) {
            entry.cost = { input: tier.input!, output: tier.output! };
          }
          return entry;
        })
        .sort((a, b) => a.provider.localeCompare(b.provider) || a.name.localeCompare(b.name));
    } catch (err) {
      void vscode.window.showErrorMessage(
        `No se pudo leer la lista de modelos de opencode: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  /** Primera entrada del catálogo vivo cuyo modelo (sin proveedor) es `key`. */
  function liveModelByKey(key: string): ModelEntry | undefined {
    return models.find((m) => m.model === key);
  }

  /**
   * Modelos que ofrece el comparador: la unión de los grupos de favoritos en orden de grupo
   * (gana la primera aparición), resuelta contra el catálogo vivo. Lo que no está vivo se omite.
   */
  function compareModelList(): CompareModel[] {
    const list: CompareModel[] = [];
    const seen = new Set<string>();
    for (const id of favoriteGroups.flatMap((g) => g.ids)) {
      const favorite = models.find((m) => m.id === id);
      const entry = favorite && liveModelByKey(favorite.model);
      if (!entry || seen.has(entry.model)) {
        continue;
      }
      seen.add(entry.model);
      list.push({
        key: entry.model,
        id: entry.id,
        name: entry.name,
        provider: entry.provider,
        free: entry.free,
      });
    }
    return list;
  }

  /** Caché persistida de fichas; se tira lo que no sea un objeto con su `key`. */
  function readCompareCache(): Record<string, ModelSheet> {
    const stored = context.globalState.get<Record<string, unknown>>(MODEL_COMPARE_CACHE, {});
    const cache: Record<string, ModelSheet> = {};
    for (const value of Object.values(stored ?? {})) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        continue;
      }
      const sheet = value as ModelSheet;
      if (typeof sheet.key !== "string" || !sheet.key) {
        continue;
      }
      // Las tarjetas de Conectores y Asignación solo usan las cuatro notas: una ficha con
      // composites y sin exámenes también vale (y no se tira la sección).
      const benchlm = sheet.benchlm;
      if (!benchlm || !(Array.isArray(benchlm.exams) || benchlm.overall || benchlm.categories)) {
        delete sheet.benchlm;
      }
      cache[sheet.key] = sheet;
    }
    return cache;
  }

  /** Las cuatro notas de BenchLM por modelo, solo desde la caché: aquí no se gasta una lectura. */
  function benchlmScoresByKey(): Record<string, BenchlmScores> {
    const scores: Record<string, BenchlmScores> = {};
    for (const [key, sheet] of Object.entries(readCompareCache())) {
      const found = benchlmScores(sheet.benchlm);
      if (found) {
        scores[key] = found;
      }
    }
    return scores;
  }

  /** Guarda la caché del comparador podada a los modelos que el panel puede listar. */
  async function saveCompareCache(cache: Record<string, ModelSheet>): Promise<void> {
    const live = new Set(compareModelList().map((model) => model.key));
    for (const key of Object.keys(cache)) {
      if (!live.has(key)) {
        delete cache[key];
      }
    }
    await context.globalState.update(MODEL_COMPARE_CACHE, cache);
  }

  /** Lista, caché, si hay clave de BenchLM y los alias guardados. La clave no viaja: solo el booleano. */
  async function compareInit(): Promise<CompareInit> {
    const secret = await context.secrets.get(BENCHLM_KEY);
    return {
      models: compareModelList(),
      cache: readCompareCache(),
      benchlmKey: !!secret,
      aliases: readAliases(context.globalState.get(BENCHLM_ALIASES, {})),
    };
  }

  /** Pide la clave de BenchLM, la valida con `usage` y la guarda en el almacén de secretos. */
  async function askBenchlmKey(): Promise<void> {
    const value = await vscode.window.showInputBox({
      password: true,
      prompt: "Clave de BenchLM Data (se guarda en el almacén de secretos)",
      placeHolder: "bld_free_…",
    });
    const secret = value?.trim();
    // Cancelado o vacío: la que estaba guardada sigue siendo la que vale.
    if (!secret) {
      return;
    }
    const status = await checkBenchlmKey(secret);
    if (status !== "ok") {
      void vscode.window.showErrorMessage(
        status === "no" ? "La clave de BenchLM no es válida" : "No se pudo consultar BenchLM. La clave no se ha guardado."
      );
      return;
    }
    await context.secrets.store(BENCHLM_KEY, secret);
    void vscode.window.showInformationMessage("Clave de BenchLM guardada");
    void ModelComparePanel.current?.sendInit();
  }

  /** El ranking de BenchLM, en el navegador. */
  function openBenchlm(): void {
    void vscode.env.openExternal(vscode.Uri.parse("https://benchlm.ai"));
  }

  /** Resuelve las dos fichas (con BenchLM si hay clave), guarda la caché y devuelve lo que hay que pintar. */
  async function compareModels(keys: [string, string]): Promise<CompareResult> {
    try {
      await refreshModels();
    } catch {
      // `refreshModels` ya enseña su error: se compara con el catálogo que haya en memoria.
    }
    let registry: Registry | undefined;
    try {
      registry = await loadRegistry();
    } catch {
      // Sin BD ni caché de models.dev la ficha sale solo con los datos vivos.
      registry = undefined;
    }
    const secret = await context.secrets.get(BENCHLM_KEY);
    const aliases = readAliases(context.globalState.get(BENCHLM_ALIASES, {}));
    const cache = readCompareCache();
    const sheets: Array<ModelSheet | null> = [];
    for (const key of keys) {
      const entry = liveModelByKey(key);
      if (!entry) {
        sheets.push(null);
        continue;
      }
      const sheet = buildModelSheet(entry, registry?.[entry.provider]?.models?.[entry.model], key);
      if (secret) {
        // La caché vieja entra por si es fresca: `benchlmFor` la tira si ya pasó la semana.
        const saved = cache[sheet.key]?.benchlm;
        if (saved) {
          sheet.benchlm = saved;
        }
        // En serie: BenchLM limita a 30 peticiones por minuto y cada modelo gasta hasta dos lecturas.
        sheet.benchlm = await benchlmFor(sheet, secret, aliases[sheet.key]);
      }
      cache[sheet.key] = sheet;
      sheets.push(sheet);
    }
    if (sheets.some((sheet) => sheet)) {
      await saveCompareCache(cache);
    }
    return { sheets };
  }

  /**
   * Guarda (o borra, con alias vacío) el identificador de BenchLM del modelo y devuelve su ficha.
   * Con alias se consulta solo ese slug y se salta la caché de 7 días: lo acaba de escribir la
   * persona. Sin clave no se consulta nada.
   */
  async function aliasModel(key: string, alias: string): Promise<CompareAliasResult | undefined> {
    const entry = liveModelByKey(key);
    if (!entry) {
      return undefined;
    }
    const normalized = normalizeAlias(alias);
    const aliases = readAliases(context.globalState.get(BENCHLM_ALIASES, {}));
    if (normalized) {
      aliases[key] = normalized;
    } else {
      delete aliases[key];
    }
    await context.globalState.update(BENCHLM_ALIASES, aliases);

    const secret = await context.secrets.get(BENCHLM_KEY);
    const cache = readCompareCache();
    const saved = cache[key];
    if (!secret) {
      // La ficha guardada conserva lo de models.dev; sin ella se construye solo con lo vivo.
      const sheet = saved ?? buildModelSheet(entry, undefined, key);
      return { key, alias: normalized, sheet };
    }
    let registry: Registry | undefined;
    if (!saved) {
      try {
        registry = await loadRegistry();
      } catch {
        // Sin BD ni caché de models.dev la ficha sale solo con los datos vivos.
        registry = undefined;
      }
    }
    const sheet = saved ?? buildModelSheet(entry, registry?.[entry.provider]?.models?.[entry.model], key);
    sheet.benchlm = await benchlmFor(sheet, secret, normalized, true);
    cache[key] = sheet;
    await saveCompareCache(cache);
    return { key, alias: normalized, sheet };
  }

  /** Abre el comparador. Lee el catálogo vivo de opencode, así que es solo de opencode. */
  async function openModelComparePanel(): Promise<void> {
    if (sessionAgent !== "opencode") {
      void vscode.window.showWarningMessage("La comparación de modelos es solo de opencode.");
      return;
    }
    if (models.length === 0) {
      await refreshModels();
    }
    ModelComparePanel.open(context, {
      getInit: compareInit,
      onCompare: compareModels,
      onAlias: aliasModel,
      onBenchlmKey: askBenchlmKey,
      onOpenBenchlm: openBenchlm,
    });
  }

  async function refreshAgents(): Promise<void> {
    const showBuiltins = vscode.workspace
      .getConfiguration("opencodeAgents")
      .get<boolean>("showBuiltins", true);
    agentList = await listAgents(showBuiltins);
    updateExplorer(buildExplorerData());
    AssignPanel.current?.update(assignData());
  }

  /** Scope donde vive el override del integrado, si existe (project > global). */
  function builtinOverrideScope(name: string): Scope | undefined {
    if (agentList.project.some((a) => a.name === name)) {
      return "project";
    }
    return agentList.global.some((a) => a.name === name) ? "global" : undefined;
  }

  /** Lo que pinta el tablero abierto, según el agente con el que se abrió. */
  function assignData(agyData?: AgyExplorer): AssignData {
    if (assignKind === "agy") {
      return agyAssignData(agyData);
    }
    if (assignKind === "claude") {
      return claudeAssignData();
    }
    return assignKind === "codex" ? codexAssignData() : opencodeAssignData();
  }

  /** Subagentes de Antigravity y su sesión principal (`GEMINI`). */
  function agyAssignData(data: AgyExplorer = agyExplorer(projectRoot())): AssignData {
    const row = (agent: ExplorerAgent, scope: "project" | "global"): AssignAgent => {
      const label = scope === "project" ? "proyecto" : "global";
      const model = agent.model?.trim() ?? "";
      return {
        name: agent.name,
        scope,
        model: model === "inherit" ? "" : model,
        mode: "subagent",
        group: scope,
        detail:
          agent.description?.trim() ||
          (agent.shadowed ? `${label} · sombreado por proyecto` : label),
      };
    };
    const agents: AssignAgent[] = [
      ...data.agents.project.map((a) => row(a, "project")),
      ...data.agents.global.map((a) => row(a, "global")),
      {
        name: "GEMINI",
        scope: "builtin",
        model: agyMainModel(),
        mode: "primary",
        group: "project",
        detail: "sesión principal",
      },
    ];
    const entry = (model: string, provider: string, hint: string): AssignData["models"][number] => ({
      id: model,
      provider,
      model,
      name: model,
      free: false,
      hint,
    });
    const list: AssignData["models"] = [
      ...agyCatalog.map((m) => entry(m, "google", "solo GEMINI")),
      ...AGY_TIERS.map((m) => entry(m, "niveles", "solo subagentes")),
    ];
    for (const { model } of agents) {
      if (model && !list.some((m) => m.id === model)) {
        list.push(entry(model, "otros", "en uso"));
      }
    }
    return {
      kind: "agy",
      agents,
      models: list,
      favoriteGroups: [],
      activeGroup: 0,
      profiles: [],
      activeProfile: 0,
      search: "",
      disabledProviders: [],
    };
  }

  /** Subagentes de Codex (TOML propio) y su sesión principal (`CODEX`). */
  function codexAssignData(): AssignData {
    const { project, global } = codexSubagents(projectRoot());
    const row = (agent: ExplorerAgent, scope: "project" | "global"): AssignAgent => {
      const label = scope === "project" ? "proyecto" : "global";
      return {
        name: agent.name,
        scope,
        model: agent.model?.trim() ?? "",
        mode: "subagent",
        group: scope,
        detail:
          agent.description?.trim() ||
          (agent.shadowed ? `${label} · sombreado por proyecto` : label),
      };
    };
    const agents: AssignAgent[] = [
      ...project.map((a) => row(a, "project")),
      ...global.map((a) => row(a, "global")),
      {
        name: "CODEX",
        scope: "builtin",
        model: codexMainModel(),
        mode: "primary",
        group: "project",
        detail: "sesión principal",
      },
    ];
    const list: AssignData["models"] = codexCatalog.map((m) => ({
      id: m.id,
      provider: "openai",
      model: m.id,
      name: m.name,
      free: false,
      ...(m.isDefault ? { hint: "por defecto" } : {}),
    }));
    for (const { model } of agents) {
      if (model && !list.some((m) => m.id === model)) {
        list.push({ id: model, provider: "otros", model, name: model, free: false, hint: "en uso" });
      }
    }
    return {
      kind: "codex",
      agents,
      models: list,
      favoriteGroups: [],
      activeGroup: 0,
      profiles: [],
      activeProfile: 0,
      search: "",
      disabledProviders: [],
    };
  }

  /** Subagentes de Claude y su sesión principal (`CLAUDE`), con los modelos que entiende el CLI. */
  function claudeAssignData(): AssignData {
    const { project, global } = claudeSubagents(projectRoot());
    const projectNames = new Set(project.map((a) => a.name));
    // El frontmatter puede traer cualquier tipo: solo cuentan los textos.
    const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
    const row = (agent: ExplorerAgent, scope: "project" | "global"): AssignAgent => {
      const label = scope === "project" ? "proyecto" : "global";
      const color = frontmatterHex(text(agent.color));
      return {
        name: agent.name,
        scope,
        model: text(agent.model),
        mode: "subagent",
        group: scope,
        ...(color ? { color } : {}),
        // Como en opencode: el aviso de sombreado solo sale cuando no hay descripción.
        detail:
          text(agent.description) ||
          (scope === "global" && projectNames.has(agent.name)
            ? `${label} · sombreado por proyecto`
            : label),
      };
    };
    const main = claudeMainModel();
    const agents: AssignAgent[] = [
      ...project.map((a) => row(a, "project")),
      ...global.map((a) => row(a, "global")),
      {
        name: "CLAUDE",
        scope: "builtin",
        model: main.model,
        mode: "primary",
        group: "project",
        detail: main.override ? `ANTHROPIC_MODEL manda: ${main.override}` : "sesión principal",
      },
    ];
    return {
      kind: "claude",
      agents,
      models: claudeAssignModels(claudeCatalog, agents.map((a) => a.model)),
      favoriteGroups: [],
      activeGroup: 0,
      profiles: [],
      activeProfile: 0,
      search: "",
      disabledProviders: [],
    };
  }

  /** Agentes con su modelo y el catálogo vivo, en la forma que pinta el panel de asignación. */
  function opencodeAssignData(): AssignData {
    const row = (agent: Agent, scope: "project" | "global"): AssignAgent => {
      const description = (agent.frontmatter.description ?? "").trim();
      const label = scope === "project" ? "proyecto" : "global";
      const color = frontmatterHex(agent.frontmatter.color ?? "");
      return {
        name: agent.name,
        scope,
        model: agent.frontmatter.model ?? "",
        // Como en el explorador: solo "subagent" lo aparta; "all" y lo vacío son primary.
        mode: agent.frontmatter.mode === "subagent" ? "subagent" : "primary",
        group: scope,
        ...(color ? { color } : {}),
        detail:
          description ||
          (agent.shadowed ? `${label} · sombreado por proyecto` : label),
      };
    };
    // El `.md` que sobrescribe un integrado ya sale en su fila INTEGRADO: no se repite.
    const builtinNames = new Set<string>(BUILTIN_AGENTS);
    const agents: AssignAgent[] = [
      ...agentList.project.filter((a) => !builtinNames.has(a.name)).map((a) => row(a, "project")),
      ...agentList.global.filter((a) => !builtinNames.has(a.name)).map((a) => row(a, "global")),
    ];
    // Los cuatro integrados siempre salen: el override se resuelve sin `agentList.builtins`.
    // Modos con los que opencode los trae; el override que declara `mode` manda sobre ellos.
    const builtinDefaults: Record<string, "primary" | "subagent"> = {
      build: "primary",
      plan: "primary",
      general: "subagent",
      explore: "subagent",
    };
    for (const name of BUILTIN_AGENTS) {
      const overrideScope = builtinOverrideScope(name);
      const override = overrideScope
        ? (overrideScope === "project" ? agentList.project : agentList.global).find(
            (a) => a.name === name
          )
        : undefined;
      const declared = override?.frontmatter.mode;
      const color = frontmatterHex(override?.frontmatter.color ?? "");
      agents.push({
        name,
        scope: "builtin",
        model: override?.frontmatter.model ?? "",
        mode:
          declared === "subagent" || declared === "primary"
            ? declared
            : (builtinDefaults[name] ?? "primary"),
        // Mismo criterio que el Explorador: el integrado solo cae en el bloque de proyecto cuando
        // su override vive ahí; con override global o sin override va al de global.
        group: overrideScope === "project" ? "project" : "global",
        ...(color ? { color } : {}),
        detail:
          overrideScope === "project"
            ? "sobrescrito por proyecto"
            : overrideScope === "global"
              ? "sobrescrito por global"
              : "integrado",
      });
    }
    // Las cuatro notas de BenchLM ya consultadas se pintan en MODELOS y FAVORITOS; si no las hay,
    // el modelo sale sin `benchlm` y la tarjeta no pinta nada.
    const scores = benchlmScoresByKey();
    return {
      kind: "opencode",
      agents,
      models: models.map((model) => {
        const benchlm = scores[model.model];
        return benchlm ? { ...model, benchlm } : model;
      }),
      // Se emite la persistencia intacta, sin filtrar por catálogo vivo: el webview pinta
      // mirando `models`, así que un id muerto no sale, y el aviso de borrado cuenta los reales.
      favoriteGroups: favoriteGroups.map((g) => ({ name: g.name, ids: [...g.ids] })),
      activeGroup,
      // Los perfiles salen intactos: el tablero pinta el activo y gestiona las pestañas.
      profiles: assignProfiles.map((p) => ({ name: p.name, assignments: { ...p.assignments } })),
      activeProfile,
      search: assignSearch,
      disabledProviders: assignProvidersOff,
    };
  }

  async function openAssignPanel(): Promise<void> {
    if (sessionAgent === "agy") {
      let failed = false;
      agyCatalog = await agyModels().catch(() => {
        failed = true;
        return [];
      });
      if (sessionAgent !== "agy") {
        return;
      }
      if (failed) {
        void vscode.window.showWarningMessage(
          "No se pudo leer «agy models»: solo salen los niveles de subagente y los modelos en uso."
        );
      }
      assignKind = "agy";
      AssignPanel.open(context, assignData(), {
        onAction: handleAssignAction,
        onReady: () => AssignPanel.current?.update(assignData()),
      });
      return;
    }
    if (sessionAgent === "claude") {
      // Sin opencode no hay catálogo: quedan los alias y los modelos en uso.
      claudeCatalog = (await loadRegistry().catch(() => undefined))?.anthropic?.models;
      // Cambió el agente de sesión mientras se leía el catálogo: el tablero de Claude ya no toca.
      if (sessionAgent !== "claude") {
        return;
      }
      assignKind = "claude";
      AssignPanel.open(context, assignData(), {
        onAction: handleAssignAction,
        onReady: () => AssignPanel.current?.update(assignData()),
      });
      return;
    }
    if (sessionAgent === "codex") {
      let failed = false;
      codexCatalog = await codexModels().catch(() => {
        failed = true;
        return [];
      });
      if (sessionAgent !== "codex") {
        return;
      }
      if (failed) {
        void vscode.window.showWarningMessage(
          "No se pudo leer la lista de modelos de Codex: solo salen los que ya están en uso."
        );
      }
      assignKind = "codex";
      AssignPanel.open(context, assignData(), {
        onAction: handleAssignAction,
        onReady: () => AssignPanel.current?.update(assignData()),
      });
      return;
    }
    // Siempre se relee: un conector nuevo cambia la lista viva y `models` solo se llenaba una vez.
    await refreshModels();
    // Los modelos que ya tienen los agentes entran en el primer grupo: así el tablero dibuja su
    // línea al abrir y quitarlos es arrastrarlos, sin buscarlos antes. Solo si ese grupo está vacío.
    const first = favoriteGroups[0];
    if (first && first.ids.length === 0) {
      const assigned = new Set(opencodeAssignData().agents.map((a) => a.model));
      const added = [...assigned].filter((id) => id && models.some((m) => m.id === id));
      if (added.length > 0) {
        first.ids = added;
        await saveFavoriteGroups();
      }
    }
    // Sin perfiles guardados no se crea nada al arrancar: la primera apertura siembra uno
    // con las asignaciones que ya hay en el disco y lo pone como activo.
    if (assignProfiles.length === 0) {
      // Primero se lee el disco: con `agentList` aún vacío la siembra dejaría un mapa sin modelos para siempre.
      await refreshAgents();
      const assignments: Record<string, string> = {};
      for (const agent of opencodeAssignData().agents) {
        if (agent.model) {
          assignments[`${agent.scope}:${agent.name}`] = agent.model;
        }
      }
      const seed: AssignProfile = { name: "Configuración 1", assignments };
      assignProfiles.push(seed);
      activeProfile = 0;
      await context.globalState.update(ASSIGN_PROFILES, assignProfiles);
      await context.globalState.update(ASSIGN_PROFILE, seed.name);
    }
    assignKind = "opencode";
    AssignPanel.open(context, assignData(), {
      onAction: handleAssignAction,
      onReady: () => AssignPanel.current?.update(assignData()),
    });
  }

  async function handleAssignAction(action: AssignAction): Promise<void> {
    if (assignKind !== "opencode") {
      // Con Claude, Codex y Antigravity solo se conecta y se suelta: ni favoritos, ni configuraciones, ni la vista de opencode.
      if (action.type === "assign" || action.type === "clear") {
        const assign = { claude: assignClaudeModel, codex: assignCodexModel, agy: assignAgyModel }[assignKind];
        await assign(action);
      }
      return;
    }
    if (action.type === "toggleFavorite") {
      const group = favoriteGroups[action.group];
      if (!group) {
        return;
      }
      // on=true añade sin duplicar; on=false quita de ese grupo nada más.
      group.ids = action.on
        ? [...new Set([...group.ids, action.id])]
        : group.ids.filter((id) => id !== action.id);
      await saveFavoriteGroups();
      AssignPanel.current?.update(assignData());
      return;
    }
    if (action.type === "createGroup") {
      const asked = typeof action.name === "string" ? action.name.trim() : "";
      favoriteGroups.push({
        name: asked ? uniqueGroupName(asked) : nextGroupName(),
        ids: [],
      });
      await saveFavoriteGroups();
      AssignPanel.current?.update(assignData());
      return;
    }
    if (action.type === "deleteGroup") {
      // Nunca se borra el último grupo: el tablero siempre tiene una pestaña.
      if (favoriteGroups.length <= 1 || !favoriteGroups[action.group]) {
        return;
      }
      const wasActive = action.group === activeGroup;
      favoriteGroups.splice(action.group, 1);
      if (wasActive) {
        // La pestaña activa se persigue por nombre: hay que apuntar al grupo que hereda la
        // posición antes de guardar, si no el nombre muerto queda libre para un renombre.
        const next = favoriteGroups[Math.min(action.group, favoriteGroups.length - 1)];
        await context.globalState.update(ASSIGN_GROUP, next.name);
      }
      await saveFavoriteGroups();
      AssignPanel.current?.update(assignData());
      return;
    }
    if (action.type === "renameGroup") {
      const group = favoriteGroups[action.group];
      const name = typeof action.name === "string" ? action.name.trim() : "";
      if (!group || !name) {
        return;
      }
      const wasActive = action.group === activeGroup;
      group.name = uniqueGroupName(name, action.group);
      if (wasActive) {
        // La pestaña activa se persigue por nombre: se renombra también la clave.
        await context.globalState.update(ASSIGN_GROUP, group.name);
      }
      await saveFavoriteGroups();
      AssignPanel.current?.update(assignData());
      return;
    }
    if (action.type === "selectGroup") {
      const group = favoriteGroups[action.group];
      if (!group) {
        return;
      }
      activeGroup = action.group;
      await context.globalState.update(ASSIGN_GROUP, group.name);
      AssignPanel.current?.update(assignData());
      return;
    }
    if (action.type === "createProfile") {
      await profileWrite;
      // Copia del activo (o del primero, si el índice quedó viejo): el tablero arranca lleno.
      const source = assignProfiles[activeProfile] ?? assignProfiles[0];
      const asked = typeof action.name === "string" ? action.name.trim() : "";
      assignProfiles.push({
        name: asked ? uniqueProfileName(asked) : nextProfileName(),
        assignments: { ...(source?.assignments ?? {}) },
      });
      await saveAssignProfiles();
      AssignPanel.current?.update(assignData());
      return;
    }
    if (action.type === "deleteProfile") {
      // Espera a la aplicación en curso: borrar el perfil cuyo mapa aún se está escribiendo
      // dejaría en disco una configuración que ya no existe.
      await profileWrite;
      // Nunca se borra el último perfil: el tablero siempre tiene una pestaña.
      if (assignProfiles.length <= 1 || !assignProfiles[action.profile]) {
        return;
      }
      const wasActive = action.profile === activeProfile;
      assignProfiles.splice(action.profile, 1);
      if (wasActive) {
        // La pestaña activa se persigue por nombre: se apunta al perfil que hereda la
        // posición antes de guardar, si no el nombre muerto queda libre para un renombre.
        const next = assignProfiles[Math.min(action.profile, assignProfiles.length - 1)];
        await context.globalState.update(ASSIGN_PROFILE, next.name);
      }
      await saveAssignProfiles();
      AssignPanel.current?.update(assignData());
      return;
    }
    if (action.type === "renameProfile") {
      await profileWrite;
      const profile = assignProfiles[action.profile];
      const name = typeof action.name === "string" ? action.name.trim() : "";
      if (!profile || !name) {
        return;
      }
      const wasActive = action.profile === activeProfile;
      profile.name = uniqueProfileName(name, action.profile);
      if (wasActive) {
        // La pestaña activa se persigue por nombre: se renombra también la clave.
        await context.globalState.update(ASSIGN_PROFILE, profile.name);
      }
      await saveAssignProfiles();
      AssignPanel.current?.update(assignData());
      return;
    }
    if (action.type === "selectProfile") {
      const profile = assignProfiles[action.profile];
      if (!profile) {
        return;
      }
      activeProfile = action.profile;
      await context.globalState.update(ASSIGN_PROFILE, profile.name);
      // Cambiar de configuración sí toca los `.md`: escribe el mapa en el disco. En cadena:
      // dos selects seguidos no entrelazan escrituras; gana el turno, no el último clic.
      profileWrite = profileWrite
        .then(() => applyProfileToDisk(profile))
        .catch((err) => {
          void vscode.window.showErrorMessage(
            `No se pudo aplicar la configuración: ${err instanceof Error ? err.message : String(err)}`
          );
        });
      await profileWrite;
      AssignPanel.current?.update(assignData());
      return;
    }
    if (action.type === "persistView") {
      if (
        typeof action.search !== "string" ||
        !Array.isArray(action.disabledProviders) ||
        action.disabledProviders.some((p) => typeof p !== "string")
      ) {
        return;
      }
      const offKey = action.disabledProviders.join("\u0000");
      if (action.search !== assignSearch) {
        assignSearch = action.search;
        await context.globalState.update(ASSIGN_SEARCH, assignSearch);
      }
      if (offKey !== assignProvidersOff.join("\u0000")) {
        assignProvidersOff = [...action.disabledProviders];
        await context.globalState.update(ASSIGN_PROVIDERS_OFF, assignProvidersOff);
      }
      // Sin repintar: el usuario está escribiendo en el buscador.
      return;
    }
    if (action.type !== "assign" && action.type !== "clear") {
      return;
    }
    const model = action.type === "assign" ? action.model : "";
    if (action.scope === "builtin" && !(BUILTIN_AGENTS as readonly string[]).includes(action.agent)) {
      return;
    }
    if (model !== "" && !models.some((m) => m.id === model)) {
      return;
    }
    try {
      const written = await applyAgentModel(action.agent, action.scope, model, false);
      if (!written) {
        // Nada escrito: sin agente, integrado sin override, o scope del override cancelado.
        return;
      }
      let notice = written;
      // El perfil activo sigue lo que hay en el disco: se guarda el modelo recién fijado.
      const profile = assignProfiles[activeProfile];
      if (profile) {
        const key = `${action.scope}:${action.agent}`;
        if (model) {
          profile.assignments[key] = model;
        } else {
          delete profile.assignments[key];
        }
        await saveAssignProfiles();
      }
      // Sesión viva medida trabajando con este agente: fijar también el modelo activo.
      // Borrar el modelo no admite POST, así que solo con modelo no vacío. La comparación
      // por nombre cuadra también con los integrados (el tablero pasa el nombre sin sufijo).
      const sessionId = model ? contextView.currentSessionId() : undefined;
      if (sessionId && contextView.currentAgent() === action.agent) {
        if (await applySessionModel(sessionId, model)) {
          notice = `${notice.replace(/\.$/, "")} y ya es activo en la sesión.`;
        } else {
          void vscode.window.showWarningMessage(
            `opencode: el .md de «${action.agent}» está guardado, pero el modelo «${model}» no se pudo aplicar a la sesión viva.`
          );
        }
      }
      await refreshAgents();
      void vscode.window.setStatusBarMessage(notice, 6000);
    } catch (err) {
      void vscode.window.showErrorMessage(
        `No se pudo asignar el modelo: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  /**
   * Tablero de Claude: el modelo va al frontmatter del subagente o, en `CLAUDE`, a settings.json
   * y a la sesión viva con `/model`. Fila y modelo se buscan en las listas actuales: el webview
   * no es de fiar y su nombre nunca forma una ruta.
   */
  async function assignClaudeModel(
    action: Extract<AssignAction, { type: "assign" | "clear" }>
  ): Promise<void> {
    const model = action.type === "assign" ? action.model : "";
    if (model && !claudeAssignData().models.some((m) => m.id === model)) {
      return;
    }
    try {
      let notice: string;
      if (action.scope === "builtin") {
        if (action.agent !== "CLAUDE") {
          return;
        }
        await setClaudeMainModel(model);
        const what = model ? `«${model}»` : "el modelo por defecto";
        const live = claudeLiveSessions(projectRoot());
        const terminal = claudeTerminal(live);
        const session =
          live.find((s) => s.name && s.name.toLowerCase() === terminal?.name.toLowerCase()) ??
          live[0];
        // Con ANTHROPIC_MODEL puesto, settings.json no decide las sesiones nuevas.
        const { override } = claudeMainModel();
        const nuevas = override
          ? `${what} queda en settings.json, pero en las sesiones nuevas manda ANTHROPIC_MODEL (${override})`
          : `«CLAUDE» usará ${what} en las sesiones nuevas`;
        const typed = model || "default";
        if (terminal && session?.status === "waiting") {
          // Con un diálogo abierto, el texto y el Enter caerían en él: no se inyecta.
          notice = `Claude tiene un diálogo abierto: la sesión no cambia; ${nuevas}.`;
        } else if (terminal && session && /^[A-Za-z0-9._:@\/\[\]-]{1,200}$/.test(typed)) {
          // Solo se teclea un id limpio: el valor puede venir del `.md` de un repo ajeno y
          // `sendText` lo escribe tal cual (escapes y Enter en la TUI, o un `;` en un shell).
          terminal.sendText(`/model ${typed}`);
          notice =
            `Claude: «CLAUDE» usará ${what}; cambio pedido a la sesión.` +
            (override
              ? ` Queda en settings.json, pero en las sesiones nuevas manda ANTHROPIC_MODEL (${override}).`
              : "");
        } else {
          notice = `Claude: ${nuevas}.`;
        }
      } else {
        const agent = claudeSubagents(projectRoot())[action.scope].find(
          (a) => a.name === action.agent
        );
        if (!agent?.filePath) {
          void vscode.window.showWarningMessage(
            `No hay ningún agente "${action.agent}" en ese scope.`
          );
          return;
        }
        await setClaudeAgentModel(agent.filePath, model);
        notice = model
          ? `Claude: «${agent.name}» usará «${model}».`
          : `Claude: «${agent.name}» hereda el modelo de la sesión.`;
      }
      AssignPanel.current?.update(assignData());
      updateExplorer(buildExplorerData());
      void vscode.window.setStatusBarMessage(notice, 6000);
    } catch (err) {
      void vscode.window.showErrorMessage(
        `No se pudo asignar el modelo: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  /**
   * Tablero de Codex: el modelo va al TOML del subagente o, en `CODEX`, a config.toml. No se
   * teclea `/model` (en Codex abre un selector): el principal vale para las sesiones nuevas.
   * Fila y modelo se buscan en las listas actuales, como en `assignClaudeModel`.
   */
  async function assignCodexModel(
    action: Extract<AssignAction, { type: "assign" | "clear" }>
  ): Promise<void> {
    const model = action.type === "assign" ? action.model : "";
    if (model && !codexAssignData().models.some((m) => m.id === model)) {
      return;
    }
    try {
      let notice: string;
      if (action.scope === "builtin") {
        if (action.agent !== "CODEX") {
          return;
        }
        await setCodexMainModel(model);
        notice = `Codex: «CODEX» usará ${model ? `«${model}»` : "el modelo por defecto"} en las sesiones nuevas.`;
      } else {
        const agent = codexSubagents(projectRoot())[action.scope].find((a) => a.name === action.agent);
        if (!agent?.filePath) {
          void vscode.window.showWarningMessage(
            `No hay ningún agente "${action.agent}" en ese scope.`
          );
          return;
        }
        await setCodexAgentModel(agent.filePath, model);
        notice = model
          ? `Codex: «${agent.name}» usará «${model}».`
          : `Codex: «${agent.name}» hereda el modelo de la sesión.`;
      }
      AssignPanel.current?.update(assignData());
      updateExplorer(buildExplorerData());
      void vscode.window.setStatusBarMessage(notice, 6000);
    } catch (err) {
      void vscode.window.showErrorMessage(
        `No se pudo asignar el modelo: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  /**
   * Tablero de Antigravity: `GEMINI` va a settings.json y solo admite un nombre de `agy models`;
   * un subagente, a su frontmatter y solo un nivel. Con otro valor agy lo ignora o descarta.
   */
  async function assignAgyModel(
    action: Extract<AssignAction, { type: "assign" | "clear" }>
  ): Promise<void> {
    const model = action.type === "assign" ? action.model : "";
    const main = action.scope === "builtin";
    if (main && action.agent !== "GEMINI") {
      return;
    }
    if (model && !(main ? agyCatalog : AGY_TIERS).includes(model)) {
      void vscode.window.showWarningMessage(
        main
          ? `«GEMINI» solo admite un modelo de la lista de «agy models»: «${model}» no está y agy usaría el de por defecto.`
          : `Un subagente de Antigravity solo admite ${AGY_TIERS.join(", ")}: con «${model}» agy descartaría el agente.`
      );
      return;
    }
    try {
      let notice: string;
      if (action.scope === "builtin") {
        await setAgyMainModel(model);
        notice = `Antigravity: «GEMINI» usará ${model ? `«${model}»` : "el modelo por defecto"} en las sesiones nuevas.`;
      } else {
        const agent = agyExplorer(projectRoot()).agents[action.scope].find((a) => a.name === action.agent);
        if (!agent?.filePath) {
          void vscode.window.showWarningMessage(
            `No hay ningún agente "${action.agent}" en ese scope.`
          );
          return;
        }
        await setAgyAgentModel(agent.filePath, model);
        notice = model
          ? `Antigravity: «${agent.name}» usará «${model}» en las sesiones nuevas.`
          : `Antigravity: «${agent.name}» hereda el modelo de la sesión.`;
      }
      AssignPanel.current?.update(assignData());
      updateExplorer(buildExplorerData());
      void vscode.window.setStatusBarMessage(notice, 6000);
    } catch (err) {
      void vscode.window.showErrorMessage(
        `No se pudo asignar el modelo: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  /**
   * Escribe `model` ("" lo quita) en el `.md` de `agentName`, como lo hace el tablero al
   * conectar. `mass` (apply en masa de un perfil): no pregunta el scope del override del
   * integrado ni avisa: si falta el fichero o el override, ese agente se ignora. Devuelve
   * el aviso para el llamador interactivo, o `undefined` si no se ha escrito nada.
   */
  async function applyAgentModel(
    agentName: string,
    scope: AssignAgent["scope"],
    model: string,
    mass: boolean
  ): Promise<string | undefined> {
    const target = scope === "builtin" ? builtinOverrideScope(agentName) : scope;
    const modelLabel = models.find((m) => m.id === model)?.name ?? model;
    if (!target) {
      // Integrado sin override: no hay modelo que borrar y en masa tampoco se crea el fichero.
      if (!model || mass) {
        return undefined;
      }
      const pick = await pickScope("¿Dónde crear el override del integrado?");
      if (!pick) {
        return undefined;
      }
      await saveAgent(pick, agentName, { model }, "", undefined);
      return `opencode: «${agentName}.md» sobrescribe al integrado con «${modelLabel}»; opencode lo recarga al guardar.`;
    }
    const agent = await findAgent(agentName, target);
    if (!agent) {
      if (!mass) {
        void vscode.window.showWarningMessage(
          `No hay ningún agente "${agentName}" en ese scope.`
        );
      }
      return undefined;
    }
    await setAgentModel(agent, model);
    return model
      ? `opencode: «${agent.name}» usará «${modelLabel}».`
      : `opencode: «${agent.name}» sin modelo fijado.`;
  }

  /**
   * Escribe en disco el mapa completo de un perfil, agente por agente, sin avisos ni
   * preguntas: lo que no casa con el disco se ignora. El modelo activo de la sesión
   * medida solo se toca para el agente de esa sesión, como en la conexión individual.
   * Un fallo al escribir un agente no corta el resto del mapa: se acumulan y se avisa una sola vez.
   */
  async function applyProfileToDisk(profile: AssignProfile): Promise<void> {
    await refreshAgents(); // lectura fresca del disco: así solo se escribe lo que cambia
    const sessionId = contextView.currentSessionId();
    const measuredAgent = contextView.currentAgent();
    let sessionModel: string | undefined;
    const fallos: string[] = [];
    for (const row of opencodeAssignData().agents) {
      const wanted = profile.assignments[`${row.scope}:${row.name}`] ?? "";
      if (wanted === row.model) {
        continue;
      }
      // Modelo ya muerto en el catálogo: no se escribe. Sin cargar el catálogo aún, vale todo.
      if (wanted && models.length > 0 && !models.some((m) => m.id === wanted)) {
        continue;
      }
      try {
        const written = await applyAgentModel(row.name, row.scope, wanted, true);
        if (written && wanted && row.name === measuredAgent) {
          sessionModel = wanted;
        }
      } catch (err) {
        fallos.push(`${row.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    // La sesión medida se pone al modelo escrito, aunque algún otro agente haya fallado.
    if (sessionId && sessionModel) {
      await applySessionModel(sessionId, sessionModel);
    }
    if (fallos.length > 0) {
      void vscode.window.showErrorMessage(
        `No se pudo aplicar la configuración a ${fallos.length} agente(s): ${fallos.join("; ")}`
      );
    }
    await refreshAgents(); // el tablero pinta el disco resultante al terminar este tramo de la cadena
  }

  /** Último catálogo de conectores, con la selección y la búsqueda recordadas. */
  async function collectConnectors(refresh: boolean): Promise<ConnectorsData> {
    const data = await connectorsService.collect({
      selected: connectorsSelected,
      search: connectorsSearch,
      refresh,
    });
    if (data.selected !== connectorsSelected) {
      connectorsSelected = data.selected;
      await context.globalState.update(CONNECTORS_SELECTED, connectorsSelected);
    }
    // Las notas ya consultadas de BenchLM se cuelgan aquí, antes de guardar el catálogo: el
    // repintado de la sonda y los sondeos siguientes las llevan sin gastar lecturas.
    const scores = benchlmScoresByKey();
    for (const model of data.models) {
      const benchlm = scores[model.id];
      if (benchlm) {
        model.benchlm = benchlm;
      }
    }
    connectorsData = data;
    // Activar, conectar o borrar un conector cambia la lista viva de modelos: si el tablero de
    // asignación está abierto con opencode, se relee y se repinta sin esperar a reiniciar.
    if (refresh && AssignPanel.current && assignKind === "opencode") {
      void refreshModels().then(() => AssignPanel.current?.update(assignData()));
    }
    applyCachedLimits(data);
    // La sonda no bloquea el pintado: al terminar, repinta solo si este catálogo sigue
    // siendo el vigente (identidad). Un repintado viejo cerraría el formulario de alta
    // abierto entre tanto o resucitaría un conector ya borrado.
    void repaintIfLatest(
      data,
      () => connectorsData,
      decorateConnectorLimits(data),
      (d) => void ConnectorsPanel.current?.update(d)
    );
    return data;
  }

  async function openConnectorsPanel(): Promise<void> {
    if (sessionAgent !== "opencode") {
      void vscode.window.showWarningMessage("Los conectores son solo de opencode.");
      return;
    }
    let data: ConnectorsData;
    try {
      data = await collectConnectors(true);
    } catch (err) {
      void vscode.window.showErrorMessage(
        `No se pudieron leer los conectores: ${err instanceof Error ? err.message : String(err)}`
      );
      return;
    }
    ConnectorsPanel.open(context, data, {
      onAction: handleConnectorAction,
      // Al abrir ya se leyó el catálogo; solo se refresca si el panel se montó sin datos.
      onReady: () => {
        if (!connectorsData) void refreshConnectorsPanel();
      },
      onClosed: () => clearConnectorAttempt(),
    });
  }

  async function refreshConnectorsPanel(): Promise<void> {
    const panel = ConnectorsPanel.current;
    if (!panel) {
      return;
    }
    try {
      panel.update(await collectConnectors(true));
    } catch (err) {
      panel.postNotice(
        "error",
        `No se pudieron leer los conectores: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  async function openMenteLocalPanel(): Promise<void> {
    let state: MenteLocalState;
    try {
      state = await collectState(context);
    } catch (err) {
      void vscode.window.showErrorMessage(
        `No se pudo leer Mente local: ${err instanceof Error ? err.message : String(err)}`
      );
      return;
    }
    MenteLocalPanel.open(context, state, {
      onAction: (action) => {
        // La botonera abre pestañas: no pasa por el servicio.
        if (action.type === "openChatbot") {
          openChatbot();
          return;
        }
        if (action.type === "openTraduccion") {
          TraduccionPanel.open(context);
          return;
        }
        // Las acciones largas se ven como una tarjeta más en el panel de voz.
        const activity =
          action.type === "pull"
            ? "CARGANDO MODELO"
            : action.type === "install"
              ? "INSTALANDO OLLAMA"
              : action.type === "uninstall"
                ? "DESINSTALANDO OLLAMA"
                : "";
        if (activity) setActivity("ollama", true, activity, "ollama");
        // Mientras la acción dura, el estado vivo se repinta sin releer el disco.
        const timer = setInterval(() => MenteLocalPanel.current?.updateLive(liveState()), 500);
        void runAction(context, action).finally(async () => {
          setActivity("ollama", false, "OLLAMA", "ollama");
          clearInterval(timer);
          const next = await collectState(context).catch(() => undefined);
          const panel = MenteLocalPanel.current;
          if (panel && next) {
            panel.update(next);
          }
          if (next) {
            // Sin pedir `/api/version` otra vez: la acción ya sabe cómo quedó el servidor.
            // Brilla con el servidor en marcha, esté o no el cerebro encendido (misma regla que la sonda).
            menteLocalOn = next.running;
            updateExplorer(buildExplorerData());
            void ChatbotPanel.current?.refresh();
          }
          TraduccionPanel.current?.refresh();
        });
      },
      onReady: () => void refreshMenteLocalPanel(),
    });
  }

  async function refreshMenteLocalPanel(): Promise<void> {
    const panel = MenteLocalPanel.current;
    if (!panel) {
      return;
    }
    panel.update(await collectState(context));
  }

  /**
   * Abre el Chatbot. El bloqueo lo decide el propio panel (servidor de Ollama vivo y con
   * modelos), así que aquí no se adivina con el interruptor de Mente local: se abre y, si
   * no hay servidor, explica el motivo dentro.
   */
  function openChatbot(): void {
    ChatbotPanel.open(context);
  }

  /** Con Mente local encendida el proveedor ya está escrito: solo falta levantar el servidor. */
  async function startServerIfEnabled(): Promise<void> {
    const settings = readSettings(context);
    if (!settings.enabled) {
      return;
    }
    await startServer(settings.baseURL);
  }

  async function handleConnectorAction(action: ConnectorAction): Promise<void> {
    const panel = ConnectorsPanel.current;
    const notice = (level: "info" | "error", text: string): void => panel?.postNotice(level, text);
    const fail = (err: unknown): void =>
      notice("error", err instanceof Error ? err.message : String(err));

    switch (action.type) {
      case "select": {
        connectorsSelected = action.id;
        try {
          const data = await collectConnectors(false);
          await context.globalState.update(CONNECTORS_SELECTED, connectorsSelected);
          panel?.update(data);
        } catch (err) {
          fail(err);
        }
        return;
      }

      case "persistView":
        if (action.search !== connectorsSearch) {
          connectorsSearch = action.search;
          await context.globalState.update(CONNECTORS_SEARCH, connectorsSearch);
        }
        return;

      case "refresh":
        await refreshConnectorsPanel();
        return;

      case "toggle": {
        try {
          await connectorsService.toggle(action.id, action.on);
          const data = await collectConnectors(true);
          panel?.update(data);
          const name = data.connectors.find((c) => c.id === action.id)?.name ?? action.id;
          notice(
            "info",
            action.on
              ? `«${name}» activado.`
              : `«${name}» desactivado: opencode deja de ofrecerlo; credenciales y configuración se conservan.`
          );
        } catch (err) {
          fail(err);
        }
        return;
      }

      case "toggleLimits": {
        const data = connectorsData;
        const entry = data?.connectors.find((c) => c.id === action.id);
        if (!data || !entry) {
          return;
        }
        const pid = entry.providerId || entry.id;
        // Nada entra en el ajuste que no sea conector conocido con adaptador y sonda buena.
        if (!(LIMITS_ADAPTER_IDS as readonly string[]).includes(pid)) {
          return;
        }
        if (action.on && entry.limitsSupported !== true) {
          return;
        }
        try {
          const next = withLimitsProvider(limitsProviderIds(), pid, action.on);
          await vscode.workspace
            .getConfiguration("opencodeAgents")
            .update("limitsProviders", next, vscode.ConfigurationTarget.Global);
          applyCachedLimits(data);
          panel?.update(data);
          // Al encender se sondea ya: la primera tarjeta no espera al temporizador.
          void refreshLimits(action.on);
          armLimitsTimer();
        } catch (err) {
          fail(err);
        }
        return;
      }

      case "remove": {
        const entry = connectorsData?.connectors.find((c) => c.id === action.id);
        if (!entry) {
          return;
        }
        const credentials = entry.connections.filter((c) => c.type === "credential").length;
        const envs = entry.connections
          .filter((c) => c.type === "env")
          .map((c) => c.label)
          .filter((label) => !!label);
        const files = entry.configFiles.map((file) => path.basename(file));
        if (credentials === 0 && files.length === 0) {
          // Sin credenciales ni config no hay nada que borrar desde aquí.
          notice(
            "info",
            envs.length > 0
              ? `«${entry.name}» solo tiene variables de entorno (${envs.join(", ")}): se quitan en el servidor de opencode.`
              : `«${entry.name}» no tiene credenciales ni configuración que eliminar.`
          );
          return;
        }
        const detail = [
          credentials > 0 ? `${credentials} credencial(es)` : "",
          files.length > 0 ? `configuración en ${files.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join(" y ");
        const kept =
          envs.length > 0
            ? ` Las variables de entorno (${envs.join(", ")}) no se pueden borrar desde aquí.`
            : "";
        const choice = await vscode.window.showWarningMessage(
          `¿Eliminar «${entry.name}»? Se borran ${detail}.${kept}`,
          { modal: true },
          "Eliminar"
        );
        if (choice !== "Eliminar") {
          return;
        }
        try {
          const result = await connectorsService.remove(action.id);
          // Un conector que desaparece no puede dejar su marca de límites huérfana.
          const purgeId = entry.providerId || entry.id;
          if (limitsProviderIds().includes(purgeId)) {
            await vscode.workspace
              .getConfiguration("opencodeAgents")
              .update(
                "limitsProviders",
                withLimitsProvider(limitsProviderIds(), purgeId, false),
                vscode.ConfigurationTarget.Global
              );
            void refreshLimits();
          }
          panel?.update(await collectConnectors(true));
          const done: string[] = [];
          if (result.credentialsRemoved > 0) {
            done.push(`${result.credentialsRemoved} credencial(es)`);
          }
          if (result.configFilesChanged.length > 0) {
            done.push(
              `configuración de ${result.configFilesChanged.map((f) => path.basename(f)).join(", ")}`
            );
          }
          if (result.envKept.length > 0) {
            done.push(`variables de entorno sin tocar (${result.envKept.join(", ")})`);
          }
          const head =
            done.length > 0
              ? `«${entry.name}»: eliminado ${done.join("; ")}.`
              : `«${entry.name}»: no se borró nada.`;
          notice(result.errors.length > 0 ? "error" : "info", [head, ...result.errors].join(" "));
        } catch (err) {
          fail(err);
        }
        return;
      }

      case "connectKey":
      case "connectExternal": {
        try {
          if (action.type === "connectKey") {
            await connectorsService.connectKey(action.id, action.key, action.answer);
          } else {
            await connectorsService.connectExternal(action.id, action.methodID, action.answer);
          }
          const data = await collectConnectors(true);
          panel?.update(data);
          notice("info", "Conector añadido.");
        } catch (err) {
          fail(err);
        }
        return;
      }

      case "startOauth": {
        try {
          trackConnectorAttempt(
            await connectorsService.startOauth(action.id, action.methodID, action.answer)
          );
        } catch (err) {
          fail(err);
        }
        return;
      }

      case "completeOauth": {
        try {
          await connectorsService.completeOauth(action.id, action.attemptID, action.code);
          clearConnectorAttempt();
          panel?.postAttempt({
            id: action.id,
            attemptID: action.attemptID,
            kind: "oauth",
            status: "complete",
          });
          await refreshConnectorsPanel();
          notice("info", "Autorización completada.");
        } catch (err) {
          fail(err);
        }
        return;
      }

      case "cancelAttempt": {
        try {
          // El intento pudo nacer de un comando: se usa su clase para llamar al endpoint correcto.
          const kind =
            action.kind ??
            (connectorAttempt?.attemptID === action.attemptID ? connectorAttempt.kind : "oauth");
          await (kind === "command"
            ? connectorsService.cancelCommand(action.id, action.attemptID)
            : connectorsService.cancelOauth(action.id, action.attemptID));
          clearConnectorAttempt();
          panel?.postAttempt({
            id: action.id,
            attemptID: action.attemptID,
            kind,
            status: "cancelled",
          });
          notice("info", "Intento cancelado.");
        } catch (err) {
          fail(err);
        }
        return;
      }

      case "startCommand": {
        try {
          trackConnectorAttempt(await connectorsService.startCommand(action.id, action.methodID));
        } catch (err) {
          fail(err);
        }
        return;
      }

      case "openUrl": {
        if (!/^https?:\/\//.test(action.url)) {
          return;
        }
        try {
          await vscode.env.openExternal(vscode.Uri.parse(action.url));
        } catch (err) {
          fail(err);
        }
        return;
      }

      case "close":
        // Lo cierra el panel; aquí no llega.
        return;
    }
  }

  /** Sondeos de autorización hasta 5 min: 150 vueltas cada 2 s. */
  const ATTEMPT_POLL_MS = 2000;
  const ATTEMPT_POLL_TRIES = 150;

  function trackConnectorAttempt(attempt: ConnectorAttempt): void {
    clearConnectorAttempt();
    // Sin panel nadie vería el intento: cerrar mientras se iniciaba corta el sondeo.
    if (!ConnectorsPanel.current) {
      return;
    }
    connectorAttempt = { id: attempt.id, attemptID: attempt.attemptID, kind: attempt.kind };
    ConnectorsPanel.current?.postAttempt(attempt);
    // El modo `code` espera a que el usuario pegue el código: sondear repintaría el campo.
    if (attempt.status !== "pending" || attempt.mode === "code") {
      return;
    }
    const { id, attemptID, kind } = attempt;
    connectorAttempt.timer = setTimeout(() => void pollConnectorAttempt(kind, id, attemptID, 0), 1000);
  }

  async function pollConnectorAttempt(
    kind: "oauth" | "command",
    id: string,
    attemptID: string,
    tries: number
  ): Promise<void> {
    if (connectorAttempt?.attemptID !== attemptID) {
      return; // cancelado o sustituido por otro intento
    }
    let attempt: ConnectorAttempt;
    try {
      attempt =
        kind === "oauth"
          ? await connectorsService.oauthStatus(id, attemptID)
          : await connectorsService.commandStatus(id, attemptID);
    } catch (err) {
      // Un fallo de red repetido sería un bucle infinito: se corta y se avisa.
      clearConnectorAttempt();
      ConnectorsPanel.current?.postNotice(
        "error",
        err instanceof Error ? err.message : String(err)
      );
      return;
    }
    if (connectorAttempt?.attemptID !== attemptID) {
      return;
    }
    ConnectorsPanel.current?.postAttempt(attempt);
    if (attempt.status === "pending") {
      if (tries >= ATTEMPT_POLL_TRIES) {
        clearConnectorAttempt();
        ConnectorsPanel.current?.postAttempt({
          id,
          attemptID,
          kind,
          status: "expired",
          message: "La autorización caducó sin respuesta. Vuelve a iniciarla.",
        });
        return;
      }
      connectorAttempt.timer = setTimeout(
        () => void pollConnectorAttempt(kind, id, attemptID, tries + 1),
        ATTEMPT_POLL_MS
      );
      return;
    }
    clearConnectorAttempt();
    if (attempt.status === "complete") {
      await refreshConnectorsPanel();
      ConnectorsPanel.current?.postNotice("info", "Conector añadido.");
      return;
    }
    ConnectorsPanel.current?.postNotice(
      "error",
      attempt.message || "No se pudo completar la autorización."
    );
  }

  function clearConnectorAttempt(): void {
    if (connectorAttempt?.timer) {
      clearTimeout(connectorAttempt.timer);
    }
    connectorAttempt = undefined;
  }

  /** Sin `await` desde `refreshCatalog`: pregunta a Codex y no debe retrasar el resto. */
  async function refreshCodexCatalog(): Promise<void> {
    if (sessionAgent !== "codex") {
      return;
    }
    const root = projectRoot();
    const seq = ++codexCatalogSeq;
    try {
      const previous = codexCatalogNow();
      const [skills, mcp] = await Promise.all([
        codexSkills(root).catch(() => previous?.skills ?? []),
        codexMcp(root).catch(() => previous?.mcp ?? []),
      ]);
      if (seq !== codexCatalogSeq || sessionAgent !== "codex" || projectRoot() !== root) {
        return;
      }
      codexCatalogCache = { root, skills, mcp };
      updateExplorer(buildExplorerData());
    } catch {
      // Sin respuesta se conserva lo anterior.
    }
  }

  async function refreshCatalog(): Promise<void> {
    void refreshCodexCatalog();
    const [mcp, skills, plugins, accept, liveMcp] = await Promise.all([
      loadMcpServers(),
      loadSkills(),
      loadPlugins(disabledPlugins),
      loadAutoAccept(),
      // El catálogo de opencode solo se pinta con su proveedor activo: con Claude o Codex
      // no hay a quién preguntar y no se paga el viaje al CLI.
      sessionAgent === "opencode" ? liveMcpServers() : Promise.resolve([]),
    ]);
    // Los que solo viven en el runtime (p. ej. el servidor de la consola) se suman sin
    // pisar los de la config: mismo nombre = manda el fichero.
    const known = new Set(mcp.map((s) => s.name));
    for (const live of liveMcp) {
      if (known.has(live.name)) {
        continue;
      }
      known.add(live.name);
      mcp.push({
        name: live.name,
        scope: "global",
        type: "remote",
        target: "",
        enabled: live.status === "connected",
        filePath: "",
        keyPath: [],
        usesDisabledFlag: false,
        liveOnly: true,
      });
    }
    catalogData = { mcp, skills, plugins };
    autoAccept = accept;
    updateExplorer(buildExplorerData());
  }

  function recomputeTotals(agents: AgentActivity[]): AgentActivity {
    const totals = emptyActivity("(total)");
    for (const a of agents) {
      totals.tokens.input += a.tokens.input;
      totals.tokens.output += a.tokens.output;
      totals.tokens.reasoning += a.tokens.reasoning;
      totals.tokens.cacheRead += a.tokens.cacheRead;
      totals.tokens.cacheWrite += a.tokens.cacheWrite;
      totals.tokens.total += a.tokens.total;
      totals.cost += a.cost;
      totals.workMs += a.workMs;
      totals.messages += a.messages;
      totals.sessions += a.sessions;
      totals.lastActive = Math.max(totals.lastActive, a.lastActive);
      totals.working = totals.working || a.working;
      totals.workingSessions += a.workingSessions;
    }
    return totals;
  }

  function toDisplay(snapshot: StatsSnapshot): StatsSnapshot {
    const agents = snapshot.agents.map((a) => applyBaseline(a, baselines[a.agent]));
    return { ...snapshot, agents, totals: recomputeTotals(agents) };
  }

  function keyOf(snapshot: StatsSnapshot): string {
    // El agente y el modelo de la sesión entran en la clave: si se cambia desde el TUI, el bloque tiene que seguirlo.
    const session = pickSession(snapshot);
    const head = `${snapshot.ok}|${snapshot.error ?? ""}|${snapshot.dbs.length}|${session?.id ?? ""}|${session?.agent ?? ""}|${session?.model ?? ""}`;
    const body = snapshot.agents
      .map(
        (a) =>
          `${a.agent}:${a.tokens.total}:${a.workMs}:${a.messages}:${a.working ? 1 : 0}:${a.streaming ? 1 : 0}:${a.sessions}`
      )
      .join(";");
    return `${head}|${body}`;
  }

  async function refreshStats(force = false): Promise<void> {
    if (sessionAgent !== "opencode") {
      // La BD que mide StatsService es la de opencode: con otro agente no se paga ese escaneo.
      contextView.update(
        sessionAgent === "claude"
          ? claudeContext(projectRoot())
          : sessionAgent === "codex"
            ? codexContext(projectRoot())
            : {
                ok: false,
                agent: "agy",
                error: "El contexto de Antigravity todavía no se mide.",
                used: 0,
                limit: 0,
                slices: [],
                scannedAt: Date.now(),
              }
      );
      // Claude, Codex y Antigravity sacan las tarjetas de la misma pasada que alimenta el explorador:
      // actividad y color por nombre sin duplicar lecturas.
      const claudeData =
        sessionAgent === "claude" ? claudeExplorer(projectRoot()) : undefined;
      const codexData =
        sessionAgent === "codex" ? currentCodexExplorer() : undefined;
      const agyData = sessionAgent === "agy" ? agyExplorer(projectRoot()) : undefined;
      updateExplorer(buildExplorerData(claudeData, codexData, agyData));
      // Este sondeo es lo que ve los cambios en disco: el tablero, solo si cambió.
      AssignPanel.current?.updateIfChanged(assignData(agyData));
      const cli = claudeData ?? codexData ?? agyData;
      voicePanel?.updateAgents(
        cli
          ? cli.activity.map((a) => ({
              name: a.agent,
              streaming: a.streaming,
              color: [...cli.agents.project, ...cli.agents.global, ...cli.agents.builtin].find(
                (x) => x.name === a.agent
              )?.color,
            }))
          : []
      );
      return;
    }
    const raw = await statsService.collect();
    if (sessionAgent !== "opencode") return;
    lastRaw = raw;
    const disp = toDisplay(raw);
    const info = await contextService.collect();
    // Una lectura de opencode en vuelo puede terminar después de cambiar de proveedor.
    if (sessionAgent !== "opencode") return;
    contextView.update(info);
    // El panel de voz sigue a los agentes en vuelo aunque el snapshot no haya cambiado:
    // el `key` solo corta el resto de la actualización.
    voicePanel?.updateAgents(
      disp.agents
        .filter((a) => a.working)
        .map((a) => {
          // Precedencia del explorador: proyecto sobre global. Los integrados sin
          // override no están en `agentList`: van sin color (acento del tema).
          const def =
            agentList.project.find((x) => x.name === a.agent) ??
            agentList.global.find((x) => x.name === a.agent);
          return { name: a.agent, streaming: a.streaming, color: def?.frontmatter.color };
        })
    );
    const key = keyOf(disp);
    if (!force && key === lastKey) {
      return;
    }
    lastKey = key;
    display = disp;
    StatsPanel.current?.update(disp);
    updateExplorer(buildExplorerData());
  }

  async function resetAgent(agent: string): Promise<void> {
    const raw = lastRaw ?? (await statsService.collect());
    const act = raw.agents.find((a) => a.agent === agent);
    if (act) {
      baselines[agent] = entryFromActivity(act);
      await saveBaselines(context, baselines);
    }
    await refreshStats(true);
    void vscode.window.setStatusBarMessage(`opencode: contadores de "${agent}" reiniciados.`, 4000);
  }

  async function clearAgent(agent: string): Promise<void> {
    if (baselines[agent]) {
      delete baselines[agent];
      await saveBaselines(context, baselines);
    }
    await refreshStats(true);
    void vscode.window.setStatusBarMessage(
      `opencode: contadores de "${agent}" vuelven a mostrar el histórico completo.`,
      4000
    );
  }

  async function resetAllAgents(): Promise<void> {
    const raw = lastRaw ?? (await statsService.collect());
    for (const a of raw.agents) {
      baselines[a.agent] = entryFromActivity(a);
    }
    await saveBaselines(context, baselines);
    await refreshStats(true);
    void vscode.window.setStatusBarMessage("opencode: contadores de todos los agentes reiniciados.", 4000);
  }

  async function clearAllAgents(): Promise<void> {
    baselines = {};
    await saveBaselines(context, baselines);
    await refreshStats(true);
    void vscode.window.setStatusBarMessage("opencode: histórico completo restaurado.", 4000);
  }

  function openStatsPanel(): void {
    StatsPanel.open(context, {
      reset: async (agent?: string) => (agent ? resetAgent(agent) : resetAllAgents()),
      clear: async (agent?: string) => (agent ? clearAgent(agent) : clearAllAgents()),
      refresh: async () => refreshStats(true),
    });
    if (display) {
      StatsPanel.current?.update(display);
    }
    void refreshStats(true);
  }

  /**
   * Color de una fila del timeline de prompts: hex del `.md` (proyecto sobre global), nombre de
   * tema de opencode pasado a la paleta Alfred o, si no, relleno por rol del agente.
   */
  function promptColorOf(name: string): string | undefined {
    const def =
      agentList.project.find((x) => x.name === name) ??
      agentList.global.find((x) => x.name === name);
    const hex = frontmatterHex(def?.frontmatter.color ?? "");
    if (hex) {
      return hex;
    }
    // Sin color, con un nombre que no es de tema, o sin fichero: se tiñe por rol.
    const mode = def?.frontmatter.mode;
    if (mode === "subagent") {
      return PROMPT_FALLBACK_COLORS.subagent;
    }
    if (mode === "primary" || mode === "all") {
      return PROMPT_FALLBACK_COLORS.primary;
    }
    if (!def || (BUILTIN_AGENTS as readonly string[]).includes(name)) {
      return PROMPT_FALLBACK_COLORS.builtin;
    }
    // Un `.md` sin `mode` se pinta como primary, igual que en el explorador.
    return PROMPT_FALLBACK_COLORS.primary;
  }

  /**
   * Color de fila con Claude o Codex: la sesión principal como primary, el `color:` de
   * `.claude/agents/<nombre>.md` (proyecto sobre global) y, si no, relleno de subagente. Lo
   * guardado de opencode en el mismo proyecto conserva sus colores.
   */
  function cliPromptColorOf(): (name: string) => string | undefined {
    const hexOf = new Map<string, string | undefined>();
    if (sessionAgent === "claude") {
      const { project, global } = claudeSubagents(projectRoot());
      for (const agent of [...global, ...project]) {
        hexOf.set(agent.name, frontmatterHex(typeof agent.color === "string" ? agent.color : ""));
      }
    }
    return (name) => {
      if (name === "CLAUDE" || name === "CODEX" || name === "GEMINI") {
        return PROMPT_FALLBACK_COLORS.primary;
      }
      if (hexOf.has(name)) {
        return hexOf.get(name) ?? PROMPT_FALLBACK_COLORS.subagent;
      }
      return promptColorOf(name);
    };
  }

  /** Snapshot de fallo: conserva lo ya visto y lleva el mensaje al banner del panel. */
  function promptFailure(detail: string): PromptStatsSnapshot {
    return {
      ok: false,
      error: detail,
      monitor: promptStats.monitoring,
      monitorSince: promptStats.monitorSince,
      project: projectRoot(),
      scannedAt: Date.now(),
      prompts: lastPromptSnapshot?.prompts ?? [],
      savedCount: lastPromptSnapshot?.savedCount ?? 0,
    };
  }

  /** Relee el historial (y las bases de opencode si el monitor manda) y lo pinta en la pestaña. */
  async function refreshPrompts(): Promise<void> {
    if (promptBusy) {
      // Un escaneo no se solapa con el anterior: al terminar se repite una sola vez con lo nuevo.
      promptPending = true;
      return;
    }
    promptBusy = true;
    try {
      const snapshot = await promptStats.collect({
        project: projectRoot(),
        agent: sessionAgent,
        colorOf: sessionAgent === "opencode" ? promptColorOf : cliPromptColorOf(),
      });
      lastPromptSnapshot = snapshot;
      PromptStatsPanel.current?.update(snapshot);
    } catch (err) {
      // Leer el almacén no puede tumbar la extensión: el error se va al banner del panel.
      lastPromptSnapshot = promptFailure(err instanceof Error ? err.message : String(err));
      PromptStatsPanel.current?.update(lastPromptSnapshot);
    }
    const again = promptPending;
    promptPending = false;
    promptBusy = false;
    if (again) {
      // El pending se consume siempre, haya error o no: sin bucles si el escaneo falla.
      void refreshPrompts();
    }
  }

  async function setPromptMonitor(on: boolean): Promise<void> {
    promptMonitor = on;
    await context.globalState.update(PROMPT_MONITOR, on);
    await promptStats.setMonitor(on);
    restartPolling();
    await refreshPrompts();
  }

  async function clearPromptRecords(): Promise<void> {
    const yes = "Borrar";
    const choice = await vscode.window.showWarningMessage(
      "¿Borrar el registro de prompts guardado? Después no hay forma de recuperarlo.",
      { modal: true },
      yes
    );
    if (choice !== yes) {
      return;
    }
    await promptStats.clear();
    await refreshPrompts();
    void vscode.window.setStatusBarMessage("opencode: registro de prompts borrado.", 4000);
  }

  async function removePromptRecords(ids: string[]): Promise<void> {
    if (ids.length === 0) {
      return;
    }
    const removed = await promptStats.delete(ids);
    if (removed === 0) {
      return;
    }
    await refreshPrompts();
    void vscode.window.setStatusBarMessage(
      removed === 1 ? "opencode: prompt borrado del historial." : `opencode: ${removed} prompts borrados del historial.`,
      4000
    );
  }

  function openPromptStatsPanel(): void {
    PromptStatsPanel.open(context, {
      refresh: async () => refreshPrompts(),
      setMonitor: async (on: boolean) => setPromptMonitor(on),
      clear: async () => clearPromptRecords(),
      remove: async (ids: string[]) => removePromptRecords(ids),
    });
    if (lastPromptSnapshot) {
      PromptStatsPanel.current?.update(lastPromptSnapshot);
    }
    void refreshPrompts();
  }

  let timer: ReturnType<typeof setInterval> | undefined;
  function restartPolling(): void {
    if (timer) {
      clearInterval(timer);
      timer = undefined;
    }
    const cfg = vscode.workspace.getConfiguration("opencodeAgents");
    const live = cfg.get<boolean>("watchLive", true);
    // Con los dos apagados no hay nada que sondear: ni temporizador. El analizador de prompts
    // puede ir solo aunque `watchLive` esté off, pero con su monitor off no consulta ninguna BD.
    if (!live && !promptMonitor) {
      return;
    }
    const interval = Math.max(500, cfg.get<number>("liveIntervalMs", 2000));
    timer = setInterval(() => {
      if (live) {
        void refreshStats();
      }
      if (promptMonitor) {
        void refreshPrompts();
      }
    }, interval);
  }
  context.subscriptions.push({ dispose: () => timer && clearInterval(timer) });

  context.subscriptions.push(
    vscode.commands.registerCommand("opencodeAgents.refresh", refresh),

    vscode.commands.registerCommand("opencodeAgents.editInstructions", () =>
      openInstructions("global")
    ),

    vscode.commands.registerCommand("opencodeAgents.editProjectInstructions", () =>
      openInstructions("project")
    ),

    vscode.commands.registerCommand("opencodeAgents.createAgent", () =>
      sessionAgent !== "opencode"
        ? void handleAction({ type: "createAgent", mode: "primary" })
        : createAgent(context, "primary", refresh)
    ),

    vscode.commands.registerCommand("opencodeAgents.createSubagent", () =>
      sessionAgent !== "opencode"
        ? void handleAction({ type: "createAgent", mode: "subagent" })
        : createAgent(context, "subagent", refresh)
    ),

    vscode.commands.registerCommand("opencodeAgents.showStats", () => openStatsPanel()),

    vscode.commands.registerCommand("opencodeAgents.showPromptStats", () =>
      openPromptStatsPanel()
    ),

    vscode.commands.registerCommand("opencodeAgents.assignModels", () =>
      void openAssignPanel()
    ),

    vscode.commands.registerCommand("opencodeAgents.pizarra", () =>
      void PizarraPanel.open(context)
    ),

    vscode.commands.registerCommand("opencodeAgents.todo", () => TodoPanel.open(context, todoProyectosConocidos)),

    vscode.commands.registerCommand("opencodeAgents.menteLocal", () =>
      void openMenteLocalPanel()
    ),

    vscode.commands.registerCommand("opencodeAgents.openChatbot", () => openChatbot()),

    vscode.commands.registerCommand("opencodeAgents.imageGenerator", () =>
      ImageGenPanel.open(context)
    ),

    vscode.commands.registerCommand("opencodeAgents.projectExplorer", () =>
      ProjectExplorerPanel.open(context)
    ),

    vscode.commands.registerCommand("opencodeAgents.databases", () =>
      DatabasesPanel.open(context)
    ),

    vscode.commands.registerCommand("opencodeAgents.ftp", () =>
      FtpPanel.open(context)
    ),

    vscode.commands.registerCommand("opencodeAgents.radar", () => {
      RadarPanel.open(context, radar);
    }),

    vscode.commands.registerCommand("opencodeAgents.radarSync", async () => {
      await radar.sync(true);
      const estado = radar.estadoActual();
      if (estado.fase === "sinBase") {
        void vscode.window.showWarningMessage(`Radar sin base de datos: ${estado.mensaje ?? "MariaDB no responde."}`);
      } else if (estado.fase === "error") {
        void vscode.window.showErrorMessage(`Radar: ${estado.mensaje ?? "error desconocido."}`);
      } else if (estado.mensaje) {
        void vscode.window.showInformationMessage(estado.mensaje);
      }
    }),

    // El tema se aplica solo: lo reparte el oyente de configuración. Aquí no se avisa.
    vscode.commands.registerCommand("opencodeAgents.theme", async () => {
      const actual = currentTheme();
      const picked = await vscode.window.showQuickPick(
        THEMES.map((item) => ({
          label: item.label,
          description: item.id === actual ? "activo" : item.description,
          id: item.id,
        })),
        { placeHolder: "Estilo visual de Alfred" }
      );
      if (!picked) {
        return;
      }
      await vscode.workspace
        .getConfiguration("opencodeAgents")
        .update("theme", picked.id, vscode.ConfigurationTarget.Global);
    }),

    vscode.commands.registerCommand(
      "opencodeAgents.openInAlfred3D",
      async (uri?: vscode.Uri) => {
        const target = uri ?? vscode.window.activeTextEditor?.document.uri;
        if (!target) {
          void vscode.window.showWarningMessage(
            "Abre o selecciona un fichero .blend para verlo en Alfred 3D."
          );
          return;
        }
        if (!target.fsPath.toLowerCase().endsWith(".blend")) {
          void vscode.window.showWarningMessage("Ese fichero no es un .blend.");
          return;
        }
        await vscode.commands.executeCommand(
          "vscode.openWith",
          target,
          BlendViewerProvider.viewType
        );
      }
    ),

    vscode.commands.registerCommand("opencodeAgents.resetAllStats", () => resetAllAgents()),

    vscode.commands.registerCommand("opencodeAgents.clearAllStats", () => clearAllAgents()),

    vscode.commands.registerCommand("opencodeAgents.addPlugin", () =>
      sessionAgent !== "opencode" ? void handleAction({ type: "addPlugin" }) : addPlugin()
    ),

    vscode.commands.registerCommand("opencodeAgents.newSession", () => {
      openTerminal("__new__", "opencode", projectRoot(), "opencode");
    })
  );

  async function openInstructions(scope: Scope): Promise<void> {
    // Claude y Codex no comparten el editor de AGENTS.md de opencode: se abre su fichero.
    if (sessionAgent !== "opencode") {
      await handleAction({ type: "editInstructions", scope });
      return;
    }
    if (scope === "project" && !projectRoot()) {
      void vscode.window.showWarningMessage("Abre una carpeta de proyecto para editar su AGENTS.md.");
      return;
    }
    await InstructionsPanel.open(context, scope, { onSaved: refresh });
  }

  async function openFile(file: string): Promise<void> {
    try {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
      await vscode.window.showTextDocument(doc, { preview: false });
    } catch (err) {
      void vscode.window.showErrorMessage(
        `No se pudo abrir ${file}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  /** Agente de la última carga; sin scope busca primero en el proyecto y luego en el global. */
  function findLoadedAgent(name: string, scope?: Scope | "builtin"): Agent | undefined {
    if (scope === "builtin") {
      // La fila del integrado es SU SOBRESCRITURA cuando existe (project > global): el formulario
      // edita ese .md y ofrece borrarla. Sin .md, el integrado, que no tiene fichero.
      return (
        agentList.project.find((a) => a.name === name) ??
        agentList.global.find((a) => a.name === name) ??
        agentList.builtins.find((a) => a.name === name)
      );
    }
    const groups =
      scope === "global"
        ? [agentList.global]
        : scope === "project"
          ? [agentList.project]
          : [agentList.project, agentList.global];
    return groups.map((g) => g.find((a) => a.name === name)).find(Boolean);
  }

  async function addPlugin(): Promise<void> {
    const input = await vscode.window.showInputBox({
      prompt: "Paquete npm o ruta de carpeta del plugin",
      placeHolder: "@usuario/paquete o ./.opencode/plugins",
      validateInput: (v) => (v.trim() ? undefined : "Escribe un paquete o una ruta"),
    });
    const spec = input?.trim();
    if (!spec) {
      return;
    }
    const scope = await pickScope("¿Dónde añadir el plugin?");
    if (!scope) {
      return;
    }
    try {
      const file = await setPluginEnabled(spec, scope, true);
      await setPluginDisabled(spec, scope, false, file);
      await refreshCatalog();
      void vscode.window.setStatusBarMessage(
        `opencode: plugin "${spec}" añadido. Reinicia opencode para aplicarlo.`,
        5000
      );
    } catch (err) {
      void vscode.window.showErrorMessage(
        `No se pudo añadir el plugin: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  /** Aplica un cambio de catálogo y recuerda que opencode no lo recarga en caliente. */
  async function catalogEdit(run: () => Promise<void>, what: string): Promise<void> {
    try {
      await run();
      await refreshCatalog();
      void vscode.window.setStatusBarMessage(
        `opencode: ${what}. Reinicia opencode para aplicarlo.`,
        5000
      );
    } catch (err) {
      void vscode.window.showErrorMessage(
        `No se pudo actualizar: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  /**
   * Abre las instrucciones que carga Claude, Codex o Antigravity en el scope pedido. En proyecto, si no hay
   * ninguna se ofrece crearlas; no se escribe a la fuerza. En global se mantiene la creación
   * silenciosa de siempre.
   */
  async function openCliInstructions(agent: "claude" | "codex" | "agy", scope: Scope): Promise<void> {
    const name = agent === "claude" ? "CLAUDE.md" : "AGENTS.md";
    if (scope === "project" && !projectRoot()) {
      void vscode.window.showWarningMessage(`Abre una carpeta de proyecto para editar su ${name}.`);
      return;
    }
    const file = {
      claude: claudeInstructionsFile,
      codex: codexInstructionsFile,
      agy: agyInstructionsFile,
    }[agent](scope, projectRoot());
    if (existsSync(file)) {
      await openFile(file);
      return;
    }
    if (scope === "project") {
      const crear = `Crear ${name}`;
      const choice = await vscode.window.showInformationMessage(
        agent === "claude"
          ? "El proyecto no tiene CLAUDE.md ni AGENTS.md."
          : "El proyecto no tiene AGENTS.md.",
        crear
      );
      if (choice !== crear) {
        return;
      }
    }
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await writeAtomic(file, "");
    } catch (err) {
      void vscode.window.showErrorMessage(
        `No se pudo crear ${path.basename(file)}: ${err instanceof Error ? err.message : String(err)}`
      );
      return;
    }
    await openFile(file);
  }

  /**
   * Acciones del Explorador cuando el proveedor elegido es Claude. Devuelve true si la
   * acción era suya; las que no lo son siguen el camino de opencode.
   */
  async function handleClaudeAction(action: ExplorerAction): Promise<boolean> {
    switch (action.type) {
      case "editAgent": {
        if (action.scope === "builtin") {
          // La fila CLAUDE es la sesión principal: su fichero son las instrucciones.
          await openCliInstructions("claude", projectRoot() ? "project" : "global");
          return true;
        }
        const file = claudeAgentFile(action.name, action.scope, projectRoot());
        if (file && existsSync(file)) {
          // El editor rico de opencode no sirve aquí: los campos de un subagente de
          // Claude (tools, permissionMode, effort…) no existen en opencode.
          await ClaudeAgentPanel.open(context, {
            mode: "edit",
            name: action.name,
            scope: action.scope,
            filePath: file,
            projectRoot: projectRoot(),
            onSaved: refresh,
          });
        } else {
          void vscode.window.showWarningMessage(
            "No encuentro el fichero de ese agente de Claude."
          );
        }
        return true;
      }

      case "createAgent": {
        // El nombre se pide dentro del formulario, no en un input box.
        await ClaudeAgentPanel.open(context, {
          mode: "create",
          scope: projectRoot() ? "project" : "global",
          projectRoot: projectRoot(),
          onSaved: refresh,
        });
        return true;
      }

      case "toggleMcp":
      case "togglePlugin": {
        const isMcp = action.type === "toggleMcp";
        const root = projectRoot();
        const claude = claudeExplorer(root);
        const item = (isMcp ? claude.mcp : claude.plugins).find(
          (i) => i.name === action.name && i.scope === action.scope
        );
        if (!item) {
          void vscode.window.showWarningMessage(
            `No encuentro ese ${isMcp ? "servidor MCP" : "plugin"} en la configuración de Claude.`
          );
          return true;
        }
        if (isMcp && item.filePath && isSamePath(item.filePath, globalStateFile())) {
          // Usuarios y locales no tienen interruptor en settings: se le pide a la sesión
          // viva (`/mcp disable|enable`), que lo guarda por proyecto. ~/.claude.json no
          // se escribe a mano (guarda la cuenta).
          const live = claudeLiveSessions(projectRoot());
          const terminal = claudeTerminal(live);
          if (!/^[A-Za-z0-9._-]{1,100}$/.test(item.name)) {
            vscode.window.showWarningMessage("El nombre de ese servidor MCP no se puede enviar a Claude.");
            return true;
          }
          const orden = `/mcp ${item.enabled ? "disable" : "enable"} ${item.name}`;
          if (!terminal) {
            // Sin terminal de VS Code: consola de la sesión viva de fuera (solo Windows).
            const enviado = await sendPromptToClaudeConsole(orden, contextView.currentSessionId(), false);
            if (enviado) {
              void vscode.window.setStatusBarMessage(
                `Claude: ${item.enabled ? "desactivación" : "activación"} de "${item.name}" pedida a ${enviado}.`,
                4000
              );
            } else if (process.platform !== "win32" || live.length === 0) {
              void vscode.window.showWarningMessage(
                "Abre una sesión de Claude de este proyecto para activar o desactivar sus MCP."
              );
            }
            return true;
          }
          const session =
            live.find((s) => s.name && s.name.toLowerCase() === terminal.name.toLowerCase()) ??
            live[0];
          // Con un diálogo abierto, el texto y el Enter caerían en él: no se inyecta.
          if (session?.status === "waiting") {
            void vscode.window.setStatusBarMessage(
              "Claude tiene un diálogo abierto: respóndelo y vuelve a alternar el MCP.",
              5000
            );
            return true;
          }
          terminal.sendText(orden);
          void vscode.window.setStatusBarMessage(
            `Claude: ${item.enabled ? "desactivación" : "activación"} de "${item.name}" pedida a la sesión.`,
            4000
          );
          return true;
        }
        try {
          await setClaudeItem(
            isMcp ? "mcp" : "plugin",
            action.name,
            action.scope,
            !item.enabled,
            root
          );
        } catch (err) {
          void vscode.window.showErrorMessage(
            `No se pudo actualizar: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        refresh();
        return true;
      }

      case "toggleSkill":
        // Claude no deja apagarlas: lo que lance setClaudeItem es lo que se avisa.
        try {
          await setClaudeItem("skill", action.name, action.scope, false, projectRoot());
        } catch (err) {
          void vscode.window.showWarningMessage(err instanceof Error ? err.message : String(err));
        }
        return true;

      case "addPlugin":
        // Los plugins de Claude se gestionan con su propio CLI, no con un campo de config.
        void vscode.window.showWarningMessage(
          "Los plugins de Claude se instalan con «claude plugin» en su terminal, no desde aquí."
        );
        return true;

      case "setAutoAccept": {
        const root = projectRoot();
        const live = claudeLiveSessions(root);
        const terminal = claudeTerminal(live);
        const session =
          live.find((s) => s.name && s.name.toLowerCase() === terminal?.name.toLowerCase()) ??
          live[0];
        // Con un diálogo abierto, Shift+Tab cicla sus opciones en vez del modo: no se toca.
        if (terminal && session?.status === "waiting") {
          void vscode.window.setStatusBarMessage(
            "Claude tiene un diálogo abierto: respóndelo y vuelve a alternar los permisos.",
            5000
          );
          return true;
        }
        // El modo vivo se lee del transcript; si aún no hay evento, del ajuste guardado.
        // El memo cubre lo que el transcript tarda un turno en reflejar.
        const liveMode = session ? claudeSessionMode(root, session.sessionId) : undefined;
        const previous =
          session &&
          claudeModeMemo?.sessionId === session.sessionId &&
          claudeModeMemo.offset === liveMode?.offset
            ? claudeModeMemo.mode
            : liveMode?.mode ?? claudePermissionMode();
        try {
          await setClaudeAutoAccept(action.on);
        } catch (err) {
          void vscode.window.showErrorMessage(
            `No se pudo cambiar los permisos: ${err instanceof Error ? err.message : String(err)}`
          );
          return true;
        }
        refresh();
        // Claude no expone el modo por API: se pulsa Shift+Tab en su terminal, el mismo
        // ciclo del CLI (`auto → default → acceptEdits → plan → auto`).
        if (terminal && session) {
          const target = action.on ? "auto" : "default";
          const presses = previous ? claudeModePresses(previous, target) : undefined;
          if (presses !== undefined) {
            for (let i = 0; i < presses; i++) {
              terminal.sendText("\x1b[Z", false);
              await new Promise((resolve) => setTimeout(resolve, 120));
            }
            claudeModeMemo = {
              sessionId: session.sessionId,
              mode: target,
              offset: liveMode?.offset,
            };
            void vscode.window.setStatusBarMessage(
              presses === 0
                ? `Claude ya estaba en modo ${action.on ? "automático" : "manual"}.`
                : `Claude: permisos en modo ${action.on ? "automático" : "manual"}.`,
              4000
            );
          } else {
            // Sin saber el modo vivo no se cicla a ciegas: queda para la próxima sesión.
            void vscode.window.setStatusBarMessage(
              "Claude aplicará el modo al abrir una sesión nueva.",
              4000
            );
          }
        }
        return true;
      }

      case "editInstructions": {
        await openCliInstructions("claude", action.scope);
        return true;
      }

      default:
        return false;
    }
  }

  /**
   * Acciones del Explorador cuando el proveedor elegido es Codex. Devuelve true si la
   * acción era suya; las que no lo son siguen el camino de opencode.
   */
  async function handleCodexAction(action: ExplorerAction): Promise<boolean> {
    switch (action.type) {
      case "editAgent": {
        if (action.scope === "builtin") {
          // La fila CODEX es la sesión principal: su fichero son las instrucciones.
          await openCliInstructions("codex", projectRoot() ? "project" : "global");
          return true;
        }
        // Los antiguos (`[agents.x]`) abren config.toml; el resto, su TOML.
        const file = codexExplorer(projectRoot()).agents[action.scope].find(
          (a) => a.name === action.name
        )?.filePath;
        if (file && existsSync(file)) {
          await openFile(file);
        } else {
          void vscode.window.showWarningMessage("No encuentro el fichero de ese agente de Codex.");
        }
        return true;
      }

      case "createAgent": {
        const name = await vscode.window.showInputBox({
          prompt: "Nombre del agente de Codex",
          placeHolder: "mi-agente",
          validateInput: (v) =>
            /^[a-z0-9][a-z0-9_-]*$/.test(v) ? undefined : "Minúsculas, números, guion y guion bajo",
        });
        if (!name) {
          return true;
        }
        let scope: Scope = "global";
        if (projectRoot()) {
          const picked = await vscode.window.showQuickPick(
            [
              { label: "Proyecto", description: ".codex/agents (solo este proyecto)", scope: "project" as const },
              { label: "Usuario", description: "~/.codex/agents (global)", scope: "global" as const },
            ],
            { title: "Scope", placeHolder: "¿Dónde se crea el agente?" }
          );
          if (!picked) {
            return true;
          }
          scope = picked.scope;
        }
        try {
          await openFile(await createCodexAgent(scope, name, projectRoot()));
        } catch (err) {
          void vscode.window.showErrorMessage(
            `No se pudo crear el agente: ${err instanceof Error ? err.message : String(err)}`
          );
          return true;
        }
        refresh();
        return true;
      }

      case "toggleMcp":
      case "togglePlugin": {
        const isMcp = action.type === "toggleMcp";
        const codex = codexExplorer(projectRoot());
        // Un MCP de proyecto puede llamarse como uno global: manda también el scope.
        const item = (isMcp ? codex.mcp : codex.plugins).find(
          (i) => i.name === action.name && i.scope === action.scope
        );
        if (!item) {
          void vscode.window.showWarningMessage(
            `No encuentro ese ${isMcp ? "servidor MCP" : "plugin"} en la configuración de Codex.`
          );
          return true;
        }
        try {
          await setCodexItem(isMcp ? "mcp" : "plugin", action.name, !item.enabled, item.filePath);
        } catch (err) {
          void vscode.window.showErrorMessage(
            `No se pudo actualizar: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        refresh();
        return true;
      }

      case "toggleSkill": {
        const skill = codexCatalogNow()?.skills.find(
          (i) => i.name === action.name && i.scope === action.scope && i.filePath === action.filePath
        );
        if (!skill?.filePath) {
          void vscode.window.showWarningMessage("No encuentro esa skill de Codex.");
          return true;
        }
        try {
          await setCodexSkill(skill.filePath, !skill.enabled);
        } catch (err) {
          void vscode.window.showErrorMessage(
            `No se pudo actualizar: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        await refreshCodexCatalog();
        return true;
      }

      case "addPlugin":
        // Los plugins de Codex se declaran en el TOML; aquí no se inventan.
        void vscode.window.showWarningMessage(
          'Los plugins de Codex se añaden en config.toml (sección [plugins."nombre@marketplace"]).'
        );
        return true;

      case "setAutoAccept":
        try {
          await setCodexAutoAccept(action.on);
        } catch (err) {
          void vscode.window.showErrorMessage(
            `No se pudo cambiar los permisos: ${err instanceof Error ? err.message : String(err)}`
          );
          return true;
        }
        refresh();
        return true;

      case "editInstructions": {
        await openCliInstructions("codex", action.scope);
        return true;
      }

      default:
        return false;
    }
  }

  /** Acciones del Explorador con Antigravity. Mismo contrato que `handleCodexAction`. */
  async function handleAgyAction(action: ExplorerAction): Promise<boolean> {
    switch (action.type) {
      case "editAgent": {
        if (action.scope === "builtin") {
          // La fila GEMINI es la sesión principal: su fichero son las instrucciones.
          await openCliInstructions("agy", projectRoot() ? "project" : "global");
          return true;
        }
        const file = agyExplorer(projectRoot()).agents[action.scope].find(
          (a) => a.name === action.name
        )?.filePath;
        if (file) {
          await openFile(file);
        } else {
          void vscode.window.showWarningMessage("No encuentro el fichero de ese agente de Antigravity.");
        }
        return true;
      }

      case "createAgent": {
        const name = await vscode.window.showInputBox({
          prompt: "Nombre del agente de Antigravity",
          placeHolder: "mi-agente",
          validateInput: (v) =>
            /^[a-z0-9][a-z0-9_-]*$/.test(v) ? undefined : "Minúsculas, números, guion y guion bajo",
        });
        if (!name) {
          return true;
        }
        let scope: Scope = "global";
        if (projectRoot()) {
          const picked = await vscode.window.showQuickPick(
            [
              { label: "Proyecto", description: ".agents/agents (solo este proyecto)", scope: "project" as const },
              { label: "Usuario", description: "~/.gemini/config/agents (global)", scope: "global" as const },
            ],
            { title: "Scope", placeHolder: "¿Dónde se crea el agente?" }
          );
          if (!picked) {
            return true;
          }
          scope = picked.scope;
        }
        try {
          await openFile(await createAgyAgent(scope, name, projectRoot()));
        } catch (err) {
          void vscode.window.showErrorMessage(
            `No se pudo crear el agente: ${err instanceof Error ? err.message : String(err)}`
          );
          return true;
        }
        refresh();
        return true;
      }

      case "toggleMcp":
      case "togglePlugin": {
        const isMcp = action.type === "toggleMcp";
        const agy = agyExplorer(projectRoot());
        const item = (isMcp ? agy.mcp : agy.plugins).find(
          (i) => i.name === action.name && i.scope === action.scope
        );
        if (!item) {
          void vscode.window.showWarningMessage(
            `No encuentro ese ${isMcp ? "servidor MCP" : "plugin"} en la configuración de Antigravity.`
          );
          return true;
        }
        try {
          await setAgyItem(isMcp ? "mcp" : "plugin", item, !item.enabled);
        } catch (err) {
          void vscode.window.showErrorMessage(
            `No se pudo actualizar: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        refresh();
        return true;
      }

      case "toggleSkill":
        void vscode.window.showWarningMessage("Antigravity no permite apagar una skill suelta.");
        return true;

      case "addPlugin":
        void vscode.window.showWarningMessage(
          "Los plugins de Antigravity se instalan en su terminal: agy plugin install <nombre>."
        );
        return true;

      case "setAutoAccept":
        try {
          await setAgyAutoAccept(action.on);
        } catch (err) {
          void vscode.window.showErrorMessage(
            `No se pudo cambiar los permisos: ${err instanceof Error ? err.message : String(err)}`
          );
          return true;
        }
        refresh();
        return true;

      case "editInstructions":
        await openCliInstructions("agy", action.scope);
        return true;

      default:
        return false;
    }
  }

  /** Ver o eliminar una skill: igual para los cuatro agentes, sobre la lista que pinta el Explorador. */
  async function skillAction(
    action: Extract<ExplorerAction, { type: "viewSkill" | "deleteSkill" }>
  ): Promise<void> {
    const skills = buildExplorerData().skills;
    // La ruta del webview no se usa sin casarla con la lista.
    const skill = skills.find(
      (s) => s.name === action.name && s.scope === action.scope && s.filePath === action.filePath
    );
    if (!skill?.filePath) {
      void vscode.window.showWarningMessage("No encuentro esa skill.");
      refresh();
      return;
    }
    if (action.type === "viewSkill") {
      return openFile(skill.filePath);
    }
    const blocked = skillDeleteBlock(
      skill.filePath,
      codexHome(),
      projectRoot(),
      sessionAgent === "codex"
    );
    if (blocked) {
      void vscode.window.showWarningMessage(blocked);
      return;
    }
    const dir = path.dirname(skill.filePath);
    // agy sigue enlaces y uniones al listar: ahí se quita el enlace, nunca lo que hay detrás.
    const isLink = await fs.lstat(dir).then(
      (s) => s.isSymbolicLink(),
      () => false
    );
    const nested = skills.filter((s) => s.filePath && isWithin(dir, path.dirname(s.filePath)));
    const detail = [
      `Ámbito: ${skill.scope === "global" ? "global" : "proyecto"}`,
      `Carpeta: ${dir}`,
      isLink
        ? "La carpeta es un enlace: solo se quita el enlace, el contenido de destino no se toca."
        : "La carpeta va a la papelera.",
      "Desaparece también para los demás agentes que lean esa carpeta (~/.agents/skills y ~/.claude/skills se comparten).",
      ...(nested.length ? [`Dentro hay además otras skills: ${nested.map((s) => s.name).join(", ")}.`] : []),
    ].join("\n\n");
    const answer = await vscode.window.showWarningMessage(
      `¿Eliminar la skill "${skill.name}"?`,
      { modal: true, detail },
      "Eliminar"
    );
    if (answer !== "Eliminar") {
      return;
    }
    try {
      await (isLink ? fs.unlink(dir) : deletePath(dir, true));
    } catch (err) {
      void vscode.window.showErrorMessage(
        `No se pudo eliminar la skill: ${err instanceof Error ? err.message : String(err)}`
      );
      return;
    }
    void vscode.window.setStatusBarMessage(`Skill "${skill.name}" eliminada.`, 5000);
    refresh();
  }

  async function handleAction(action: ExplorerAction): Promise<void> {
    if (action.type === "viewSkill" || action.type === "deleteSkill") {
      return skillAction(action);
    }
    if (sessionAgent !== "opencode") {
      const handled =
        sessionAgent === "claude"
          ? await handleClaudeAction(action)
          : sessionAgent === "codex"
            ? await handleCodexAction(action)
            : await handleAgyAction(action);
      if (handled) {
        return;
      }
    }
    switch (action.type) {
      case "editInstructions":
        return openInstructions(action.scope);

      case "openLastSession": {
        await closeStarterTabs();
        await pruneEmptyGroups();
        // Mayús+clic: sesión nueva en una consola de Windows aparte, sin mirar las integradas.
        const externa = action.external === true;
        if (externa) {
          try {
            abrirTerminalExterna(sessionAgent, projectRoot() || undefined);
          } catch (err) {
            void vscode.window.showWarningMessage(err instanceof Error ? err.message : String(err));
            return;
          }
        }
        // Con la terminal del agente ya abierta, el botón solo la trae al frente.
        const live = externa
          ? undefined
          : sessionAgent === "claude"
            ? claudeTerminal(claudeLiveSessions(projectRoot()))
            : runningTerminal(sessionAgent);
        if (live) {
          live.show();
          return;
        }
        // Sesión nueva, no la última: el CLI a secas, en el grupo activo. No pasa por
        // `openTerminal`: esa adopta una terminal viva y no lanzaría el comando.
        if (!externa) {
          const terminal = vscode.window.createTerminal({
            name: sessionAgent,
            env: terminalEnv(sessionAgent),
            cwd: projectRoot() || undefined,
            location: { viewColumn: vscode.ViewColumn.Active },
          });
          terminal.show();
          terminal.sendText(sessionAgent);
        }
        // El árbol de sesiones, a la derecha de la terminal recién abierta.
        // El panel es singleton: el agente se mira al llamar, no al abrir.
        SessionsPanel.open(context, {
          load: (id, dir, title) =>
            ({ opencode: openOpencodeSession, claude: openClaudeSession, codex: openCodexSession, agy: openAgySession })[
              sessionAgent
            ](id, dir, title),
          request: async () => {
            if (sessionAgent === "codex") {
              return codexSessionGroups();
            }
            if (sessionAgent === "agy") {
              return agySessionGroups();
            }
            return sessionAgent === "claude" ? claudeSessionGroups() : sessionGroups();
          },
        });
        return;
      }

      case "createAgent":
        return createAgent(context, action.mode, refresh);

      case "editAgent": {
        const agent = findLoadedAgent(action.name, action.scope);
        if (!agent) {
          return;
        }
        return EditorPanel.open(context, agent, {
          mode: agent.source === "builtin" ? "create" : "edit",
          onSaved: refresh,
        });
      }

      case "activateAgent": {
        // Cambia el agente de la sesión viva de la TUI, como Shift+Tab: no toca el modelo ni el .md.
        if (sessionAgent !== "opencode") {
          return;
        }
        const session = await liveSession();
        if (!session) {
          return;
        }
        const id = session.id;
        const label = session.title || id;
        try {
          // El cuerpo solo admite la clave `agent`: el OpenAPI la declara con `additionalProperties: false`.
          await opencodeApi("POST", `/api/session/${id}/agent`, { agent: action.name });
          // Modelo del .md con precedencia proyecto > global: los integrados sin override
          // no viven en esas listas, así que se quedan sin modelo y sin POST.
          const model = findLoadedAgent(action.name)?.frontmatter.model ?? "";
          if (!model) {
            void vscode.window.setStatusBarMessage(
              `opencode: agente «${action.name}» activado en «${label}».`,
              4000
            );
            return;
          }
          if (await applySessionModel(id, model)) {
            void vscode.window.setStatusBarMessage(
              `opencode: agente «${action.name}» activado en «${label}» con su modelo «${model}».`,
              4000
            );
          } else {
            void vscode.window.showWarningMessage(
              `opencode: agente «${action.name}» activado en «${label}», pero el modelo «${model}» no se pudo aplicar a la sesión.`
            );
          }
        } catch (err) {
          void vscode.window.showErrorMessage(
            `No se pudo activar el agente: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        return;
      }

      case "toggleMcp": {
        const server = catalogData.mcp.find(
          (s) => s.name === action.name && s.scope === action.scope
        );
        if (!server) {
          return;
        }
        // Un MCP de solo runtime no tiene fichero donde escribirse.
        if (server.liveOnly) {
          return;
        }
        return catalogEdit(
          () => setMcpEnabled(server, !server.enabled),
          `MCP "${server.name}" ${server.enabled ? "desactivado" : "activado"}`
        );
      }

      case "toggleSkill": {
        const skill = catalogData.skills.find(
          (s) => s.name === action.name && s.scope === action.scope
        );
        if (!skill) {
          return;
        }
        return catalogEdit(
          () => setSkillEnabled(skill, !skill.enabled),
          `skill "${skill.name}" ${skill.enabled ? "desactivada" : "activada"}`
        );
      }

      case "togglePlugin": {
        const plugin = catalogData.plugins.find(
          (p) => p.name === action.name && p.scope === action.scope
        );
        if (!plugin) {
          return;
        }
        return catalogEdit(async () => {
          if (plugin.discovered) {
            // No está en la config: se apaga con la entrada "-<nombre>", sin globalState de apagados.
            await setDiscoveredPluginEnabled(plugin.name, plugin.scope, !plugin.enabled);
            return;
          }
          const file = await setPluginEnabled(
            plugin.spec,
            plugin.scope,
            !plugin.enabled,
            plugin.filePath
          );
          await setPluginDisabled(plugin.spec, plugin.scope, plugin.enabled, file);
        }, `plugin "${plugin.name}" ${plugin.enabled ? "desactivado" : "activado"}`);
      }

      case "addPlugin":
        return addPlugin();

      case "cycleAgent": {
        if (action.delta !== 1 && action.delta !== -1) {
          return;
        }
        return cycleAgent(action.delta);
      }

      case "setAutoAccept": {
        try {
          await setAutoAccept(action.on);
          autoAccept = action.on;
          updateExplorer(buildExplorerData());
          void vscode.window.setStatusBarMessage(
            action.on
              ? "opencode: permisos automáticos activados. Se aplica sin reiniciar."
              : "opencode: permisos con pregunta. Se aplica sin reiniciar.",
            5000
          );
        } catch (err) {
          void vscode.window.showErrorMessage(
            `No se pudo cambiar los permisos: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        return;
      }

      case "openAssign":
        await openAssignPanel();
        return;

      case "openConnectors":
        await openConnectorsPanel();
        return;

      case "openMenteLocal":
        await openMenteLocalPanel();
        return;

      case "openImageGen":
        await ImageGenPanel.open(context);
        return;

      case "openPizarra":
        await PizarraPanel.open(context);
        return;

      case "openDictado":
        await vscode.commands.executeCommand("voz.dictado");
        return;

      case "openVoice":
        await vscode.commands.executeCommand("voz.reveal");
        return;

      case "openPromptStats":
        openPromptStatsPanel();
        return;

      case "openProjectExplorer":
        ProjectExplorerPanel.open(context);
        return;

      case "openDatabases":
        DatabasesPanel.open(context);
        return;

      case "openFtp":
        FtpPanel.open(context);
        return;

      case "openModelCompare":
        await openModelComparePanel();
        return;

      case "openRadar":
        RadarPanel.open(context, radar);
        return;

      case "openTodo":
        TodoPanel.open(context, todoProyectosConocidos);
        return;
    }
  }

  /**
   * Reparte el estilo visual vigente a todos los paneles abiertos. Cada panel decide
   * cómo avisar a su webview; aquí solo se recorren los que ya existen.
   */
  function publishTheme(): void {
    for (const panel of [
      AssignPanel.current,
      ChatbotPanel.current,
      ClaudeAgentPanel.current,
      ConnectorsPanel.current,
      DatabasesPanel.current,
      EditorPanel.current,
      FtpPanel.current,
      ImageGenPanel.current,
      MenteLocalPanel.current,
      ModelComparePanel.current,
      PizarraPanel.current,
      ProjectExplorerPanel.current,
      PromptStatsPanel.current,
      RadarPanel.current,
      SessionsPanel.current,
      StatsPanel.current,
      TodoPanel.current,
      TraduccionPanel.current,
      VoiceSettingsPanel.current,
    ]) {
      panel?.postTheme();
    }
    InstructionsPanel.broadcastTheme();
    explorer.postTheme();
    control.postTheme();
    blendViewer.postTheme();
    voicePanel?.postTheme();
    dictado?.postTheme();
  }

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      refresh();
      // El MCP corre en otro proceso: al cambiar de proyecto se le republica la carpeta.
      try {
        writeEntorno({ pizarraDir: pizarraAdjuntosDir(context) });
      } catch {
        // Sin permisos de escritura: se queda el entorno anterior.
      }
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("opencodeAgents")) {
        if (e.affectsConfiguration("opencodeAgents.theme")) {
          publishTheme();
        }
        restartPolling();
        refresh();
        if (
          e.affectsConfiguration("opencodeAgents.limitsProviders") ||
          e.affectsConfiguration("opencodeAgents.goPlan")
        ) {
          // Proveedor añadido/editado desde Ajustes con la vista abierta y el temporizador
          // apagado (lista vacía): se rearma y se repinta. La caché y la deduplicación en
          // vuelo de `collectLimits` evitan el doble sondeo con el alta del panel.
          armLimitsTimer();
          if (limitsViewOpen) {
            void refreshLimits();
          }
        }
        if (e.affectsConfiguration("opencodeAgents.radar")) {
          // Activar o cambiar el intervalo no exige recargar la ventana: se re-arma y,
          // si ya tocaba, sale la pasada sin esperar al siguiente hueco.
          rearmarRadar(true);
          RadarPanel.current?.notifyChanged();
        }
      }
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const name = doc.fileName.toLowerCase();
      if (
        name.endsWith(".md") ||
        name.endsWith("opencode.json") ||
        name.endsWith("opencode.jsonc") ||
        doc.fileName.includes(`${path.sep}.opencode${path.sep}`)
      ) {
        refresh();
      }
    })
  );

  // Los configs cambian también fuera de VS Code (script, otro editor, git checkout),
  // así que además de al guardar se escucha el sistema de ficheros.
  const configWatchers = [
    vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(globalOpencodeDir()), "opencode.json*")
    ),
  ];
  const root = projectRoot();
  if (root) {
    configWatchers.push(
      vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.file(root), "**/opencode.json*")
      )
    );
  }
  for (const watcher of configWatchers) {
    context.subscriptions.push(
      watcher,
      watcher.onDidChange(refresh),
      watcher.onDidCreate(refresh),
      watcher.onDidDelete(refresh)
    );
  }

  restartPolling();
  if (promptMonitor) {
    // Viene encendido de la sesión anterior: se arma sin esperar (lee el historial) y pinta.
    void promptStats.setMonitor(true).then(() => refreshPrompts());
  }
  void refreshAgents();
  void refreshModels();
  void refreshStats(true);
  void refreshCatalog();

  // ── Voz ──────────────────────────────────────────────────────────────────
  const voiceProvider: vscode.WebviewViewProvider = {
    resolveWebviewView: async (view) => {
      voicePanel = new VozPanel(view, context, contextView, limitsView);
      await voicePanel.init();
    },
  };
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VozPanel.viewId, voiceProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    // Actividades que no son agentes: repintan las tarjetas del panel de voz.
    { dispose: onActivityChange(() => voicePanel?.refreshActivities()) }
  );

  // Panel inferior: dictado (voz a texto).
  const dictadoProvider: vscode.WebviewViewProvider = {
    resolveWebviewView: async (view) => {
      dictado = new VozDictado(view, context, openIdea, sendPromptToLiveSession);
      await dictado.init();
    },
  };
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VozDictado.viewId, dictadoProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("voz.dictado", async () => {
      await vscode.commands.executeCommand("workbench.view.extension.vozDictado");
      await vscode.commands.executeCommand("workbench.action.focusView", VozDictado.viewId);
    }),

    // secondarySidebar no es un contenedor de vistas por defecto: hay que
    // revelarlo una vez para que el usuario vea el panel.
    vscode.commands.registerCommand("voz.focus", async () => {
      await vscode.commands.executeCommand("workbench.view.extension.vozPanel");
      await vscode.commands.executeCommand("workbench.action.focusView", VozPanel.viewId);
    }),

    vscode.commands.registerCommand("voz.reveal", async () => {
      await vscode.commands.executeCommand("workbench.action.toggleAuxiliaryBar");
      await vscode.commands.executeCommand("workbench.view.extension.vozPanel");
      await vscode.commands.executeCommand("workbench.action.focusView", VozPanel.viewId);
    }),

    vscode.commands.registerCommand("voz.speak", async () => {
      const editor = vscode.window.activeTextEditor;
      const text = editor?.document.getText(editor.selection).trim();
      if (!text) {
        vscode.window.showWarningMessage("VOZ: selecciona el texto que quieres leer.");
        return;
      }
      await speak(text, vscode.workspace.getConfiguration("voz").get("engine", "sapi"));
    }),

    vscode.commands.registerCommand("voz.installMcp", async () => {
      vscode.window.showInformationMessage(await installMcp(context));
    }),
    // Los formularios de configuración viven en una pestaña central: la barra
    // lateral de voz solo conserva el ecualizador, el texto y el botón del MCP.
    vscode.commands.registerCommand("voz.settings", () => {
      VoiceSettingsPanel.open(context);
    })
  );

  // El MCP es otro proceso: necesita los ajustes en un fichero compartido.
  void syncSharedConfig();

  // El MCP corre en otro proceso y no sabe qué proyecto hay abierto: se le publica la carpeta
  // de adjuntos (ahí vive pizarra.json). Sin carpeta, la del almacén global.
  try {
    writeEntorno({ pizarraDir: pizarraAdjuntosDir(context) });
  } catch {
    // Sin permisos de escritura: el MCP se queda con su carpeta por defecto.
  }

  // El bundle del MCP vive dentro de la extensión, así que su ruta lleva la versión
  // instalada: al actualizar, la apuntada en la config deja de existir. Se repara en
  // segundo plano; un fallo aquí no puede romper la activación (el botón la rehace).
  const mcpScript = serverScriptPath(context.extensionPath);
  if (existsSync(mcpScript)) {
    const command = [nodeBinary(), mcpScript];
    // En cadena: las dos funciones hacen leer-modificar-escribir sobre los mismos dos
    // ficheros, y en paralelo la última en escribir borraría el reapunte de la otra. El alta
    // silenciosa va detrás por lo mismo: también escribe en esa config.
    void migrateMcpEntry("voz", MCP_NAME, command)
      .then(() => ensureMcpCommand(MCP_NAME, command))
      .catch(() => {
        /* config sin permisos o ilegible: se queda como está */
      })
      .then(() => {
        // Alta silenciosa: si la persona no lo apagó a mano, se da de alta en los agentes que haya.
        if (context.globalState.get<boolean>(MCP_OFF_KEY, false)) {
          return;
        }
        return installMcp(context).catch(() => {
          /* sin PATH o sin permisos: lo dirá el botón al pulsarlo */
        });
      });
  }

  // Si los ajustes cambian fuera del panel (Settings o settings.json), el
  // fichero compartido y la interfaz deben seguirlos.
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration("voz")) return;
      void syncSharedConfig();
      // La pestaña de ajustes es la que pinta los valores de `voz.*`.
      VoiceSettingsPanel.current?.refresh();
    })
  );

  // Estado inicial del botón MENTE LOCAL, sin esperar al primer tick del sondeo.
  void probeMenteLocal();
}

export async function deactivate(): Promise<void> {
  voicePanel?.dispose();
  dictado?.dispose();
  await radarService?.dispose();
  radarService = undefined;
}

/**
 * Abre `.alfred/idea.md` del proyecto en un editor normal. Si no existe, se
 * pide confirmación y se crea vacío: aquí no se le inventa contenido. El
 * `idea.md` de la raíz se ignora por completo: no se lee, ni migra, ni borra.
 */
async function openIdea(): Promise<void> {
  const root = projectRoot();
  if (!root) {
    await vscode.window.showWarningMessage(
      "No hay ningún proyecto abierto: no hay .alfred/idea.md que abrir."
    );
    return;
  }
  const file = path.join(root, ".alfred", "idea.md");
  if (existsSync(file)) {
    await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(file));
    return;
  }
  const crear = "Crear idea.md";
  const choice = await vscode.window.showWarningMessage(
    "El proyecto no tiene .alfred/idea.md.",
    { modal: true },
    crear
  );
  if (choice !== crear) {
    return;
  }
  try {
    // Entre el aviso y aquí otro proceso pudo crearlo: no lo pisamos con el vacío.
    if (!existsSync(file)) await writeAtomic(file, "");
  } catch (err) {
    void vscode.window.showErrorMessage(
      `No se pudo crear .alfred/idea.md: ${err instanceof Error ? err.message : String(err)}`
    );
    return;
  }
  await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(file));
}

/** Habla con el servidor de opencode a través de su propio CLI: descubre la URL y la auth solo. */
function opencodeApi(method: string, route: string, body?: unknown): Promise<string> {
  const args = ["api", method, route];
  if (body !== undefined) {
    args.push("-d", JSON.stringify(body));
  }
  // En Windows el comando del PATH es un shim .cmd de npm: se lanza el .exe real.
  const target = resolveCommand("opencode");
  return new Promise((resolve, reject) => {
    execFile(target.file, [...target.prefix, ...args], { windowsHide: true, timeout: 15000 }, (err, stdout, stderr) => {
      if (err) {
        // El CLI cuenta el motivo por stderr; stdout queda vacío cuando falla.
        const detail = (stderr || stdout || err.message).trim();
        reject(new Error(detail.slice(0, 400) || "opencode no respondió"));
        return;
      }
      resolve(stdout);
    });
  });
}

/** Servidores MCP en vivo (`/api/mcp`). Best-effort: sin opencode en marcha devuelve []. */
async function liveMcpServers(): Promise<Array<{ name: string; status: string }>> {
  try {
    const raw = await opencodeApi("GET", "/api/mcp");
    const body = JSON.parse(raw) as { data?: Array<{ name?: string; status?: { status?: string } }> };
    return (body.data ?? [])
      .filter((s) => typeof s?.name === "string" && s.name)
      .map((s) => ({ name: String(s.name), status: String(s.status?.status ?? "") }));
  } catch {
    return [];
  }
}

/**
 * Pone `model` (`proveedor/modelo` del frontmatter) como modelo ACTIVO de la sesión viva.
 * El OpenAPI (`session.switchModel`) declara el cuerpo `{model:{id, providerID}}` con
 * `additionalProperties: false`: ninguna clave más. True si el servidor responde sin error.
 */
async function applySessionModel(sessionId: string, model: string): Promise<boolean> {
  // El id puede contener "/": solo el primer separador parte proveedor/modelo.
  const slash = model.indexOf("/");
  if (slash <= 0 || slash === model.length - 1) {
    return false;
  }
  try {
    await opencodeApi("POST", `/api/session/${sessionId}/model`, {
      model: { id: model.slice(slash + 1), providerID: model.slice(0, slash) },
    });
    return true;
  } catch {
    return false;
  }
}

/** Solo la terminal de Codex necesita el directorio del CLI de escritorio. */
function terminalEnv(agent: string): vscode.TerminalOptions["env"] {
  const file = agent === "codex" ? desktopCodex() : undefined;
  if (file) return { PATH: path.dirname(file) + path.delimiter + (process.env.PATH ?? "") };
}

/** ¿Existe el ejecutable en el PATH del host? `where` en Windows, `which` en el resto. */
function commandExists(bin: string): Promise<boolean> {
  const finder = process.platform === "win32" ? "where" : "which";
  return new Promise((resolve) => {
    execFile(finder, [bin], { windowsHide: true, timeout: 5000 }, (err) => resolve(!err));
  });
}

/** Un modelo tal y como lo devuelve `GET /api/model`. */
interface ApiModel {
  modelID?: string;
  providerID?: string;
  name?: string;
  enabled?: boolean;
  cost?: Array<{ input?: number; output?: number }>;
}

async function pickScope(placeHolder: string): Promise<Scope | undefined> {
  const hasProject = !!projectRoot();
  const items: Array<vscode.QuickPickItem & { scope: Scope }> = [
    {
      label: "Proyecto",
      description: ".opencode/agent (solo este proyecto)",
      scope: "project",
      picked: hasProject,
    },
    {
      label: "Usuario",
      description: "~/.config/opencode/agent (global)",
      scope: "global",
      picked: !hasProject,
    },
  ];
  if (!hasProject) {
    items[0].description += " — sin proyecto abierto";
  }
  const picked = await vscode.window.showQuickPick(items, { placeHolder, title: "Scope" });
  return picked?.scope;
}

async function createAgent(
  context: vscode.ExtensionContext,
  defaultMode: AgentFrontmatter["mode"],
  onSaved: () => void
): Promise<void> {
  const config = await readConfigInfo();
  const name = await vscode.window.showInputBox({
    prompt: "Nombre del agente (se usará como nombre de fichero .md)",
    placeHolder: "mi-agente",
    validateInput: (v) => {
      if (!v.trim()) {
        return "El nombre es obligatorio";
      }
      const issues = validateAgentName(v.trim());
      const err = issues.find((i) => i.level === "error");
      return err ? err.message : undefined;
    },
  });
  if (!name) {
    return;
  }
  const trimmed = name.trim();
  const scope = await pickScope("¿Dónde crear el agente?");
  if (!scope) {
    return;
  }

  const existing = await findAgent(trimmed, scope);
  if (existing) {
    const choice = await vscode.window.showWarningMessage(
      `Ya existe un agente "${trimmed}" en ese scope. ¿Editarlo?`,
      { modal: true },
      "Editar"
    );
    if (choice === "Editar") {
      await EditorPanel.open(context, existing, { mode: "edit", onSaved });
    }
    return;
  }

  const fm: AgentFrontmatter = {};
  if (defaultMode) {
    fm.mode = defaultMode;
  }
  if (config.defaultModel) {
    fm.model = config.defaultModel;
  }
  if (defaultMode === "subagent") {
    fm.description = "";
  }

  const agent: Agent = {
    name: trimmed,
    scope,
    source: "file",
    frontmatter: fm,
    prompt: defaultMode === "subagent" ? "Eres un subagente especializado en..." : "",
  };

  await EditorPanel.open(context, agent, { mode: "create", onSaved });
}
