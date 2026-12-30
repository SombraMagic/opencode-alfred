/**
 * Panel de dictado (zona inferior de VS Code): voz a texto.
 *
 * Dos columnas: bloc de notas y controles. Los ajustes del dictado
 * (motor, idioma, micrófono, Whisper y nube) viven en el panel derecho de
 * VOZ. El botón del micrófono se mantiene pulsado para hablar; al soltarlo,
 * SAPI ya tiene texto y Whisper o la nube transcriben lo grabado.
 *
 * MANOS LIBRES: un clic escucha sin soltar nada. Whisper y la nube graban por
 * turnos: al detectar una pausa larga se corta el fragmento, se transcribe y
 * se sigue grabando; el texto entra en el bloc sin esperar al final.
 */
import * as vscode from "vscode";
import { readFileSync, unwatchFile, watchFile } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { setActivity } from "./activity";
import { projectRoot } from "../agents/paths";
import { crearTarea, todoFile } from "../todo/store";
import {
  SapiDictado,
  WHISPER_MODELS,
  CLOUD_URL_DEFAULT,
  KEY_SECRET,
  cloudText,
  whisperText,
  parakeetText,
  type SttEngine,
} from "../voice/stt.js";
import {
  denoiseWav,
  noiseFloorDb,
  startRecording,
  voiceMs,
  type Recorder,
} from "../voice/core/index.js";
import {
  comandosFile,
  escribirComandos,
  leerComandos,
  limpiarComando,
  MAX_BOTONES,
  MAX_COMANDO,
} from "../dictado/comandos";
import { PauseDetector } from "../voice/pause.js";
import { setMeasuredFloor } from "../voice/service.js";
import { PizarraPanel } from "./pizarraPanel.js";
import { currentTheme, themeLinks, themeScript } from "./theme";

/** El bloc de notas sobrevive al panel y a VS Code. */
const KEY_NOTE = "voz.dictado.note";
/** Tope por adjunto (imagen pegada o fichero soltado) en el bloc. */
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** Manos libres: esta pausa de silencio continuo cierra el fragmento. */
const PAUSE_MS = 1200;
/** Fragmentos más cortos que esto son ruido, no voz. */
const MIN_CHUNK_MS = 400;
/** Voz mínima (medida sobre el audio) para molestarse en transcribir. */
const MIN_VOICE_MS = 150;
/** Tope por fragmento: si hay ruido continuo nunca queda en bucle infinito. */
const MAX_CHUNK_MS = 12_000;

export class VozDictado {
  static readonly viewId = "voz.dictado";

  private readonly disposables: vscode.Disposable[] = [];
  private view?: vscode.WebviewView;
  private ready = false;
  private pending: unknown[] = [];
  private sapi?: SapiDictado;
  private recorder?: Recorder;
  private levelTimer?: ReturnType<typeof setInterval>;
  private busy = false;
  private handsFree = false;
  private ticking = false;
  private pauseDetector = new PauseDetector({ pauseMs: PAUSE_MS, maxChunkMs: MAX_CHUNK_MS });
  /** Transcribe los fragmentos de uno en uno, en orden. */
  private chain: Promise<void> = Promise.resolve();
  /** Guarda las imágenes pegadas en orden; el envío espera a que terminen. */
  private attachChain: Promise<void> = Promise.resolve();
  /** Serializa los cambios de la botonera de comandos. */
  private cmdChain: Promise<void> = Promise.resolve();

  constructor(
    view: vscode.WebviewView,
    private readonly context: vscode.ExtensionContext,
    private readonly onIdea: () => Promise<void>,
    private readonly sendToSession?: (text: string) => Promise<string | undefined>,
  ) {
    this.view = view;
  }

  async init() {
    const view = this.view!;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, "media")],
    };

    this.disposables.push(
      view.webview.onDidReceiveMessage((msg) =>
        this.onMessage(msg).catch((err) => this.state("error", err instanceof Error ? err.message : String(err))),
      ),
      view.onDidChangeVisibility(() => {
        if (view.visible) void this.pushInitial();
      }),
    );
    // El MCP también escribe la botonera: se vigila el fichero compartido.
    const file = comandosFile();
    const vigila = () => this.pushComandos();
    watchFile(file, { interval: 1000 }, vigila);
    this.disposables.push(new vscode.Disposable(() => unwatchFile(file, vigila)));
    this.context.subscriptions.push(...this.disposables);

    view.webview.html = this.html(view.webview);
    await this.pushInitial();
  }

  /** Ajustes del dictado. */
  private settings() {
    const cfg = vscode.workspace.getConfiguration("voz");
    return {
      engine: cfg.get<SttEngine>("dictado.engine", "sapi"),
      language: cfg.get("dictado.language", "es-ES"),
      whisperModel: cfg.get("dictado.whisperModel", WHISPER_MODELS[2].id),
      cloudModel: cfg.get("dictado.cloudModel", "whisper-1"),
      cloudUrl: cfg.get("dictado.cloudUrl", CLOUD_URL_DEFAULT),
      denoise: cfg.get<boolean>("dictado.denoise", true),
      tolerance: cfg.get<number>("dictado.noiseTolerance", 6),
      noiseFloor: cfg.get<number>("dictado.noiseFloor", 0),
      inputDevice: cfg.get<number>("dictado.inputDevice", -1),
      inputGain: cfg.get<number>("dictado.inputGain", 100),
    };
  }

  private async pushInitial() {
    this.post({
      type: "init",
      // El motor decide el texto de estado al pulsar el micrófono.
      engine: this.settings().engine,
      note: this.context.globalState.get<string>(KEY_NOTE, ""),
      attachmentsDir: this.attachmentsDir(),
      comandos: leerComandos(),
    });
  }

  private pushComandos() {
    this.post({ type: "comandos", ...leerComandos() });
  }

  /** Aplica un cambio a la botonera, lo guarda y repinta. */
  private async editarComandos(cambio: (c: { botones: string[]; activo: number | null }) => void) {
    // En cadena: leer-mutar-escribir en paralelo pierde cambios y pisa el tmp de writeAtomic.
    const work = async () => {
      const c = leerComandos();
      cambio(c);
      await escribirComandos(c);
      this.pushComandos();
    };
    this.cmdChain = this.cmdChain.then(work).catch((err) => this.fail(err));
    await this.cmdChain;
  }

  private async cmdAdd() {
    if (leerComandos().botones.length >= MAX_BOTONES) {
      this.state("error", `Máximo ${MAX_BOTONES} botones de comando.`);
      return;
    }
    const texto = await vscode.window.showInputBox({
      title: "Nuevo botón de comando",
      prompt: "Texto exacto del comando, tal como se escribe en el prompt (p. ej. /review).",
      validateInput: (v) => (limpiarComando(v) ? undefined : `Escribe un comando de una línea (máx. ${MAX_COMANDO} caracteres).`),
    });
    const nuevo = limpiarComando(texto);
    if (!nuevo) return;
    await this.editarComandos((c) => {
      if (c.botones.length < MAX_BOTONES) c.botones.push(nuevo);
    });
  }

  /** Quita el botón encendido; sin ninguno, el último. */
  private async cmdRemove() {
    await this.editarComandos((c) => {
      const i = c.activo ?? c.botones.length - 1;
      if (i >= 0) c.botones.splice(i, 1);
      c.activo = null;
    });
  }

  /** Edita el texto de un botón; vacío lo borra. */
  private async cmdEdit(index: number) {
    const actual = leerComandos().botones[index];
    if (actual === undefined) return;
    const texto = await vscode.window.showInputBox({
      title: "Editar botón de comando",
      prompt: "Vacío borra el botón.",
      value: actual,
      validateInput: (v) => (!v.trim() || limpiarComando(v) ? undefined : `Una línea, máx. ${MAX_COMANDO} caracteres.`),
    });
    if (texto === undefined) return;
    const nuevo = limpiarComando(texto);
    await this.editarComandos((c) => {
      if (c.botones[index] === undefined) return;
      if (nuevo) c.botones[index] = nuevo;
      else {
        c.botones.splice(index, 1);
        if (c.activo === index) c.activo = null;
        else if (c.activo !== null && c.activo > index) c.activo--;
      }
    });
  }

  /** Pide al agente que configure los botones con el MCP; sin anteponer comando ni tocar el bloc. */
  private async cmdIA() {
    await this.deliver(
      "Revisa las herramientas que tienes instaladas en este entorno (comandos slash, skills, MCP, CLIs). " +
        "Elige los 5 comandos más interesantes para el trabajo actual en este proyecto y configúralos como botones " +
        "del dictado con la herramienta `dictado_comandos_escribir` de mcp_alfred: cada botón es el texto exacto " +
        "del comando tal como se escribe en el prompt (p. ej. `/review`). Puedes ver los actuales con " +
        "`dictado_comandos_leer`. No hagas nada más.",
    );
  }

  /** Texto del bloc con el comando encendido delante, si lo hay. */
  private conComando(text: string) {
    const { botones, activo } = leerComandos();
    return activo === null ? text : `${botones[activo]} ${text}`;
  }

  private idx(v: unknown): number {
    return Number.isInteger(v) ? (v as number) : -1;
  }

  private parakeetDir() {
    return join(this.context.globalStorageUri.fsPath, "parakeet");
  }

  private whisperDir() {
    return join(this.context.globalStorageUri.fsPath, "whisper");
  }

  /** Las imágenes del bloc viven en el proyecto; sin proyecto, en el almacén global. */
  private attachmentsDir() {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return root ? join(root, ".alfred", "adjuntos") : join(this.context.globalStorageUri.fsPath, "adjuntos");
  }

  /** El global también vale: la nota pudo guardarse sin carpeta abierta. */
  private isAttachment(path: string) {
    if (!path) return false;
    const dirs = [this.attachmentsDir(), join(this.context.globalStorageUri.fsPath, "adjuntos")];
    return dirs.some((dir) => {
      const rel = relative(resolve(dir), resolve(path));
      return Boolean(rel) && !rel.startsWith("..") && !isAbsolute(rel);
    });
  }

  private post(msg: unknown) {
    if (this.ready) this.view?.webview.postMessage(msg);
    else this.pending.push(msg);
  }

  /** Avisa al webview del estilo visual vigente. */
  postTheme() {
    this.post({ type: "theme", theme: currentTheme() });
  }

  private flush() {
    this.ready = true;
    const queued = this.pending;
    this.pending = [];
    for (const msg of queued) this.view?.webview.postMessage(msg);
  }

  private state(state: "idle" | "listening" | "working" | "error", message = "") {
    this.post({ type: "state", state, message });
  }

  private async onMessage(msg: any) {
    switch (msg?.type) {
      case "ready":
        this.flush();
        this.postTheme();
        break;
      case "start":
        await this.startListening();
        break;
      case "stop":
        await this.stopListening();
        break;
      case "handsFree":
        await this.setHandsFree(Boolean(msg.on));
        break;
      case "saveNote":
        await this.context.globalState.update(KEY_NOTE, String(msg.text ?? ""));
        break;
      case "attach":
        this.queueAttachment(msg);
        break;
      case "loadImages":
        await this.sendImages(msg.paths);
        break;
      case "openAttachment":
        await this.openAttachment(String(msg.path ?? ""));
        break;
      case "pickFiles":
        await this.pickFiles();
        break;
      case "idea":
        await this.onIdea();
        break;
      case "pizarra":
        await vscode.commands.executeCommand("opencodeAgents.pizarra");
        break;
      case "todo":
        try {
          await vscode.commands.executeCommand("opencodeAgents.todo");
        } catch (err) {
          this.state("error", `No se pudo abrir el TO_DO: ${err instanceof Error ? err.message : String(err)}`);
        }
        break;
      case "subirPizarra": {
        // requestPng no lanza: null = pestaña cerrada sin copia de trabajo (pizarra vacía).
        const png = await PizarraPanel.requestPng(this.context);
        if (!png || !png.length) {
          this.state("error", "La pizarra está vacía: dibuja algo primero.");
          break;
        }
        const base64 = png.toString("base64");
        const name = `img-pizarra-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.png`;
        // Se reutiliza saveAttachment: valida nombre y tope de 20 MiB y avisa el fallo
        // por attachmentError. Ahora devuelve si escribió; sin éxito no se pinta el chip.
        if (!(await this.saveAttachment(name, base64))) break;
        this.post({
          type: "pizarraImage",
          path: join(this.attachmentsDir(), name),
          src: `data:image/png;base64,${base64}`,
        });
        this.state("idle", "Pizarra pegada en el bloc.");
        break;
      }
      case "sendPrompt":
        await this.sendPrompt(String(msg.text ?? ""));
        break;
      case "addTodo":
        await this.addTodo(typeof msg.text === "string" ? msg.text : "", typeof msg.via === "string" ? msg.via : "?");
        break;
      case "copyPrompt":
        await this.copyPrompt(String(msg.text ?? ""));
        break;
      case "cmdToggle": {
        const i = this.idx(msg.index);
        await this.editarComandos((c) => {
          if (i >= 0 && i < c.botones.length) c.activo = c.activo === i ? null : i;
        });
        break;
      }
      case "cmdAdd":
        await this.cmdAdd();
        break;
      case "cmdRemove":
        await this.cmdRemove();
        break;
      case "cmdEdit":
        await this.cmdEdit(this.idx(msg.index));
        break;
      case "cmdIA":
        await this.cmdIA();
        break;
    }
  }

  /** Manda la última medida para que el panel derecho pueda fijar el fondo. */
  private reportFloor(db: number | null) {
    if (db === null) return;
    setMeasuredFloor(db);
  }

  /** Micrófono de entrada y ganancia de los ajustes (la ganancia va en tanto por uno). */
  private recorderOptions() {
    const s = this.settings();
    return { device: s.inputDevice, gain: s.inputGain / 100 };
  }

  /** Crea el puente con SAPI la primera vez y lo pone a escuchar. */
  private startSapi() {
    const s = this.settings();
    if (!this.sapi) {
      this.sapi = new SapiDictado(join(this.context.extensionUri.fsPath, "resources", "stt-sapi.ps1"), s.language, {
        onText: (text) => this.post({ type: "text", text }),
        onLevel: (value) => this.post({ type: "level", value }),
        onWarn: (text) => this.state("listening", text),
        onState: (st) => {
          if (st.error) {
            const old = this.sapi;
            this.sapi = undefined;
            old?.dispose();
            this.offHandsFree();
            this.state("error", st.error);
          }
        },
      }, () => {
        // Se relee en cada pulsación: dispositivo, ganancia y filtro siguen al panel.
        const c = this.settings();
        return {
          device: c.inputDevice,
          gain: c.inputGain / 100,
          denoise: c.denoise,
          floorDb: c.noiseFloor || undefined,
          toleranceDb: c.tolerance,
        };
      });
    }
    this.post({ type: "engine", engine: s.engine });
    this.sapi.start();
  }

  /** Pulsación del botón: empieza a escuchar (o a grabar). */
  private async startListening() {
    if (this.handsFree) {
      this.state("listening", "Modo manos libres activo: habla directamente.");
      return;
    }
    // Nota: ya no se descarta si this.busy es true; la cola `chain` procesa
    // transcripciones en orden mientras se puede seguir grabando una nueva.
    const s = this.settings();
    this.state("listening");

    try {
      if (s.engine === "sapi") {
        this.startSapi();
        return;
      }

      // Whisper y nube: el micrófono lo abre la extensión. Si quedó un temporizador o una
      // grabación de una pulsación anterior (suelta perdida), se cierran antes: un
      // intervalo huérfano ya no se podría limpiar y el grabador viejo seguiría abierto.
      if (this.levelTimer) clearInterval(this.levelTimer);
      this.levelTimer = undefined;
      this.recorder?.stop();
      this.recorder = startRecording(this.recorderOptions());
      this.post({ type: "engine", engine: s.engine });
      this.levelTimer = setInterval(() => {
        this.post({ type: "level", value: this.recorder?.level() ?? 0 });
      }, 100);
    } catch (err) {
      this.fail(err);
    }
  }

  /**
   * Suelta del botón: transcribe lo grabado y limpia.
   * Contrato con la webview: tras stop el host SIEMPRE envía un state.
   * Solo pasa a "working" si realmente encola una transcripción válida;
   * si no, publica "idle" con el motivo correspondiente (o "idle" limpio).
   */
  private async stopListening() {
    if (this.handsFree) {
      this.state("listening", "Manos libres activo: usa el botón de pausa para detener.");
      return;
    }
    const s = this.settings();
    if (s.engine === "sapi") {
      this.sapi?.stop();
      this.state("idle");
      return;
    }

    if (this.levelTimer) clearInterval(this.levelTimer);
    this.levelTimer = undefined;
    const rec = this.recorder;
    this.recorder = undefined;
    if (!rec) {
      this.post({ type: "level", value: 0 });
      this.state("idle");
      return;
    }

    const { wav, durationMs } = rec.stop();
    this.post({ type: "level", value: 0 });
    this.reportFloor(noiseFloorDb(wav));
    if (durationMs < 300) {
      this.state("idle", "Demasiado corto.");
      return;
    }
    if (voiceMs(wav) < MIN_VOICE_MS) {
      this.state("idle", "No se oyó nada.");
      return;
    }
    // Confirma ya a la webview: si hay otra transcripción en cola, `working` tardaría.
    this.state("working", "En cola…");
    await this.transcribe(wav, durationMs);
  }

  /** Clic en MANOS LIBRES: escucha hasta el siguiente clic. */
  private async setHandsFree(on: boolean) {
    if (on === this.handsFree) return;
    const s = this.settings();
    this.handsFree = on;
    this.post({ type: "handsFree", on });

    if (on) {
      this.state("listening", "Manos libres: habla y haz pausas");
      if (s.engine === "sapi") {
        try {
          this.startSapi();
        } catch (err) {
          this.offHandsFree();
          this.fail(err);
        }
        return;
      }
      try {
        if (!this.recorder) this.recorder = startRecording(this.recorderOptions());
        this.pauseDetector.reset(Date.now());
        this.ticking = false;
        this.post({ type: "engine", engine: s.engine });
        if (this.levelTimer) clearInterval(this.levelTimer);
        this.levelTimer = setInterval(() => void this.tick(), 100);
      } catch (err) {
        this.offHandsFree();
        this.fail(err);
      }
      return;
    }

    if (s.engine === "sapi") {
      this.sapi?.stop();
      this.state("idle", "Manos libres desactivado.");
      return;
    }
    if (this.levelTimer) clearInterval(this.levelTimer);
    this.levelTimer = undefined;
    this.post({ type: "level", value: 0 });
    await this.cutChunk();
  }

  private offHandsFree() {
    if (!this.handsFree) return;
    this.handsFree = false;
    if (this.levelTimer) clearInterval(this.levelTimer);
    this.levelTimer = undefined;
    this.ticking = false;
    this.post({ type: "level", value: 0 });
    this.post({ type: "handsFree", on: false });
  }

  /** Vúmetro y detector de pausa del modo manos libres. */
  private async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const rec = this.recorder;
      if (!rec) return;
      const level = rec.level();
      this.post({ type: "level", value: level });

      const rms = rec.rms(100);
      const res = this.pauseDetector.tick(rms, Date.now());
      if (res.action !== "none") {
        await this.cutChunk();
      }
    } finally {
      this.ticking = false;
    }
  }

  /**
   * Cierra el fragmento en curso: reabre el micrófono antes de transcribir para
   * no perder lo que se diga mientras Whisper o la nube trabajan.
   */
  private async cutChunk() {
    const rec = this.recorder;
    if (!rec) return;
    this.recorder = undefined;

    const { wav, durationMs } = rec.stop();
    this.reportFloor(noiseFloorDb(wav));
    this.pauseDetector.reset(Date.now());

    if (this.handsFree && !this.recorder) {
      try {
        this.recorder = startRecording(this.recorderOptions());
      } catch (err) {
        this.offHandsFree();
        this.post({ type: "level", value: 0 });
        this.fail(err);
        return;
      }
    } else {
      this.post({ type: "level", value: 0 });
    }

    // La decisión se toma sobre el audio grabado, no sobre el último sondeo.
    if (durationMs >= MIN_CHUNK_MS && voiceMs(wav) >= MIN_VOICE_MS) {
      void this.transcribe(wav, durationMs);
    } else if (!this.handsFree) {
      this.state("idle");
    }
  }

  /** Transcribe un WAV; los fragmentos de manos libres se encolan en orden. */
  private transcribe(wav: Buffer, durationMs: number): Promise<void> {
    const work = async () => {
      this.busy = true;
      setActivity("dictado", true, "TRANSCRIBIENDO VOZ", "dictado");
      this.state("working", `Transcribiendo ${(durationMs / 1000).toFixed(1)} s…`);
      try {
        const s = this.settings();
        // El filtro va al transcribir, no al grabar: sigue el ajuste del panel y
        // no altera el vúmetro. Protegido dentro del try para que un fallo no deje colgada la UI.
        const audio = s.denoise
          ? denoiseWav(wav, {
              // 0 significa "mide el fondo en cada fragmento".
              floorDb: s.noiseFloor || undefined,
              toleranceDb: s.tolerance,
            })
          : wav;

        let text = "";
        if (s.engine === "whisper") {
          text = await whisperText({
            dir: this.whisperDir(),
            model: s.whisperModel,
            wav: audio,
            language: s.language,
            onLog: (m) => this.state("working", m),
          });
        } else if (s.engine === "parakeet") {
          // La instalación y la descarga (~650 MB) solo ocurren la primera vez: el estado del
          // panel es invisible (lectores de pantalla), así que el progreso va en una notificación
          // que se abre con el primer aviso y se cierra al acabar.
          let progress: vscode.Progress<{ message?: string }> | undefined;
          let finish!: () => void;
          const done = new Promise<void>((resolve) => {
            finish = resolve;
          });
          let opened = false;
          let note = "";
          try {
            text = await parakeetText({
              dir: this.parakeetDir(),
              wav: audio,
              onLog: (m) => {
                this.state("working", m);
                note = m;
                progress?.report({ message: m });
                if (opened) return;
                opened = true;
                void vscode.window.withProgress(
                  { location: vscode.ProgressLocation.Notification, title: "Parakeet" },
                  (p) => {
                    progress = p;
                    p.report({ message: note });
                    return done;
                  },
                );
              },
            });
          } finally {
            finish();
          }
        } else {
          const key = (await this.context.secrets.get(KEY_SECRET)) ?? "";
          text = await cloudText({ url: s.cloudUrl, model: s.cloudModel, key, language: s.language, wav: audio });
        }
        if (text) this.post({ type: "text", text });
        else this.state(this.handsFree ? "listening" : "idle", "No se entendió nada.");
        if (text) this.state(this.handsFree ? "listening" : "idle");
      } catch (err) {
        this.fail(err);
        this.state(this.handsFree ? "listening" : "idle");
      } finally {
        setActivity("dictado", false, "TRANSCRIBIENDO VOZ", "dictado");
        this.busy = false;
      }
    };
    this.chain = this.chain.then(work, work);
    return this.chain;
  }

  /** Encola la escritura de una imagen pegada, una detrás de otra. */
  private queueAttachment(msg: any) {
    const name = String(msg?.name ?? "");
    const data = String(msg?.data ?? "");
    const work = () => this.saveAttachment(name, data).then(() => undefined);
    this.attachChain = this.attachChain.then(work, work);
  }

  /** Valida y guarda un adjunto que el webview acaba de pegar o soltar. Dice si escribió. */
  private async saveAttachment(name: string, data: string): Promise<boolean> {
    try {
      if (!/^(?:img|file)-[a-z0-9-]+(?:\.[a-z0-9]{1,8})?$/i.test(name)) throw new Error("Nombre de adjunto no válido.");
      const bytes = Buffer.from(data, "base64");
      if (!bytes.length) throw new Error("El adjunto está vacío.");
      if (bytes.length > MAX_ATTACHMENT_BYTES) throw new Error("El adjunto supera los 20 MiB.");
      const dir = this.attachmentsDir();
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, name), bytes);
      return true;
    } catch (err) {
      this.post({
        type: "attachmentError",
        name,
        message: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  /** Devuelve las miniaturas restauradas como data URLs; omiten las que falten. */
  private async sendImages(paths: unknown) {
    const images: Record<string, string> = {};
    const list = Array.isArray(paths) ? paths.slice(0, 8) : [];
    for (const raw of list) {
      const path = String(raw ?? "");
      if (!this.isAttachment(path)) continue;
      try {
        const bytes = await readFile(path);
        if (!bytes.length || bytes.length > MAX_ATTACHMENT_BYTES) continue;
        const ext = extname(path).toLowerCase();
        const mime = ext === ".png" ? "png" : ext === ".gif" ? "gif" : ext === ".webp" ? "webp" : "jpeg";
        images[path] = `data:image/${mime};base64,${bytes.toString("base64")}`;
      } catch {
        // El fichero ya no está: se omite y el chip sigue mostrando «imagen».
      }
    }
    this.post({ type: "images", images });
  }

  /** Abre una miniatura en un editor de VS Code. */
  private async openAttachment(path: string) {
    if (!this.isAttachment(path)) return;
    try {
      await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(path));
    } catch (err) {
      this.fail(err);
    }
  }

  /**
   * Diálogo nativo de selección: soltar ficheros en una webview exige Mayús,
   * así que esta vía siempre funciona. Las rutas van al bloc tal cual.
   */
  private async pickFiles() {
    try {
      const uris = await vscode.window.showOpenDialog({
        canSelectMany: true,
        openLabel: "Adjuntar al bloc",
        title: "Adjuntar ficheros al bloc de notas",
      });
      if (!uris?.length) return;
      this.post({ type: "files", paths: uris.map((uri) => uri.fsPath) });
    } catch (err) {
      this.fail(err);
    }
  }

  /**
   * Manda el bloc de notas al terminal activo (donde suele correr el agente). Sin terminal
   * de VS Code, lo manda a la sesión viva de opencode por el servidor, de Codex por su
   * app-server o de Claude y Antigravity por su consola; si no se puede, copia al portapapeles.
   */
  private async sendPrompt(raw: string) {
    // Las rutas del prompt viajan dentro del texto: espera a que las imágenes
    // pegadas estén escritas antes de mandarlo.
    await this.attachChain;
    // Los saltos de línea viajan reales; solo se normaliza CRLF/CR a \n.
    const nota = raw.replace(/\r\n?/g, "\n").trim();
    if (!nota) {
      this.state("error", "El bloc está vacío.");
      return;
    }
    await this.deliver(this.conComando(nota));
  }

  /** Entrega un texto ya preparado: terminal activa, sesión viva de opencode o de Claude, o portapapeles. */
  private async deliver(text: string) {
    const terminal = vscode.window.activeTerminal;
    if (terminal) {
      terminal.show(true);
      // Con bracketed paste (modo 2004) el TUI inserta los saltos de línea como
      // texto y no envía; sin él, cada \n suelto sería un Enter que partía el
      // prompt. Solo se envuelve si hay saltos: uno de una línea no puede pintar
      // escapes literales en un terminal sin modo 2004. El Enter final va en una
      // escritura aparte, como antes.
      const payload = text.includes("\n") ? "\x1b[200~" + text + "\x1b[201~" : text;
      terminal.sendText(payload, false);
      setTimeout(() => {
        try {
          terminal.sendText("\r", false);
        } catch {
          // La terminal se cerró entre el texto y el Enter.
        }
      }, 100);
      this.state("idle", `Enviado a ${terminal.name}.`);
      return;
    }

    if (this.sendToSession) {
      try {
        const enviado = await this.sendToSession(text);
        if (enviado) {
          this.state("idle", `Enviado a ${enviado}.`);
          return;
        }
      } catch {
        // Sin servidor o sin sesión: sigue al portapapeles de siempre.
      }
    }

    await vscode.env.clipboard.writeText(text);
    this.state("idle", "No se pudo enviar: copiado al portapapeles.");
    // El toast va siempre: el aviso de #state-hint está oculto en el DOM.
    void vscode.window.showInformationMessage(
      "VOZ: el prompt no se ha enviado a ninguna terminal ni sesión; queda copiado en el portapapeles.",
    );
  }

  /**
   * Crea una tarea nueva en el TO_DO con el bloc y abre el TO_DO. El webview ya manda las
   * marcas de adjuntos como `[imagen: "ruta"]` / `[fichero: "ruta"]`. NO se antepone el
   * comando encendido de la botonera: es un comando para el agente, no parte de la tarea.
   * El tope de longitud lo valida `crearTarea`.
   */
  private async addTodo(raw: string, via: string) {
    // Registro temporal para cazar tareas duplicadas (hora, origen del clic y pid del host).
    void appendFile(
      join(dirname(todoFile()), "todo-debug.log"),
      `${new Date().toISOString()} addTodo via=${via} pid=${process.pid}\n`,
    ).catch(() => undefined);
    // Las rutas viajan dentro del texto: espera a que los adjuntos pendientes estén escritos.
    await this.attachChain;
    const nota = raw.replace(/\r\n?/g, "\n").trim();
    if (!nota) {
      this.state("error", "El bloc está vacío.");
      return;
    }
    const proyecto = projectRoot();
    if (!proyecto) {
      this.state("error", "Abre una carpeta para asociar la tarea a un proyecto.");
      return;
    }
    try {
      await crearTarea({ descripcion: nota, proyecto, estado: "nuevoUsu" });
    } catch (err) {
      const motivo = err instanceof Error ? err.message : String(err);
      this.state("error", `No se pudo añadir al TO_DO: ${motivo}`);
      return;
    }
    try {
      await vscode.commands.executeCommand("opencodeAgents.todo");
    } catch (err) {
      const motivo = err instanceof Error ? err.message : String(err);
      this.state("error", `Añadido al TO_DO, pero no se pudo abrir la pestaña: ${motivo}`);
      return;
    }
    this.state("idle", "Añadido al TO_DO.");
  }

  /** Copia el bloc al portapapeles, con los adjuntos como rutas. */
  private async copyPrompt(raw: string) {
    const text = raw.replace(/\r\n?/g, "\n").trim();
    if (!text) {
      this.state("error", "El bloc está vacío.");
      return;
    }
    await vscode.env.clipboard.writeText(this.conComando(text));
    this.state("idle", "Copiado al portapapeles.");
  }

  private fail(err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    this.state("error", message);
    void vscode.window.showErrorMessage(`VOZ dictado: ${message}`);
  }

  /** Genera el HTML del panel. Público para las comprobaciones. */
  html(webview: vscode.Webview): string {
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    const nonce = Math.random().toString(36).slice(2);
    const css = themeLinks(
      this.context.extensionUri,
      webview,
      ["panel.css", "dictado.css"],
      ["mdEditor.css"]
    );
    const script = `${themeScript(this.context.extensionUri, webview, nonce)}
<script nonce="${nonce}" src="${webview.asWebviewUri(
      vscode.Uri.joinPath(media, "mdEditor.js"),
    )}"></script>
<script nonce="${nonce}" src="${webview.asWebviewUri(
      vscode.Uri.joinPath(media, "dictado.js"),
    )}"></script>`;

    // El marcado vive en media/dictado.html: así la prueba visual usa
    // exactamente el mismo HTML que la extensión.
    const template = readFileSync(join(this.context.extensionUri.fsPath, "media", "dictado.html"), "utf8");
    return template
      .replaceAll("%%CSP%%", webview.cspSource)
      .replaceAll("%%NONCE%%", nonce)
      .replace("<!--CSS-->", css)
      .replace("<!--SCRIPT-->", script);
  }

  dispose() {
    if (this.levelTimer) clearInterval(this.levelTimer);
    this.recorder?.stop();
    this.sapi?.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
