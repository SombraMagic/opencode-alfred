/**
 * Herramientas de imagen del MCP `mcp_alfred`: generar con el generador que la persona
 * compartió desde el panel y consultar si sigue operativo. Sin `vscode`: los ajustes
 * llegan por el estado compartido de `%APPDATA%\voz`.
 */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { catalog, generate } from "../images/comfy";
import { CLI_IMAGE, isCliProvider } from "../images/agy";
import { generateImage } from "../images/openai";
import { importRef, MAX_REFS, readRefs, writeRefs } from "../images/refs";
import {
  checkImageShare,
  imageSize,
  publishShot,
  publishWork,
  readImageShare,
  savePng,
} from "../images/share";

/** Tope del prompt y del negativo, como en el panel. */
const MAX_PROMPT = 4000;
const MIN_SIDE = 64;
const MAX_SIDE = 2048;
const DEFAULT_SIDE = 1024;
const DEFAULT_OPENAI_MODEL = "gpt-image-1";

const NOT_SHARED =
  "El generador de imágenes no está compartido con los agentes. Actívalo en el panel Generador de imágenes (ALFRED → CONTROL).";

export const IMAGE_TOOLS = [
  {
    name: "generar_imagen",
    description:
      "Genera una imagen con el generador que la persona compartió (ComfyUI, OpenAI, Codex o Antigravity) y la guarda en su carpeta de imágenes. Si hay imágenes de referencia en el contenedor (ver `imagen_referencias`), las usa: OpenAI y Codex las reciben todas; Antigravity solo las 3 primeras; ComfyUI solo la primera, como imagen de partida. Antigravity ajusta el tamaño a una proporción fija y gasta cuota semanal de la persona: no repitas el disparo sin que lo pida. Solo funciona mientras esté compartido: si no, devuelve un aviso y no genera nada.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Qué se quiere ver. Obligatorio." },
        negative: {
          type: "string",
          description: "Lo que no debe salir. Solo lo usa ComfyUI; con Codex y Antigravity se añade al prompt como «evitar: …».",
        },
        width: {
          type: "integer",
          minimum: MIN_SIDE,
          maximum: MAX_SIDE,
          description: "Ancho en píxeles; 1024 por defecto.",
        },
        height: {
          type: "integer",
          minimum: MIN_SIDE,
          maximum: MAX_SIDE,
          description: "Alto en píxeles; 1024 por defecto.",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "imagen_referencias",
    description:
      "Lee o fija las imágenes de referencia (hasta 4) que usará `generar_imagen` y que el panel enseña en REFERENCIAS. Con `files` las sustituye todas (lista vacía = vaciar); sin `files` solo las lista. Cada ruta debe ser un PNG, JPEG o WebP de hasta 20 MiB; si está fuera de la carpeta de imágenes del panel se copia dentro. Solo funciona con el generador compartido.",
    inputSchema: {
      type: "object",
      properties: {
        files: {
          type: "array",
          maxItems: MAX_REFS,
          items: { type: "string" },
          description: "Rutas absolutas de las imágenes (0 a 4). Omitir para solo leer.",
        },
      },
    },
  },
  {
    name: "consultar_estado",
    description:
      "Dice si el generador de imágenes está compartido con los agentes y operativo, con su modelo. No genera nada; no falla cuando está apagado.",
    inputSchema: { type: "object", properties: {} },
  },
];

/** Lado pedido: entero entre 64 y 2048; sin un número válido, 1024. */
function side(raw: unknown): number {
  const value = typeof raw === "number" && Number.isFinite(raw) ? Math.round(raw) : DEFAULT_SIDE;
  return Math.min(MAX_SIDE, Math.max(MIN_SIDE, value));
}

/** `generar_imagen`: comprueba lo compartido, genera, guarda y publica el disparo. */
async function generarImagen(args: Record<string, unknown>): Promise<string> {
  const share = readImageShare();
  if (!share || !share.enabled) {
    throw new Error(NOT_SHARED);
  }
  const status = await checkImageShare(share);
  if (!status.ok) {
    throw new Error(status.detail);
  }
  if (!share.imagenesDir) {
    throw new Error("La carpeta de imágenes compartida no es válida.");
  }

  const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
  if (!prompt || prompt.length > MAX_PROMPT) {
    throw new Error(`El prompt está vacío o pasa de ${MAX_PROMPT} caracteres.`);
  }
  const negative =
    typeof args.negative === "string" ? args.negative.trim().slice(0, MAX_PROMPT) : "";
  const width = side(args.width);
  const height = side(args.height);
  const references = await readRefs(share.imagenesDir);

  let bytes: Buffer;
  let note = "";
  // La tarjeta del panel de voz se enciende mientras dure, aunque la generación falle.
  await publishWork(true);
  try {
    if (share.provider === "comfyui") {
      const model = share.model || (await catalog({ url: share.url, port: share.port })).models[0] || "";
      if (!model) {
        throw new Error("ComfyUI no tiene modelos instalados.");
      }
      bytes = await generate({
        url: share.url,
        port: share.port,
        prompt,
        negative,
        model,
        width,
        height,
        loras: [],
        // ComfyUI (SDXL) solo admite una imagen de partida: la primera referencia.
        source: references[0] ? await readFile(references[0]) : undefined,
      });
      if (references.length > 1) {
        note = "ComfyUI solo usa la primera referencia; se ignoraron las demás.";
      }
    } else if (isCliProvider(share.provider)) {
      const result = await CLI_IMAGE[share.provider].generate({
        prompt: negative ? `${prompt}\nEvitar: ${negative}` : prompt,
        width,
        height,
        references,
      });
      bytes = result.bytes;
      note = result.note ?? "";
    } else {
      const model = share.model || DEFAULT_OPENAI_MODEL;
      const result = await generateImage({
        key: share.openaiKey ?? "",
        model,
        prompt,
        width,
        height,
        baseUrl: share.openaiUrl,
        references,
      });
      bytes = result.bytes;
      note = [result.message, negative ? "OpenAI no usa prompt negativo." : ""]
        .filter(Boolean)
        .join(" ");
    }

    const file = await savePng(share.imagenesDir, bytes);
    await publishShot({ id: randomUUID(), prompt, negative, file, at: Date.now() });
    const size = await imageSize(file);
    return `Imagen generada a ${size.width}×${size.height}: ${file}${note ? ` ${note}` : ""}`;
  } finally {
    await publishWork(false);
  }
}

/** `imagen_referencias`: valida y copia cada ruta a la carpeta de imágenes y guarda la lista. */
async function imagenReferencias(args: Record<string, unknown>): Promise<string> {
  const share = readImageShare();
  if (!share || !share.enabled) {
    throw new Error(NOT_SHARED);
  }
  if (!share.imagenesDir) {
    throw new Error("La carpeta de imágenes compartida no es válida.");
  }
  if (args.files !== undefined) {
    if (!Array.isArray(args.files) || args.files.some((f) => typeof f !== "string")) {
      throw new Error("`files` debe ser una lista de rutas.");
    }
    const wanted = [...new Set(args.files as string[])];
    if (wanted.length > MAX_REFS) {
      throw new Error(`Solo se admiten ${MAX_REFS} imágenes de referencia.`);
    }
    // Todas se validan antes de guardar: si una falla no queda la lista a medias.
    const files: string[] = [];
    for (const file of wanted) {
      files.push(await importRef(share.imagenesDir, file));
    }
    await writeRefs(files);
  }
  const list = await readRefs(share.imagenesDir);
  return list.length ? `Referencias (${list.length}):\n${list.join("\n")}` : "Sin imágenes de referencia.";
}

/** `consultar_estado`: información, no error, aunque esté apagado. */
async function consultarEstado(): Promise<string> {
  const share = readImageShare();
  if (!share || !share.enabled) {
    return "OFF — El generador de imágenes no está compartido con los agentes.";
  }
  const status = await checkImageShare(share);
  if (!status.ok) {
    return `OFF — ${status.detail}`;
  }
  return `ON — ${status.detail} · modelo ${(!isCliProvider(share.provider) && share.model) || "automático"}`;
}

const IMAGE_CALLS: Record<string, (args: Record<string, unknown>) => Promise<string>> = {
  generar_imagen: generarImagen,
  imagen_referencias: imagenReferencias,
  consultar_estado: consultarEstado,
};

/** Ejecuta una herramienta de imagen; `undefined` si el nombre no es suyo. */
export async function callImageTool(
  name: string,
  args: Record<string, unknown>
): Promise<string | undefined> {
  const call = IMAGE_CALLS[name];
  return call ? call(args) : undefined;
}
