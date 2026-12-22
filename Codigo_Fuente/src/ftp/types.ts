/**
 * Contrato del explorador FTP, compartido por el panel y el MCP `mcp_alfred`. Sin `vscode`.
 *
 * `store.ts` exporta:
 *   ftpFile(): string                                  `%APPDATA%\voz\ftp.json`
 *   leerConexiones(): { conexiones: ConexionFtp[]; error?: string }   sin contraseña
 *   guardarConexion(c: ConexionFtp, clave?: string): Promise<void>    `clave` undefined = conservar la que hay
 *   borrarConexion(id: string): Promise<void>
 *   claveDe(id: string): string                        descifrada; solo host/MCP, jamás al webview
 * `client.ts` exporta la clase `SesionFtp`:
 *   constructor(conexion: ConexionFtp, clave: string)
 *   listar(ruta): Promise<EntradaFtp[]>                reconecta sola si la conexión se cayó
 *   crearCarpeta(ruta), renombrar(de, a), borrar(ruta, { recursivo }): Promise<void>
 *   subir(locales: string[], carpetaRemota, opciones: OpcionesTransferencia): Promise<ResultadoTransferencia>
 *   bajar(remotas: string[], carpetaLocal, opciones: OpcionesTransferencia): Promise<ResultadoTransferencia>
 *   cerrar(): void
 * Todas las rutas remotas son absolutas POSIX (`resolverRemota(base, ruta)` de `client.ts` las normaliza).
 */

/** `no` = FTP en claro; `explicito` = FTPS con AUTH TLS (puerto 21); `implicito` = FTPS directo (990). */
export type CifradoFtp = "no" | "explicito" | "implicito";

export interface ConexionFtp {
  id: string;
  nombre: string;
  host: string;
  puerto: number;
  usuario: string;
  cifrado: CifradoFtp;
  /** Aceptar un certificado que no valida (autofirmado o de otro nombre). */
  certInvalido: boolean;
  /** Carpeta local en la que arranca el panel izquierdo (absoluta). */
  rutaLocal: string;
  /** Carpeta remota en la que arranca el panel derecho (absoluta POSIX). */
  rutaRemota: string;
}

export interface EntradaFtp {
  nombre: string;
  tipo: "carpeta" | "fichero" | "enlace";
  /** Bytes; 0 en carpetas. */
  tam: number;
  /** Epoch ms; 0 si el servidor no la da. */
  fecha: number;
}

export interface ProgresoFtp {
  /** Ruta del fichero en curso. */
  fichero: string;
  /** Ficheros ya terminados y total. */
  hechos: number;
  total: number;
  /** Bytes transferidos y totales del conjunto. */
  bytes: number;
  bytesTotal: number;
}

export interface OpcionesTransferencia {
  /**
   * Qué hacer con los ficheros que ya existen en el destino. `error`: no se transfiere NADA y se
   * lanza `ConflictoFtp` con la lista (se comprueba antes de empezar).
   */
  siExiste: "error" | "sobrescribir" | "omitir";
  progreso?: (p: ProgresoFtp) => void;
  signal?: AbortSignal;
}

export interface ResultadoTransferencia {
  ficheros: number;
  bytes: number;
  omitidos: number;
}

/** Hay ficheros en el destino y no se autorizó sobrescribirlos. */
export class ConflictoFtp extends Error {
  constructor(public readonly rutas: string[]) {
    super(
      `Ya existen ${rutas.length} fichero(s) en el destino: ${rutas.slice(0, 5).join(", ")}${rutas.length > 5 ? "…" : ""}`,
    );
  }
}
