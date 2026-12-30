import * as vscode from "vscode";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BenchlmScores } from "../benchlm/scores";
import { currentTheme, themeLinks, themeScript } from "./theme";

/** Modelo del catálogo vivo, en la forma que espera el tablero de asignación. */
export interface ModelEntry {
  /** proveedor/modelo: la misma forma que usa `session_v2.model`. */
  id: string;
  provider: string;
  /** Id del modelo dentro del conector, sin el prefijo. */
  model: string;
  name: string;
  /** Todas las tarifas a cero: el modelo no cuesta nada. */
  free: boolean;
  /** Primer tramo de tarifa en USD por millón de tokens; ausente si opencode no publica datos. */
  cost?: { input: number; output: number };
  /** Texto corto a la derecha de la fila (mapeo de un alias, «visto»…). */
  hint?: string;
  /** Las cuatro notas de BenchLM ya consultadas (caché del comparador); ausente si no hay. */
  benchlm?: BenchlmScores;
}

export interface AssignAgent {
  name: string;
  scope: "project" | "global" | "builtin";
  /** Id `proveedor/modelo` del frontmatter, o "" si no tiene. */
  model: string;
  /** Modo real del agente: los subagentes van después en la lista. */
  mode: "primary" | "subagent";
  /** Bloque del Explorador al que pertenece la fila: proyecto o global. */
  group: "project" | "global";
  /** Color del frontmatter resuelto a hex `#rrggbb`; ausente si no hay. */
  color?: string;
  /** Texto corto ya formateado: descripción, «integrado», «sobrescrito por proyecto»… */
  detail?: string;
}

export interface FavoriteGroup {
  name: string;
  ids: string[];
}

/** Configuración (perfil) de asignaciones: mapa completo agente → modelo, guardada junto al resto. */
export interface AssignProfile {
  name: string;
  /** Clave `${scope}:${name}` del agente (scope: "project" | "global" | "builtin") → id `proveedor/modelo`. */
  assignments: Record<string, string>;
}

export interface AssignData {
  /** Agente de sesión del tablero: con "claude", "codex" o "agy" no hay favoritos, configuraciones ni vista guardada. */
  kind: "opencode" | "claude" | "codex" | "agy";
  agents: AssignAgent[];
  /** Catálogo vivo de opencode; con Claude, alias, catálogo de Anthropic y modelos en uso; con Codex, los suyos; con Gemini (agy), los de Google y los niveles de subagente. */
  models: ModelEntry[];
  /** Grupos de favoritos (pestañas): siempre queda al menos uno. */
  favoriteGroups: FavoriteGroup[];
  /** Índice del grupo activo, resuelto desde el nombre persistido; 0 si no casa. */
  activeGroup: number;
  /** Configuraciones de asignación (pestañas): siempre queda al menos una. */
  profiles: AssignProfile[];
  /** Índice del perfil activo, resuelto desde el nombre persistido; 0 si no casa. */
  activeProfile: number;
  /** Texto del buscador, recordado entre aperturas. */
  search: string;
  /** Ids de conector que el usuario apagó, recordados entre aperturas. */
  disabledProviders: string[];
}

export type AssignAction =
  | { type: "toggleFavorite"; id: string; on: boolean; group: number }
  | { type: "createGroup"; name?: string }
  | { type: "deleteGroup"; group: number }
  | { type: "renameGroup"; group: number; name: string }
  | { type: "selectGroup"; group: number }
  | { type: "createProfile"; name?: string }
  | { type: "deleteProfile"; profile: number }
  | { type: "renameProfile"; profile: number; name: string }
  | { type: "selectProfile"; profile: number }
  | { type: "assign"; agent: string; scope: AssignAgent["scope"]; model: string }
  | { type: "clear"; agent: string; scope: AssignAgent["scope"] }
  | { type: "persistView"; search: string; disabledProviders: string[] }
  | { type: "close" };

/** Acciones que el webview tiene permitido pedir. */
const ACTION_TYPES = new Set<string>([
  "toggleFavorite",
  "createGroup",
  "deleteGroup",
  "renameGroup",
  "selectGroup",
  "createProfile",
  "deleteProfile",
  "renameProfile",
  "selectProfile",
  "assign",
  "clear",
  "persistView",
  "close",
]);

/** Nombre de grupo o de configuración admisible: como mucho 60 caracteres y sin controles (el `maxLength` del
 * webview no basta: el mensaje puede venir de otro lado). */
function isGroupName(name: string): boolean {
  return name.length <= 60 && !/[\u0000-\u001f]/.test(name);
}

export interface AssignPanelHandlers {
  onAction(action: AssignAction): void | Promise<void>;
  onReady(): void;
}

export class AssignPanel {
  public static current: AssignPanel | undefined;
  private static readonly viewType = "opencodeAgents.assign";

  private readonly panel: vscode.WebviewPanel;
  private readonly extensionUri: vscode.Uri;
  private readonly disposables: vscode.Disposable[] = [];
  private handlers: AssignPanelHandlers;
  private last?: AssignData;

  static open(
    context: vscode.ExtensionContext,
    data: AssignData,
    handlers: AssignPanelHandlers
  ): AssignPanel {
    if (AssignPanel.current) {
      AssignPanel.current.handlers = handlers;
      AssignPanel.current.panel.reveal(vscode.ViewColumn.Active);
      AssignPanel.current.update(data);
      return AssignPanel.current;
    }
    const panel = vscode.window.createWebviewPanel(
      AssignPanel.viewType,
      "Asignar agentes a modelos",
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "media")],
      }
    );
    AssignPanel.current = new AssignPanel(panel, context.extensionUri, handlers);
    AssignPanel.current.update(data);
    return AssignPanel.current;
  }

  /** Cierra el tablero si está abierto (al cambiar a un proveedor que no lo admite). */
  static close(): void {
    AssignPanel.current?.dispose();
  }

  private constructor(
    panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    handlers: AssignPanelHandlers
  ) {
    this.panel = panel;
    this.extensionUri = extensionUri;
    this.handlers = handlers;

    this.panel.webview.html = this.getHtml(this.panel.webview);

    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
    this.panel.webview.onDidReceiveMessage(
      (message: { type?: string; action?: AssignAction }) => {
        if (message?.type === "ready") {
          this.postTheme();
          if (this.last) {
            this.post({ type: "assign", payload: this.last });
          }
          this.handlers.onReady();
          return;
        }
        if (message?.type !== "action") {
          return;
        }
        const action = message.action;
        if (!action || typeof action.type !== "string" || !ACTION_TYPES.has(action.type)) {
          return;
        }
        // Cerrar no llega al handler: es cosa del panel.
        if (action.type === "close") {
          this.panel.dispose();
          return;
        }
        // El webview no es de fiar: se comprueba la forma antes de tocar ficheros.
        if (action.type === "persistView") {
          if (
            typeof action.search !== "string" ||
            !Array.isArray(action.disabledProviders) ||
            action.disabledProviders.some((p) => typeof p !== "string")
          ) {
            return;
          }
        } else if (action.type === "toggleFavorite") {
          if (
            typeof action.id !== "string" ||
            !action.id ||
            typeof action.on !== "boolean" ||
            this.groupAt(action.group) < 0
          ) {
            return;
          }
        } else if (action.type === "createGroup") {
          if (
            action.name !== undefined &&
            (typeof action.name !== "string" || !isGroupName(action.name))
          ) {
            return;
          }
        } else if (action.type === "deleteGroup" || action.type === "selectGroup") {
          if (this.groupAt(action.group) < 0) {
            return;
          }
        } else if (action.type === "renameGroup") {
          if (
            typeof action.name !== "string" ||
            !isGroupName(action.name) ||
            this.groupAt(action.group) < 0
          ) {
            return;
          }
        } else if (action.type === "createProfile") {
          if (
            action.name !== undefined &&
            (typeof action.name !== "string" || !isGroupName(action.name))
          ) {
            return;
          }
        } else if (action.type === "deleteProfile" || action.type === "selectProfile") {
          if (this.profileAt(action.profile) < 0) {
            return;
          }
        } else if (action.type === "renameProfile") {
          if (
            typeof action.name !== "string" ||
            !isGroupName(action.name) ||
            this.profileAt(action.profile) < 0
          ) {
            return;
          }
        } else if (
          typeof action.agent !== "string" ||
          !action.agent ||
          !["project", "global", "builtin"].includes(action.scope) ||
          (action.type === "assign" && (typeof action.model !== "string" || !action.model))
        ) {
          return;
        }
        void this.handlers.onAction(action);
      },
      null,
      this.disposables
    );
  }

  update(data: AssignData): void {
    this.last = data;
    this.post({ type: "assign", payload: data });
  }

  /** Como `update`, pero sin repintar si nada cambió: el sondeo no debe cortar un arrastre. */
  updateIfChanged(data: AssignData): void {
    if (JSON.stringify(data) !== JSON.stringify(this.last)) {
      this.update(data);
    }
  }

  /** Índice de grupo válido según los datos ya enviados; -1 si no casa. */
  private groupAt(group: unknown): number {
    const n = this.last?.favoriteGroups.length ?? 0;
    return typeof group === "number" && Number.isInteger(group) && group >= 0 && group < n
      ? group
      : -1;
  }

  /** Índice de perfil válido según los datos ya enviados; -1 si no casa. */
  private profileAt(profile: unknown): number {
    const n = this.last?.profiles.length ?? 0;
    return typeof profile === "number" && Number.isInteger(profile) && profile >= 0 && profile < n
      ? profile
      : -1;
  }

  private post(message: unknown): void {
    void this.panel.webview.postMessage(message);
  }

  /** Avisa al webview del estilo visual vigente. */
  postTheme(): void {
    this.post({ type: "theme", theme: currentTheme() });
  }

  private getHtml(webview: vscode.Webview): string {
    const nonce = getNonce();
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "media", "assign.css")
    );
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "media", "assign.js")
    );

    // El marcado vive en media/assign.html: la extensión solo rellena los huecos.
    const template = readFileSync(
      join(this.extensionUri.fsPath, "media", "assign.html"),
      "utf8"
    );
    return template
      .replaceAll("%%CSP%%", webview.cspSource)
      .replaceAll("%%NONCE%%", nonce)
      .replaceAll("%%THEME_LINKS%%", themeLinks(this.extensionUri, webview, []))
      .replaceAll("%%THEME_SCRIPT%%", themeScript(this.extensionUri, webview, nonce))
      .replaceAll("%%STYLE%%", styleUri.toString())
      .replaceAll("%%SCRIPT%%", scriptUri.toString());
  }

  private dispose(): void {
    AssignPanel.current = undefined;
    this.panel.dispose();
    while (this.disposables.length) {
      const d = this.disposables.pop();
      d?.dispose();
    }
  }
}

function getNonce(): string {
  let text = "";
  const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
