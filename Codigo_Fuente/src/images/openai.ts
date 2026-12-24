/**
 * Cliente HTTP de imágenes de OpenAI, o de un servicio compatible que hable su API. Sin
 * la API de VS Code. La clave llega como argumento y no se registra en ningún sitio.
 */

import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";

const DEFAULT_BASE = "https://api.openai.com";
/** Una imagen puede tardar; el resto de peticiones del panel no esperan tanto. */
const TIMEOUT_MS = 180_000;
/** La descarga de una imagen que llega como URL no puede quedarse colgada. */
const DOWNLOAD_TIMEOUT_MS = 60_000;
const MIN_SIDE = 64;
const MAX_SIDE = 2048;
/** Tope de una imagen bajada por URL: más grande no es una imagen. */
const MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024;
/** Tamaño al que caen los modelos de la tabla cuando el pedido no está admitido. */
const DEFAULT_SIZE = "1024x1024";
/** Id de modelo que acepta la API: lo demás no viaja. */
const MODEL_RE = /^[A-Za-z0-9._:/-]{1,200}$/;

/** Modelos conocidos con los tamaños que admite cada uno. */
export const OPENAI_MODELS: Record<string, readonly string[]> = {
  "gpt-image-1": ["1024x1024", "1536x1024", "1024x1536"],
  "dall-e-3": ["1024x1024", "1792x1024", "1024x1792"],
  "dall-e-2": ["256x256", "512x512", "1024x1024"],
};

export interface OpenAiRequest {
  key: string;
  model: string;
  prompt: string;
  width: number;
  height: number;
  /** Base del servicio (`https://api.openai.com`, `http://localhost:8000/v1`…). */
  baseUrl?: string;
  /** Imágenes de referencia (rutas): con ellas se llama a `/images/edits` en vez de `/images/generations`. */
  references?: string[];
}

/** Imagen generada y el aviso de tamaño, si hubo que moverlo al de por defecto. */
export interface OpenAiResult {
  bytes: Buffer;
  message: string;
}

/**
 * Endpoint de generación: quita las barras finales, acepta el endpoint completo
 * (`…/images/generations`) y respeta el `/vN` que ya traiga la base; sin él se antepone `/v1`.
 */
export function endpointOf(baseUrl?: string): string {
  const base = (baseUrl ?? "").trim().replace(/\/+$/, "") || DEFAULT_BASE;
  // Si pegan el endpoint completo, se usa tal cual (si no, se duplicaba la ruta y daba 404).
  if (/\/images\/generations$/.test(base)) {
    return base;
  }
  return /\/v\d+$/.test(base) ? `${base}/images/generations` : `${base}/v1/images/generations`;
}

/** Endpoint de edición: el de generación con `generations` sustituido por `edits`. */
export function editsEndpointOf(baseUrl?: string): string {
  return endpointOf(baseUrl).replace(/\/images\/generations$/, "/images/edits");
}

function clampSide(raw: number): number {
  const value = Number.isFinite(raw) ? Math.round(raw) : 1024;
  return Math.min(MAX_SIDE, Math.max(MIN_SIDE, value));
}

/**
 * Descarga los bytes de una imagen que el servicio devuelve como URL. Con tope de 32 MB:
 * por la cabecera si la trae y, si no, cortando la lectura.
 */
async function download(url: string): Promise<Buffer> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch (err) {
    throw new Error(
      `No se pudo descargar la imagen de ${url}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!res.ok) {
    throw new Error(`No se pudo descargar la imagen de ${url} (${res.status}).`);
  }
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_DOWNLOAD_BYTES) {
    throw new Error("La imagen del servicio pasa de 32 MB.");
  }
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = res.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.length;
      if (total > MAX_DOWNLOAD_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("La imagen del servicio pasa de 32 MB.");
      }
      chunks.push(Buffer.from(value));
    }
  }
  const bytes = Buffer.concat(chunks);
  if (!bytes.length) {
    throw new Error(`La imagen de ${url} llegó vacía.`);
  }
  return bytes;
}

/** Genera una imagen y devuelve sus bytes PNG (base64 o URL, según el servicio). */
export async function generateImage(req: OpenAiRequest): Promise<OpenAiResult> {
  if (!MODEL_RE.test(req.model)) {
    throw new Error(`Modelo de imagen no válido: ${req.model}.`);
  }
  const refs = req.references ?? [];
  const endpoint = refs.length ? editsEndpointOf(req.baseUrl) : endpointOf(req.baseUrl);

  // Con un modelo conocido, un tamaño que no admite cae al de por defecto y se avisa;
  // con uno escrito a mano se manda el tamaño pedido tal cual (acotado).
  const sizes = OPENAI_MODELS[req.model];
  let size = `${clampSide(req.width)}x${clampSide(req.height)}`;
  let message = "";
  if (sizes) {
    const wanted = `${req.width}x${req.height}`;
    if (sizes.includes(wanted)) {
      size = wanted;
    } else {
      size = DEFAULT_SIZE;
      message = `${req.model} no admite ${wanted.replace("x", "×")}: se generó a ${DEFAULT_SIZE.replace(
        "x",
        "×"
      )}.`;
    }
  }

  const body: Record<string, unknown> = { model: req.model, prompt: req.prompt, size, n: 1 };
  // `gpt-image-1` responde siempre en base64 y no admite el parámetro.
  if (req.model === "dall-e-3" || req.model === "dall-e-2") {
    body.response_format = "b64_json";
  }
  const headers: Record<string, string> = { authorization: `Bearer ${req.key}` };
  let payload: string | FormData;
  if (refs.length) {
    // Con referencias: multipart con una `image[]` por imagen; el `content-type` lo pone fetch.
    const form = new FormData();
    for (const [name, value] of Object.entries(body)) {
      form.append(name, String(value));
    }
    for (const file of refs) {
      const ext = extname(file).toLowerCase();
      const type = ext === ".webp" ? "image/webp" : ext === ".png" ? "image/png" : "image/jpeg";
      form.append("image[]", new Blob([await readFile(file)], { type }), basename(file));
    }
    payload = form;
  } else {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }

  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: payload,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(
      `No se pudo conectar con ${endpoint}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (!res.ok) {
    const detail = (await res.json().catch(() => undefined)) as
      | { error?: { message?: unknown } }
      | undefined;
    const text =
      typeof detail?.error?.message === "string" ? detail.error.message : `HTTP ${res.status}`;
    const hint = refs.length
      ? " Con imágenes de referencia se usa /images/edits: puede que el servicio no lo admita; quita las referencias."
      : "";
    throw new Error(`El servicio respondió ${res.status} en ${endpoint}: ${text}${hint}`);
  }

  const data = (await res.json().catch(() => {
    throw new Error("El servicio respondió algo que no es JSON.");
  })) as {
    data?: Array<{ b64_json?: unknown; url?: unknown }>;
  };
  const first = data?.data?.[0];
  if (typeof first?.b64_json === "string" && first.b64_json) {
    return { bytes: Buffer.from(first.b64_json, "base64"), message };
  }
  // Servidores compatibles que contestan con una URL en vez de base64.
  if (typeof first?.url === "string" && first.url) {
    return { bytes: await download(first.url), message };
  }
  // Servicios asíncronos (APIMart): devuelven un id de tarea y la imagen sale al consultarla.
  const taskId = taskIdOf(data);
  if (taskId) {
    return { bytes: await download(await pollTask(endpoint, req.key, taskId)), message };
  }
  throw new Error("El servicio no devolvió la imagen.");
}

/** Id de tarea en las formas que usan los servicios asíncronos (`data[0].task_id`, `data.id`…). */
function taskIdOf(body: unknown): string | undefined {
  const b = body as Record<string, unknown> | undefined;
  const d = b?.data;
  const item = (Array.isArray(d) ? d[0] : d) as Record<string, unknown> | undefined;
  for (const v of [item?.task_id, item?.id, b?.task_id, b?.id]) {
    if (typeof v === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(v)) {
      return v;
    }
  }
  return undefined;
}

/** URL de la imagen dentro de una tarea terminada: `result.images[0].url` (cadena o lista). */
function taskImageUrl(task: Record<string, unknown>): string | undefined {
  const result = task.result as { images?: Array<{ url?: unknown }> } | undefined;
  const url = result?.images?.[0]?.url;
  const one = Array.isArray(url) ? url[0] : url;
  return typeof one === "string" && /^https?:\/\//.test(one) ? one : undefined;
}

const POLL_EVERY_MS = 5_000;
const POLL_TOTAL_MS = 5 * 60_000;

/**
 * Consulta `<base>/tasks/<id>` cada 5 s (tope 5 min) hasta que la tarea acaba y devuelve
 * la URL de la imagen. `base` es el endpoint de generación sin `/images/generations`.
 */
async function pollTask(endpoint: string, key: string, taskId: string): Promise<string> {
  const url = `${endpoint.replace(/\/images\/(generations|edits)$/, "")}/tasks/${taskId}`;
  const deadline = Date.now() + POLL_TOTAL_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_EVERY_MS));
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      continue; // un fallo de red suelto no tumba la espera
    }
    if (!res.ok) {
      throw new Error(`El servicio respondió ${res.status} al consultar la tarea ${taskId}.`);
    }
    const body = (await res.json().catch(() => undefined)) as Record<string, unknown> | undefined;
    const task = (
      body?.data && !Array.isArray(body.data) ? body.data : body
    ) as Record<string, unknown> | undefined;
    const status = String(task?.status ?? "").toLowerCase();
    if (status === "failed" || status === "cancelled" || status === "error") {
      const err = task?.error as { message?: unknown } | string | undefined;
      const text = typeof err === "string" ? err : typeof err?.message === "string" ? err.message : "";
      throw new Error(`La tarea ${taskId} terminó con «${status}»${text ? `: ${text}` : "."}`);
    }
    if (status === "success" || status === "completed" || status === "succeeded") {
      const image = task ? taskImageUrl(task) : undefined;
      if (image) {
        return image;
      }
      throw new Error(`La tarea ${taskId} terminó sin imagen.`);
    }
  }
  throw new Error(`La tarea ${taskId} no terminó en 5 minutos.`);
}
