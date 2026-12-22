/**
 * Cifrado con DPAPI de Windows (ámbito del usuario actual) para las contraseñas FTP: el proceso
 * MCP no ve `context.secrets`, así que viajan cifradas en `ftp.json`. Sin `vscode`.
 */

/** Sin diálogos: el proceso MCP no tiene ventana. */
const CRYPTPROTECT_UI_FORBIDDEN = 0x1;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let api: any;

function cargar() {
  if (process.platform !== "win32")
    throw new Error("Las contraseñas FTP se cifran con DPAPI de Windows: en este sistema no se pueden guardar ni leer.");
  if (api) return api;
  const koffi = require("koffi");
  const blob = koffi.struct("ALFRED_DATA_BLOB", { cbData: "uint32_t", pbData: "void *" });
  const crypt32 = koffi.load("crypt32.dll");
  const firma = (nombre: string, desc: string) =>
    crypt32.func(
      `int __stdcall ${nombre}(ALFRED_DATA_BLOB *entrada, ${desc} desc, void *entropia, void *reservado, void *aviso, uint32_t flags, _Out_ ALFRED_DATA_BLOB *salida)`,
    );
  api = {
    koffi,
    blob,
    proteger: firma("CryptProtectData", "const char16_t *"),
    abrir: firma("CryptUnprotectData", "void *"),
    liberar: koffi.load("kernel32.dll").func("void * __stdcall LocalFree(void *mem)"),
  };
  return api;
}

function ejecutar(funcion: "proteger" | "abrir", datos: Buffer): Buffer {
  const a = cargar();
  const salida: { cbData?: number; pbData?: unknown } = {};
  const ok = a[funcion](
    { cbData: datos.length, pbData: datos },
    null,
    null,
    null,
    null,
    CRYPTPROTECT_UI_FORBIDDEN,
    salida,
  );
  if (!ok || !salida.pbData)
    throw new Error(
      funcion === "proteger"
        ? "Windows no pudo cifrar la contraseña (DPAPI)."
        : "No se pudo descifrar la contraseña: se guardó con otro usuario o en otro equipo. Vuelve a escribirla en el panel FTP.",
    );
  try {
    return Buffer.from(a.koffi.decode(salida.pbData, "uint8_t", salida.cbData));
  } finally {
    a.liberar(salida.pbData);
  }
}

/** Devuelve el texto cifrado en base64. */
export function cifrar(texto: string): string {
  return ejecutar("proteger", Buffer.from(texto, "utf8")).toString("base64");
}

export function descifrar(base64: string): string {
  return ejecutar("abrir", Buffer.from(base64, "base64")).toString("utf8");
}
