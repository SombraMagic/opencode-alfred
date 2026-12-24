import { spawn } from "child_process";
import { desktopCodex } from "../agents/executable";

/**
 * Lanza un CLI de agente (`opencode`, `claude`, `codex`) en una consola de Windows
 * independiente de VS Code: sigue viva aunque se cierre el editor. Sin `vscode`.
 */
export function abrirTerminalExterna(comando: string, cwd: string | undefined): void {
  if (process.platform !== "win32") {
    throw new Error("La terminal externa solo está disponible en Windows.");
  }
  // Solo el nombre de un CLI: el comando va tal cual dentro de la línea de `cmd`.
  if (!/^[a-z]+$/.test(comando)) {
    throw new Error(`Comando no permitido en la terminal externa: «${comando}».`);
  }
  // `start` no admite escapar comillas dobles en `/D`, y `cmd` expande `%VAR%` incluso entre
  // comillas: sin ruta usable, hereda la de VS Code.
  const dir = cwd && !cwd.includes('"') && !cwd.includes("%") ? cwd : undefined;
  // `start` abre una consola nueva (título obligatorio entre comillas, o tomaría `/D` por
  // título) y `cmd /k` la deja abierta al terminar el CLI, para poder leer el error si no
  // está en el PATH. Una sola cadena con `windowsVerbatimArguments`: Node no vuelve a citar.
  const file = comando === "codex" ? desktopCodex() : undefined;
  if (file && /["%]/.test(file)) throw new Error("Ruta de Codex incompatible con cmd.exe.");
  const launch = file ? `"${file}"` : comando;
  const linea = `/d /c start "${comando}" ${dir ? `/D "${dir}" ` : ""}cmd /k ${launch}`;
  // `detached` + `unref`: el proceso no cuelga de la extensión ni mantiene vivo su bucle.
  const child = spawn("cmd.exe", [linea], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    windowsVerbatimArguments: true,
    cwd: dir,
  });
  child.on("error", () => {});
  child.unref();
}
