import * as vscode from "vscode";
import type { ExplorerAction } from "./explorerPanel";
import { currentTheme, themeLinks, themeScript } from "./theme";

export interface ControlData {
  sessionAgent: string;
  sessionAgents: string[];
  menteLocal: boolean;
  /** El generador de imágenes está compartido con los agentes. */
  imageShare: boolean;
}

/** Acciones que el webview tiene permitido pedir: el mando de Control y nada más. */
const ACTION_TYPES = new Set<string>([
  "cycleAgent",
  "openLastSession",
  "openConnectors",
  "openMenteLocal",
  "openImageGen",
  "openAssign",
  "openPizarra",
  "openDictado",
  "openVoice",
  "openPromptStats",
  "openProjectExplorer",
  "openDatabases",
  "openFtp",
  "openModelCompare",
  "openRadar",
  "openTodo",
]);

/** El webview no es de fiar: solo pasan las acciones del mando, con su forma exacta. */
function parseAction(raw: unknown): ExplorerAction | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const action = raw as Record<string, unknown>;
  if (typeof action.type !== "string" || !ACTION_TYPES.has(action.type)) {
    return undefined;
  }
  switch (action.type) {
    case "cycleAgent":
      return action.delta === 1 || action.delta === -1
        ? { type: "cycleAgent", delta: action.delta }
        : undefined;
    case "openLastSession":
      return action.external === true
        ? { type: "openLastSession", external: true }
        : { type: "openLastSession" };
    case "openConnectors":
      return { type: "openConnectors" };
    case "openMenteLocal":
      return { type: "openMenteLocal" };
    case "openImageGen":
      return { type: "openImageGen" };
    case "openAssign":
      return { type: "openAssign" };
    case "openPizarra":
      return { type: "openPizarra" };
    case "openDictado":
      return { type: "openDictado" };
    case "openVoice":
      return { type: "openVoice" };
    case "openPromptStats":
      return { type: "openPromptStats" };
    case "openProjectExplorer":
      return { type: "openProjectExplorer" };
    case "openDatabases":
      return { type: "openDatabases" };
    case "openFtp":
      return { type: "openFtp" };
    case "openModelCompare":
      return { type: "openModelCompare" };
    case "openRadar":
      return { type: "openRadar" };
    case "openTodo":
      return { type: "openTodo" };
  }
  return undefined;
}

export class ControlPanel implements vscode.WebviewViewProvider {
  public static readonly viewType = "opencodeAgents.control";

  private view?: vscode.WebviewView;
  private last?: ControlData;
  private ready = false;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly handlers: {
      onAction(action: ExplorerAction): void | Promise<void>;
      onReady(): void;
    }
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.ready = false;
    // Carpeta de trabajo junto al título de la sección.
    view.description = vscode.workspace.workspaceFolders?.[0]?.name;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "media")],
    };
    view.webview.html = this.getHtml(view.webview);

    view.webview.onDidReceiveMessage((message: { type?: string; action?: unknown }) => {
      if (message?.type === "ready") {
        this.ready = true;
        this.postTheme();
        if (this.last) {
          this.post(this.last);
        }
        this.handlers.onReady();
        return;
      }
      if (message?.type !== "action") {
        return;
      }
      const action = parseAction(message.action);
      if (!action) {
        return;
      }
      void this.handlers.onAction(action);
    });

    view.onDidDispose(() => {
      if (this.view === view) {
        this.view = undefined;
        this.ready = false;
      }
    });
  }

  update(data: ControlData): void {
    this.last = data;
    if (this.view && this.ready) {
      this.post(data);
    }
  }

  private post(data: ControlData): void {
    void this.view?.webview.postMessage({ type: "data", payload: data });
  }

  /** Avisa al webview del estilo visual vigente. */
  postTheme(): void {
    void this.view?.webview.postMessage({ type: "theme", theme: currentTheme() });
  }

  private getHtml(webview: vscode.Webview): string {
    const nonce = getNonce();
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "media", "control.js")
    );
    const csp = [
      `default-src 'none'`,
      `img-src ${webview.cspSource} data:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `font-src ${webview.cspSource}`,
    ].join("; ");

    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
${themeLinks(this.extensionUri, webview, ["explorer.css", "control.css"])}
<title>ALFRED // CONTROL</title>
</head>
<body>
<div class="hud">
  <div class="mando">
    <div class="mando-row">
      <div class="session-group">
        <button id="agent-prev" class="agent-arrow" type="button" title="Agente anterior" aria-label="Agente anterior" disabled>‹</button>
        <button id="btn-session" class="ghost-btn session-btn" type="button" title="Abrir o enfocar la terminal del agente · Mayús+clic: en una terminal externa"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 24H2V0h20zM17 4.8H7v14.4h10z" fill-rule="evenodd" clip-rule="evenodd"></path></svg><span id="agent-label" hidden>OPEN</span></button>
        <button id="agent-next" class="agent-arrow" type="button" title="Agente siguiente" aria-label="Agente siguiente" disabled>›</button>
      </div>
      <button id="btn-connectors" class="icon-btn" type="button" title="Conectores de opencode" aria-label="Conectores de opencode" disabled><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/></svg></button>
      <button id="btn-assign" class="icon-btn" type="button" title="Asignar agentes a modelos" aria-label="Asignar agentes a modelos" disabled><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="6" r="2"/><circle cx="5" cy="18" r="2"/><rect x="14" y="7" width="7" height="10" rx="2"/><path d="M7 6h4a3 3 0 0 1 3 3M7 18h4a3 3 0 0 0 3-3"/></svg></button>
      <button id="btn-mente" class="icon-btn" type="button" title="Ollama (mente local)" aria-label="Ollama (mente local)" aria-pressed="false"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.3 2.3a2 2 0 0 0-2 1.9 2 2 0 0 0-1.1 3.6 2 2 0 0 0 1.4 3.4 2 2 0 0 0 3.3 1.4V3.2a1.7 1.7 0 0 0-1.6-.9Z"/><path d="M9.7 2.3a2 2 0 0 1 2 1.9 2 2 0 0 1 1.1 3.6 2 2 0 0 1-1.4 3.4 2 2 0 0 1-3.3 1.4V3.2a1.7 1.7 0 0 1 1.6-.9Z"/><path d="M4.7 5.4h1.5M4.3 9.1h1.7M11.3 5.4H9.8M11.7 9.1H10"/></svg></button>
      <button id="btn-image" class="icon-btn" type="button" title="Generador de imágenes" aria-label="Generador de imágenes"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M8.5 9.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2z"/></svg></button>
    </div>
    <div class="mando-row mando-row-2">
      <button id="btn-pizarra" class="icon-btn" type="button" title="Pizarra" aria-label="Pizarra"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="1"/><path d="M12 17v4M8 21h8"/><path d="M7 13l4-4 3 3 3-4"/></svg></button>
      <button id="btn-dictado" class="icon-btn" type="button" title="Dictado (bloc de notas)" aria-label="Dictado (bloc de notas)"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/></svg></button>
      <button id="btn-todo" class="icon-btn" type="button" title="TO_DO" aria-label="TO_DO"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 6.5l1.8 1.8 3-3.3M3.5 15.5l1.8 1.8 3-3.3M12 7h9M12 16h9"/></svg></button>
      <button id="btn-voz" class="icon-btn" type="button" title="Voz (ecualizador y voces)" aria-label="Voz (ecualizador y voces)"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/></svg></button>
      <button id="btn-prompt-stats" class="icon-btn" type="button" title="Estadísticas de prompt" aria-label="Estadísticas de prompt"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 4-6"/></svg></button>
      <button id="btn-project" class="icon-btn" type="button" title="Explorador del proyecto" aria-label="Explorador del proyecto"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5.5A1.5 1.5 0 0 1 4.5 4h4l2 2h8A1.5 1.5 0 0 1 20 7.5v11a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 3 18.5z"/><path d="M6.5 10.5h3.5M6.5 13.5h5.5M6.5 16.5h8"/></svg></button>
      <button id="btn-db" class="icon-btn" type="button" title="Bases de datos (MariaDB)" aria-label="Bases de datos (MariaDB)"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5.5" rx="7.5" ry="3"/><path d="M4.5 5.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6M4.5 11.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/></svg></button>
      <button id="btn-ftp" class="icon-btn" type="button" title="Explorador FTP" aria-label="Explorador FTP"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="6" rx="1.5"/><path d="M6.5 6.5h.01M8 21v-7.5M5.5 16 8 13.5l2.5 2.5M16 13.5V21M13.5 18.5 16 21l2.5-2.5"/></svg></button>
      <button id="btn-radar" class="icon-btn" type="button" title="Radar de noticias" aria-label="Radar de noticias"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/><path d="M12 12l6-6"/></svg></button>
      <button id="btn-compare" class="icon-btn" type="button" title="Comparar modelos" aria-label="Comparar modelos" disabled><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="7" width="6" height="10" rx="1"/><rect x="15.5" y="7" width="6" height="10" rx="1"/><path d="M10.2 12h3.6M11.4 10.3 9.7 12l1.7 1.7M12.6 10.3l1.7 1.7-1.7 1.7"/></svg></button>
    </div>
  </div>
</div>
${themeScript(this.extensionUri, webview, nonce)}
<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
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
