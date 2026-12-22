/* ALFRED // EXPLORADOR FTP. Protocolo en la cabecera de src/panels/ftpPanel.ts.
   Todo lo que llega del servidor (nombres, errores) entra por textContent. La contraseña solo
   vive en el campo del formulario: ni variables, ni setState. */
(function () {
  "use strict";

  const api = typeof acquireVsCodeApi === "function" ? acquireVsCodeApi() : null;
  const act = (action) => api && api.postMessage({ type: "action", action });
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  let st = { conexiones: [], activa: "", conectada: "", conectando: false, sesion: -1, rutaDefecto: "" };
  let listo = false;
  let busy = false;
  let req = 0;
  const pendientes = new Map();
  const saved = (api && api.getState()) || {};

  // ── Paneles ──────────────────────────────────────────────
  const panes = {};
  for (const lado of ["local", "remoto"]) {
    const node = document.querySelector('[data-lado="' + lado + '"]');
    node.appendChild($("tpl-pane").content.cloneNode(true));
    const q = (s) => node.querySelector(s);
    const p = (panes[lado] = {
      lado, node,
      input: q(".ftp-path"), tree: q(".ftp-tree"), empty: q(".ftp-empty"), foot: q(".ftp-foot"),
      root: "", padre: "", dirs: new Map(), open: new Set(), sel: new Set(), focus: "", anchor: "",
      rows: [], items: new Map(), error: "", loading: false, rootReq: 0,
      sort: (saved.sort && saved.sort[lado]) || { col: "nombre", asc: true },
    });
    q(".ftp-pane-title").textContent = lado === "local" ? "LOCAL" : "SERVIDOR";
    p.input.setAttribute("aria-label", lado === "local" ? "Ruta local" : "Ruta del servidor");
    p.tree.setAttribute("aria-label", lado === "local" ? "Árbol local" : "Árbol del servidor");
    p.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && p.input.value.trim()) setRoot(p, p.input.value);
      if (e.key === "Escape") p.input.value = p.root;
    });
    q(".ftp-bar").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-op]");
      if (b) operar(p, b.dataset.op);
    });
    for (const b of node.querySelectorAll("[data-sort]")) {
      b.addEventListener("click", () => {
        p.sort = { col: b.dataset.sort, asc: p.sort.col === b.dataset.sort ? !p.sort.asc : true };
        if (api) api.setState({ sort: { local: panes.local.sort, remoto: panes.remoto.sort } });
        render(p);
      });
    }
    bindTree(p);
  }
  const otro = (p) => (p.lado === "local" ? panes.remoto : panes.local);
  const usable = (p) => p.lado === "local" || !!st.conectada;
  const conn = () => st.conexiones.find((c) => c.id === st.activa);
  const inicio = (p) =>
    p.lado === "local" ? (conn() && conn().rutaLocal) || st.rutaDefecto : (conn() && conn().rutaRemota) || "/";

  function reset(p) {
    p.root = p.padre = p.focus = p.anchor = p.error = "";
    p.loading = false;
    p.rootReq = 0;
    p.dirs.clear();
    p.open.clear();
    p.sel.clear();
    p.input.value = "";
    for (const [k, v] of pendientes) if (v.lado === p.lado) pendientes.delete(k);
    render(p);
  }

  function pedir(p, ruta, raiz) {
    const n = ++req;
    pendientes.set(n, { lado: p.lado, ruta, raiz });
    if (raiz) p.rootReq = n;
    act({ type: "listar", lado: p.lado, ruta, req: n });
  }

  function setRoot(p, ruta) {
    if (!usable(p)) return;
    p.loading = true;
    p.error = "";
    render(p);
    pedir(p, ruta, true);
  }

  /** Relista `dir` y lo desplegado debajo, sin perder despliegue ni scroll. */
  function refrescar(p, dir) {
    if (!p.root || !usable(p)) return;
    for (const d of p.dirs.keys()) {
      const dentro = d === dir || d.startsWith(dir.replace(/[\\/]$/, "") + (p.lado === "local" && dir.includes("\\") ? "\\" : "/"));
      if (!dentro) continue;
      if (d === p.root || p.open.has(d)) pedir(p, d, false);
      else p.dirs.delete(d);
    }
  }

  function aplicarRaiz(p, m) {
    if (p.root !== m.ruta) {
      p.dirs.clear();
      p.open.clear();
      p.sel.clear();
      p.focus = p.anchor = "";
      p.tree.scrollTop = 0;
    }
    p.root = m.ruta;
    p.padre = m.padre;
    p.input.value = m.ruta;
    p.error = "";
  }

  function onListado(m) {
    const p = panes[m.lado];
    let info = pendientes.get(m.req);
    pendientes.delete(m.req);
    if (m.req === 0 && m.lado === "remoto") info = { raiz: true };
    else if (!info || (info.raiz && m.req !== p.rootReq)) return;
    if (info.raiz) {
      p.loading = false;
      if (m.error) {
        p.error = m.error;
        p.input.value = p.root || m.ruta;
        if (p.root) aviso(m.error, true);
      } else {
        aplicarRaiz(p, m);
        p.dirs.set(m.ruta, { entradas: m.entradas });
      }
    } else if (m.error && info.ruta === p.root) {
      aviso(m.error, true);
    } else {
      p.dirs.set(info.ruta, m.error ? { entradas: [], error: m.error } : { entradas: m.entradas });
    }
    render(p);
  }

  // ── Pintado ──────────────────────────────────────────────
  const tam = (n) => {
    if (n < 1024) return n + " B";
    const u = ["KB", "MB", "GB", "TB"];
    let i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
    return n.toFixed(n < 10 ? 1 : 0) + " " + u[i];
  };
  const dos = (n) => String(n).padStart(2, "0");
  const fecha = (ms) => {
    if (!ms) return "—";
    const d = new Date(ms);
    return dos(d.getDate()) + "/" + dos(d.getMonth() + 1) + "/" + String(d.getFullYear()).slice(2) + " " + dos(d.getHours()) + ":" + dos(d.getMinutes());
  };
  const coll = new Intl.Collator("es", { numeric: true, sensitivity: "base" });

  function ordenar(p, list) {
    const { col, asc } = p.sort;
    const s = asc ? 1 : -1;
    return list.slice().sort(
      (a, b) =>
        (b.tipo === "carpeta") - (a.tipo === "carpeta") ||
        s * (col === "nombre" ? coll.compare(a.nombre, b.nombre) : a[col] - b[col] || coll.compare(a.nombre, b.nombre))
    );
  }

  function render(p) {
    const scroll = p.tree.scrollTop;
    const conFoco = p.tree.contains(document.activeElement);
    const frag = document.createDocumentFragment();
    p.rows = [];
    p.items = new Map();

    const nota = (text, nivel, error) => {
      const n = el("div", "ftp-info" + (error ? " error" : ""), text);
      n.style.paddingLeft = 30 + nivel * 16 + "px";
      n.title = text;
      frag.appendChild(n);
    };
    const pintar = (dir, nivel, padre) => {
      const d = p.dirs.get(dir);
      if (!d) return nota("Cargando…", nivel);
      if (d.error) return nota(d.error, nivel, true);
      if (!d.entradas.length && nivel) return nota("Carpeta vacía", nivel);
      const list = ordenar(p, d.entradas);
      list.forEach((e, i) => {
        const esDir = e.tipo === "carpeta";
        const abierto = esDir && p.open.has(e.ruta);
        const row = el("div", "ftp-item" + (esDir ? " dir" : ""));
        row.setAttribute("role", "treeitem");
        row.setAttribute("aria-level", nivel + 1);
        row.setAttribute("aria-setsize", list.length);
        row.setAttribute("aria-posinset", i + 1);
        if (esDir) row.setAttribute("aria-expanded", abierto);
        row.draggable = true;
        row.tabIndex = -1;
        const name = el("span", "ftp-name");
        name.style.paddingLeft = nivel * 16 + "px";
        const chev = el("span", "ftp-chevron", esDir ? (abierto ? "▾" : "▸") : "");
        const kind = el("span", "ftp-kind", esDir ? "■" : e.tipo === "enlace" ? "↪" : "·");
        chev.setAttribute("aria-hidden", "true");
        kind.setAttribute("aria-hidden", "true");
        name.append(chev, kind, el("span", "", e.nombre));
        row.append(name, el("span", "ftp-size", esDir ? "—" : tam(e.tam)), el("span", "ftp-date", fecha(e.fecha)));
        row.title = e.ruta;
        const item = { e, row, padre, dir };
        row._item = item;
        p.rows.push(item);
        p.items.set(e.ruta, item);
        frag.appendChild(row);
        if (abierto) pintar(e.ruta, nivel + 1, e.ruta);
      });
    };
    if (p.root) pintar(p.root, 0, "");

    // Lo que ya no se ve no puede seguir seleccionado: se borraría o transferiría a ciegas.
    for (const r of p.sel) if (!p.items.has(r)) p.sel.delete(r);
    if (!p.items.has(p.focus)) p.focus = p.rows.length ? p.rows[0].e.ruta : "";
    p.tree.replaceChildren(frag);
    p.tree.scrollTop = scroll;

    let vacio = "";
    let error = false;
    if (!usable(p)) vacio = st.conectando ? "Conectando…" : "Conéctate para ver el servidor.";
    else if (p.error && !p.root) { vacio = p.error; error = true; }
    else if (p.loading && !p.root) vacio = "Cargando…";
    else if (p.root && !p.rows.length) vacio = "Carpeta vacía.";
    p.empty.textContent = vacio;
    p.empty.hidden = !vacio;
    p.empty.classList.toggle("error", error);
    p.tree.hidden = !!vacio;
    for (const b of p.node.querySelectorAll("[data-sort]")) {
      const on = b.dataset.sort === p.sort.col;
      b.classList.toggle("active", on);
      b.textContent = { nombre: "NOMBRE", tam: "TAMAÑO", fecha: "FECHA" }[b.dataset.sort] + (on ? (p.sort.asc ? " ↑" : " ↓") : "");
    }
    seleccion(p);
    if (conFoco) enfocar(p);
  }

  function seleccion(p) {
    for (const it of p.rows) {
      it.row.setAttribute("aria-selected", p.sel.has(it.e.ruta));
      it.row.tabIndex = it.e.ruta === p.focus ? 0 : -1;
    }
    p.foot.textContent = p.rows.length + " elemento(s)" + (p.sel.size ? " · " + p.sel.size + " seleccionado(s)" : "");
    botones();
  }
  const enfocar = (p) => {
    const it = p.items.get(p.focus);
    if (it) it.row.focus();
  };

  function marcar(p, ruta, ev) {
    if (ev.shiftKey && p.items.has(p.anchor)) {
      const rutas = p.rows.map((r) => r.e.ruta);
      const [a, b] = [rutas.indexOf(p.anchor), rutas.indexOf(ruta)].sort((x, y) => x - y);
      if (!ev.ctrlKey && !ev.metaKey) p.sel.clear();
      for (let i = a; i <= b; i++) p.sel.add(rutas[i]);
    } else if (ev.ctrlKey || ev.metaKey) {
      if (!p.sel.delete(ruta)) p.sel.add(ruta);
      p.anchor = ruta;
    } else {
      p.sel = new Set([ruta]);
      p.anchor = ruta;
    }
    p.focus = ruta;
    seleccion(p);
  }

  function plegar(p, it, abrir) {
    const r = it.e.ruta;
    if (abrir === p.open.has(r)) return;
    if (abrir) {
      p.open.add(r);
      const d = p.dirs.get(r);
      if (!d || d.error) {
        p.dirs.delete(r);
        pedir(p, r, false);
      }
    } else p.open.delete(r);
    p.focus = r;
    render(p);
  }

  function activar(p, it, doble) {
    const { e } = it;
    if (e.tipo === "carpeta") {
      if (doble) setRoot(p, e.ruta);
      else plegar(p, it, !p.open.has(e.ruta));
    } else if (e.tipo === "enlace") setRoot(p, e.ruta);
    else if (p.lado === "local") act({ type: "abrir", ruta: e.ruta });
  }

  // ── Ratón, teclado y arrastre ────────────────────────────
  let arrastre = null;
  function bindTree(p) {
    const itemDe = (ev) => {
      const row = ev.target.closest && ev.target.closest(".ftp-item");
      return row ? row._item : null;
    };
    p.tree.addEventListener("click", (ev) => {
      const it = itemDe(ev);
      if (!it) {
        p.sel.clear();
        return seleccion(p);
      }
      if (ev.target.classList.contains("ftp-chevron") && it.e.tipo === "carpeta") return plegar(p, it, !p.open.has(it.e.ruta));
      marcar(p, it.e.ruta, ev);
      enfocar(p);
    });
    p.tree.addEventListener("dblclick", (ev) => {
      const it = itemDe(ev);
      if (it && !ev.target.classList.contains("ftp-chevron")) activar(p, it, true);
    });
    p.tree.addEventListener("keydown", (ev) => {
      const i = p.rows.findIndex((r) => r.e.ruta === p.focus);
      const it = p.rows[i];
      if (!it) return;
      const ir = (j) => {
        const t = p.rows[Math.max(0, Math.min(p.rows.length - 1, j))];
        if (ev.ctrlKey && !ev.shiftKey) {
          p.focus = t.e.ruta;
          seleccion(p);
        } else marcar(p, t.e.ruta, ev);
        enfocar(p);
      };
      const esDir = it.e.tipo === "carpeta";
      if (ev.key === "ArrowDown") ir(i + 1);
      else if (ev.key === "ArrowUp") ir(i - 1);
      else if (ev.key === "Home") ir(0);
      else if (ev.key === "End") ir(p.rows.length - 1);
      else if (ev.key === "ArrowRight" && esDir) p.open.has(it.e.ruta) ? ir(i + 1) : plegar(p, it, true);
      else if (ev.key === "ArrowLeft") {
        if (esDir && p.open.has(it.e.ruta)) plegar(p, it, false);
        else if (it.padre) ir(p.rows.findIndex((r) => r.e.ruta === it.padre));
      } else if (ev.key === "Enter") activar(p, it, false);
      else if (ev.key === " ") marcar(p, it.e.ruta, { ctrlKey: true });
      else if (ev.key.toLowerCase() === "a" && (ev.ctrlKey || ev.metaKey)) {
        p.sel = new Set(p.rows.map((r) => r.e.ruta));
        seleccion(p);
      } else if (ev.key === "F2") operar(p, "rename");
      else if (ev.key === "Delete") operar(p, "delete");
      else return;
      ev.preventDefault();
    });
    p.node.addEventListener("contextmenu", (ev) => {
      if (ev.target.closest("input") || !usable(p) || !p.root) return;
      ev.preventDefault();
      const it = itemDe(ev);
      if (it && !p.sel.has(it.e.ruta)) marcar(p, it.e.ruta, {});
      if (!it) {
        p.sel.clear();
        seleccion(p);
      } else p.focus = it.e.ruta;
      const r = (it ? it.row : p.tree).getBoundingClientRect();
      menu(p, it, ev.clientX || r.left + 40, ev.clientY || r.top + 20);
    });
    p.tree.addEventListener("dragstart", (ev) => {
      const it = itemDe(ev);
      if (!it) return;
      if (!p.sel.has(it.e.ruta)) marcar(p, it.e.ruta, {});
      arrastre = p;
      ev.dataTransfer.effectAllowed = "copy";
      ev.dataTransfer.setData("text/plain", it.e.nombre);
    });
    p.tree.addEventListener("dragend", () => { arrastre = null; limpiarDrop(); });
    // Destino: la carpeta bajo el puntero; sobre un fichero, la que lo contiene; en vacío, la raíz.
    const destino = (ev) => {
      const it = itemDe(ev);
      if (!it) return { ruta: p.root, nodo: p.tree };
      if (it.e.tipo === "carpeta") return { ruta: it.e.ruta, nodo: it.row };
      const padre = p.items.get(it.padre);
      return padre ? { ruta: padre.e.ruta, nodo: padre.row } : { ruta: p.root, nodo: p.tree };
    };
    const vale = () => arrastre && arrastre !== p && st.conectada && !busy && p.root;
    p.node.addEventListener("dragover", (ev) => {
      if (!vale()) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = "copy";
      limpiarDrop();
      destino(ev).nodo.classList.add("drop");
    });
    p.node.addEventListener("dragleave", (ev) => {
      if (!p.node.contains(ev.relatedTarget)) limpiarDrop();
    });
    p.node.addEventListener("drop", (ev) => {
      ev.preventDefault();
      limpiarDrop();
      if (!vale()) return;
      transferir(arrastre, destino(ev).ruta);
      arrastre = null;
    });
  }
  const limpiarDrop = () => document.querySelectorAll(".drop").forEach((n) => n.classList.remove("drop"));

  // ── Operaciones ──────────────────────────────────────────
  function transferir(origen, destino) {
    if (!st.conectada || busy || !origen.sel.size || !destino) return;
    ocupado(true);
    act({ type: "transferir", dir: origen.lado === "local" ? "subir" : "bajar", rutas: [...origen.sel], destino, siExiste: "error" });
  }

  const seleccionados = (p) => p.rows.filter((r) => p.sel.has(r.e.ruta));
  const lista = (items) => items.slice(0, 200).concat(items.length > 200 ? ["… y " + (items.length - 200) + " más"] : []);

  async function operar(p, op, it) {
    if (!usable(p)) return;
    const sel = seleccionados(p);
    if (op === "up") {
      if (p.padre) setRoot(p, p.padre);
    } else if (op === "home") setRoot(p, inicio(p));
    else if (op === "refresh") p.root ? refrescar(p, p.root) : setRoot(p, p.input.value || inicio(p));
    else if (!p.root) return;
    else if (op === "mkdir") {
      const base = it || (sel.length === 1 ? sel[0] : null);
      const padre = !base ? p.root : base.e.tipo === "carpeta" ? base.e.ruta : base.dir;
      const sesion = st.sesion;
      const r = await preguntar({ title: "NUEVA CARPETA", text: "Dentro de " + padre, input: "", buttons: [["ok", "CREAR"]] });
      if (!r || !r.value.trim() || sesion !== st.sesion) return;
      if (p.lado === "remoto" && r.value !== r.value.trim()) return aviso("El nombre de la carpeta no puede empezar ni terminar en espacio.", true);
      act({ type: "crearCarpeta", lado: p.lado, padre, nombre: r.value });
    } else if (op === "rename" && sel.length === 1) {
      const { e } = sel[0];
      const sesion = st.sesion;
      const r = await preguntar({ title: "RENOMBRAR", text: e.ruta, input: e.nombre, buttons: [["ok", "RENOMBRAR"]] });
      if (r && r.value && r.value !== e.nombre && sesion === st.sesion) act({ type: "renombrar", lado: p.lado, ruta: e.ruta, nombre: r.value });
    } else if (op === "delete" && sel.length) {
      const sesion = st.sesion;
      const r = await preguntar({
        title: "BORRAR " + sel.length + " ELEMENTO(S)",
        text: p.lado === "local"
          ? "Se enviará a la papelera de este equipo:"
          : "Se borrará del SERVIDOR, con todo su contenido. Es irreversible:",
        list: lista(sel.map((s) => s.e.ruta + (s.e.tipo === "carpeta" ? " (carpeta)" : ""))),
        buttons: [["ok", "BORRAR", "danger"]],
      });
      if (r && sesion === st.sesion) act({ type: "borrar", lado: p.lado, items: sel.map((s) => ({ ruta: s.e.ruta, carpeta: s.e.tipo === "carpeta" })) });
    }
  }

  function botones() {
    const on = !!st.conectada && !busy;
    const l = panes.local, r = panes.remoto;
    if (!l || !r) return;
    $("btn-up").disabled = !(on && l.sel.size && r.root);
    $("btn-down").disabled = !(on && r.sel.size && l.root);
    $("btn-up").title = "Subir la selección local a la raíz del servidor: " + (r.root || "—");
    $("btn-down").title = "Bajar la selección del servidor a la raíz local: " + (l.root || "—");
    for (const p of [l, r]) {
      const b = (op) => p.node.querySelector('[data-op="' + op + '"]');
      const ok = usable(p);
      p.input.disabled = !ok;
      b("up").disabled = !ok || !p.padre;
      b("home").disabled = b("refresh").disabled = !ok;
      b("mkdir").disabled = !ok || !p.root;
      b("rename").disabled = !ok || p.sel.size !== 1;
      b("delete").disabled = !ok || !p.sel.size;
    }
  }
  $("btn-up").addEventListener("click", () => transferir(panes.local, panes.remoto.root));
  $("btn-down").addEventListener("click", () => transferir(panes.remoto, panes.local.root));
  $("btn-cancel").addEventListener("click", () => act({ type: "cancelar" }));

  function ocupado(v, texto) {
    busy = v;
    $("progress").hidden = !v;
    if (v) {
      $("progress-text").textContent = texto || "Preparando la transferencia…";
      $("progress-bar").removeAttribute("value");
    }
    botones();
  }

  function onProgreso(m) {
    if (!m.p) return ocupado(true);
    const p = m.p;
    busy = true;
    $("progress").hidden = false;
    $("progress-text").textContent =
      Math.min(p.hechos + 1, p.total) + "/" + p.total + " · " + tam(p.bytes) + " de " + tam(p.bytesTotal) + " · " + p.fichero;
    $("progress-text").title = p.fichero;
    $("progress-bar").value = p.bytesTotal ? p.bytes / p.bytesTotal : p.total ? p.hechos / p.total : 0;
    botones();
  }

  // ── Menú contextual ──────────────────────────────────────
  const menuEl = $("menu");
  let menuVolver = null;
  function cerrarMenu() {
    if (menuEl.hidden) return;
    menuEl.hidden = true;
    if (menuVolver) enfocar(menuVolver);
  }
  function menu(p, it, x, y) {
    const otroPane = otro(p);
    const entradas = [];
    if (it) entradas.push([p.lado === "local" ? "Subir →" : "← Bajar", !st.conectada || busy || !otroPane.root, () => transferir(p, otroPane.root)]);
    if (it && it.e.tipo === "fichero" && p.lado === "local") entradas.push(["Abrir", false, () => activar(p, it, false)]);
    if (it && it.e.tipo === "carpeta") entradas.push(["Usar como raíz", false, () => setRoot(p, it.e.ruta)]);
    entradas.push(["Nueva carpeta", false, () => operar(p, "mkdir", it)]);
    if (it) {
      entradas.push(["Renombrar", p.sel.size !== 1, () => operar(p, "rename")]);
      entradas.push(["Borrar", false, () => operar(p, "delete")]);
    }
    entradas.push(["Refrescar", false, () => operar(p, "refresh")]);
    menuEl.replaceChildren(
      ...entradas.map(([label, off, fn]) => {
        const b = el("button", "", label);
        b.type = "button";
        b.setAttribute("role", "menuitem");
        b.disabled = off;
        b.addEventListener("click", () => { menuEl.hidden = true; fn(); });
        return b;
      })
    );
    menuVolver = p;
    menuEl.hidden = false;
    menuEl.style.left = Math.max(4, Math.min(x, window.innerWidth - menuEl.offsetWidth - 4)) + "px";
    menuEl.style.top = Math.max(4, Math.min(y, window.innerHeight - menuEl.offsetHeight - 4)) + "px";
    const first = menuEl.querySelector("button:not(:disabled)");
    if (first) first.focus();
  }
  menuEl.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const bs = [...menuEl.querySelectorAll("button:not(:disabled)")];
    const i = bs.indexOf(document.activeElement);
    bs[(i + (e.key === "ArrowDown" ? 1 : bs.length - 1)) % bs.length].focus();
    e.preventDefault();
  });
  document.addEventListener("mousedown", (e) => { if (!menuEl.contains(e.target)) menuEl.hidden = true; });
  window.addEventListener("blur", () => (menuEl.hidden = true));

  // ── Modal de preguntas (confirmar, nombre, conflicto) ────
  let resolver = null;
  let volverA = null;
  function cerrarAsk(value) {
    if (!resolver) return;
    $("ask-modal").hidden = true;
    const r = resolver;
    resolver = null;
    if (volverA && volverA.isConnected) volverA.focus();
    r(value);
  }
  function preguntar(o) {
    cerrarAsk(null);
    volverA = document.activeElement;
    $("ask-title").textContent = o.title;
    $("ask-modal").classList.toggle("alerta", !!o.alerta);
    $("ask-text").textContent = o.text;
    $("ask-list").replaceChildren(...(o.list || []).map((t) => el("li", "", t)));
    const input = $("ask-input");
    input.hidden = o.input === undefined;
    input.value = o.input || "";
    const btn = (id, label, cls) => {
      const b = el("button", "ghost-btn " + (cls || ""), label);
      b.type = "button";
      b.dataset.id = id;
      b.addEventListener("click", () => cerrarAsk(id ? { id, value: input.value } : null));
      return b;
    };
    $("ask-actions").replaceChildren(btn("", "CANCELAR"), ...o.buttons.map((b) => btn(...b)));
    $("ask-modal").hidden = false;
    if (o.input !== undefined) {
      input.focus();
      input.select();
    } else $("ask-actions").firstChild.focus();
    return new Promise((r) => (resolver = r));
  }
  $("ask-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const b = $("ask-actions").lastChild;
      cerrarAsk({ id: b.dataset.id, value: e.target.value });
      e.preventDefault();
    }
  });

  async function onConflicto(m) {
    const sesion = st.sesion;
    const r = await preguntar({
      title: "YA EXISTEN " + m.existentes.length + " FICHERO(S)",
      text: "En el destino " + m.destino + " ya están:",
      list: lista(m.existentes),
      buttons: [["omitir", "OMITIR EXISTENTES"], ["sobrescribir", "SOBRESCRIBIR", "danger"]],
    });
    if (!r || sesion !== st.sesion || busy) return;
    ocupado(true);
    act({ type: "transferir", dir: m.dir, rutas: m.rutas, destino: m.destino, siExiste: r.id });
  }

  // ── Huella SSH ───────────────────────────────────────────
  async function onHuella(m) {
    const cambiada = !!m.anterior;
    const r = await preguntar({
      title: cambiada ? "¡LA HUELLA DEL SERVIDOR HA CAMBIADO!" : "HUELLA DEL SERVIDOR",
      alerta: cambiada,
      text: cambiada
        ? m.servidor + " presenta otra huella. Puede que hayan reinstalado el servidor o que alguien esté interceptando la conexión. No aceptes sin confirmarlo con tu proveedor."
        : "Primera conexión con " + m.servidor + ". Comprueba que coincide con la que publica tu proveedor.",
      list: cambiada ? ["Aceptada antes: " + m.anterior, "Recibida ahora: " + m.huella] : [m.huella],
      buttons: [["ok", "ACEPTAR Y CONECTAR", cambiada ? "danger" : ""]],
    });
    act({ type: "huella", req: m.req, aceptar: !!r });
  }

  // ── Formulario de conexión ───────────────────────────────
  const F = {
    nombre: $("f-nombre"), host: $("f-host"), puerto: $("f-puerto"), usuario: $("f-usuario"), clave: $("f-clave"),
    cifrado: $("f-cifrado"), cert: $("f-cert"), local: $("f-local"), remota: $("f-remota"), rutaClave: $("f-rutaclave"),
  };
  const PUERTOS = { no: 21, explicito: 21, implicito: 990, sftp: 22 };
  let editando = "";
  let teniaClave = false; // La conexión editada usa clave privada: lo guardado es su frase de paso.
  let puertoTocado = false;
  let formVolver = null;

  function avisosForm() {
    const c = F.cifrado.value;
    $("f-plain").hidden = c !== "no";
    $("f-cert-wrap").hidden = c === "no" || c === "sftp";
    $("f-key-wrap").hidden = c !== "sftp";
    $("f-clave-label").textContent = c === "sftp" && F.rutaClave.value.trim() ? "Frase de paso de la clave (si tiene)" : "Contraseña";
    $("f-cert-warn").hidden = !F.cert.checked;
    const usaClave = c === "sftp" && !!F.rutaClave.value.trim();
    F.clave.placeholder = !editando ? "" : usaClave === teniaClave ? "sin cambios" : "vacía si no la escribes";
  }
  function mensajeForm(text, error) {
    $("f-msg").textContent = text;
    $("f-msg").classList.toggle("error", !!error);
  }
  function abrirForm(c) {
    formVolver = document.activeElement;
    editando = c ? c.id : "";
    $("form-title").textContent = c ? "EDITAR CONEXIÓN" : "NUEVA CONEXIÓN";
    F.nombre.value = c ? c.nombre : "";
    F.host.value = c ? c.host : "";
    F.puerto.value = c ? c.puerto : 21;
    F.usuario.value = c ? c.usuario : "";
    F.clave.value = "";
    teniaClave = !!(c && c.cifrado === "sftp" && c.rutaClave);
    F.cifrado.value = c ? c.cifrado : "explicito";
    F.cert.checked = !!(c && c.certInvalido);
    F.rutaClave.value = (c && c.rutaClave) || "";
    F.local.value = c ? c.rutaLocal : st.rutaDefecto;
    F.remota.value = c ? c.rutaRemota : "/";
    puertoTocado = !!c && c.puerto !== PUERTOS[c.cifrado];
    mensajeForm("");
    avisosForm();
    $("form-modal").hidden = false;
    F.nombre.focus();
  }
  function cerrarForm() {
    if ($("form-modal").hidden) return;
    F.clave.value = "";
    $("form-modal").hidden = true;
    act({ type: "cerrarFormulario" });
    if (formVolver) formVolver.focus();
  }
  const CORTE = "Hay una transferencia en curso: si sigues, se cancela y un fichero puede quedar a medias en el servidor.";
  async function puedeCortar() {
    return !busy || !!(await preguntar({ title: "TRANSFERENCIA EN CURSO", text: CORTE, buttons: [["ok", "SEGUIR", "danger"]] }));
  }

  async function enviarForm(type) {
    const conn = {
      nombre: F.nombre.value.trim(), host: F.host.value.trim(), puerto: Number(F.puerto.value), usuario: F.usuario.value,
      cifrado: F.cifrado.value, certInvalido: F.cert.checked && !$("f-cert-wrap").hidden,
      rutaLocal: F.local.value.trim() ? F.local.value : "", rutaRemota: F.remota.value.trim() ? F.remota.value : "/",
    };
    if (editando) conn.id = editando;
    if (conn.cifrado === "sftp" && F.rutaClave.value.trim()) conn.rutaClave = F.rutaClave.value;
    if (!conn.nombre || !conn.host) return mensajeForm("Faltan el nombre y el servidor.", true);
    if (type === "guardar" && !(await puedeCortar())) return;
    mensajeForm(type === "probar" ? "Probando…" : "Guardando…");
    const action = { type, conn };
    if (F.clave.value) action.clave = F.clave.value;
    act(action);
  }
  F.puerto.addEventListener("input", () => (puertoTocado = true));
  F.cifrado.addEventListener("change", () => {
    if (!puertoTocado) F.puerto.value = PUERTOS[F.cifrado.value];
    avisosForm();
  });
  F.cert.addEventListener("change", avisosForm);
  F.rutaClave.addEventListener("input", avisosForm);
  $("f-key-browse").addEventListener("click", () => act({ type: "examinar", que: "clave" }));
  $("form").addEventListener("submit", (e) => { e.preventDefault(); enviarForm("guardar"); });
  $("f-test").addEventListener("click", () => enviarForm("probar"));
  $("f-cancel").addEventListener("click", cerrarForm);
  $("f-browse").addEventListener("click", () => act({ type: "examinar", que: "carpeta" }));

  document.addEventListener("keydown", (e) => {
    const modal = !$("ask-modal").hidden ? $("ask-modal") : !$("form-modal").hidden ? $("form-modal") : null;
    if (e.key === "Escape") {
      if (!menuEl.hidden) cerrarMenu();
      else if (!$("ask-modal").hidden) cerrarAsk(null);
      else cerrarForm();
    } else if (e.key === "Tab" && modal) {
      // El foco no sale del diálogo.
      const f = [...modal.querySelectorAll("input, select, button")].filter((n) => !n.disabled && n.offsetParent);
      const i = f.indexOf(document.activeElement);
      f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
      e.preventDefault();
    }
  });

  // ── Barra superior ───────────────────────────────────────
  $("conn").addEventListener("change", async () => {
    const id = $("conn").value;
    if (await puedeCortar()) act({ type: "elegir", id });
    else $("conn").value = st.activa;
  });
  $("btn-connect").addEventListener("click", async () => {
    if (!st.conectada && !st.conectando) return act({ type: "conectar", id: st.activa });
    if (await puedeCortar()) act({ type: "desconectar" });
  });
  $("btn-new").addEventListener("click", () => abrirForm(null));
  $("btn-edit").addEventListener("click", () => conn() && abrirForm(conn()));
  $("btn-del").addEventListener("click", async () => {
    const c = conn();
    if (!c) return;
    const r = await preguntar({ title: "BORRAR CONEXIÓN", text: "Se borrará «" + c.nombre + "» y su contraseña guardada. Los ficheros no se tocan." + (busy ? " " + CORTE : ""), buttons: [["ok", "BORRAR", "danger"]] });
    if (r) act({ type: "borrarConexion", id: c.id });
  });

  let avisoTimer = 0;
  function aviso(text, error) {
    const n = $("notice");
    clearTimeout(avisoTimer);
    n.textContent = text;
    n.classList.toggle("error", !!error);
    n.hidden = false;
    if (!error) avisoTimer = setTimeout(() => (n.hidden = true), 5000);
  }
  $("notice").addEventListener("click", () => ($("notice").hidden = true));

  const PROTOCOLO = { no: "FTP", explicito: "FTPS", implicito: "FTPS", sftp: "SFTP" };

  function onState(m) {
    const antes = st;
    const prevConn = antes.conexiones.find((c) => c.id === antes.activa);
    st = m;
    const sel = $("conn");
    sel.replaceChildren(
      ...(m.conexiones.length
        ? m.conexiones.map((c) => {
            const o = el("option", "", c.nombre + " · " + PROTOCOLO[c.cifrado]);
            o.value = c.id;
            return o;
          })
        : [el("option", "", "Sin conexiones: pulsa NUEVA")])
    );
    sel.disabled = !m.conexiones.length;
    if (m.conexiones.length) sel.value = m.activa;
    $("btn-connect").textContent = m.conectada ? "DESCONECTAR" : m.conectando ? "CANCELAR" : "CONECTAR";
    $("btn-connect").disabled = !m.activa;
    $("btn-edit").disabled = $("btn-del").disabled = !m.activa;
    const abierta = m.conexiones.find((c) => c.id === m.conectada);
    $("status").textContent = m.conectada ? "CONECTADO" + (abierta ? " · " + PROTOCOLO[abierta.cifrado] : "") : m.conectando ? "CONECTANDO…" : "DESCONECTADO";
    $("status").className = "hud-status" + (m.conectada ? " ok" : m.conectando ? " busy" : "");

    if (antes.sesion !== m.sesion) {
      reset(panes.remoto);
      cerrarAsk(null);
      menuEl.hidden = true;
    } else render(panes.remoto);
    const c = conn();
    const cambioLocal = !listo || antes.activa !== m.activa || (prevConn && c && prevConn.rutaLocal !== c.rutaLocal);
    listo = true;
    if (cambioLocal) setRoot(panes.local, inicio(panes.local));
    else botones();
  }

  window.addEventListener("message", (event) => {
    const m = event.data;
    if (!m) return;
    switch (m.type) {
      case "state": onState(m); break;
      case "listado": onListado(m); break;
      case "guardada": cerrarForm(); break;
      case "formulario": if (!$("form-modal").hidden) mensajeForm(m.text, m.error); break;
      case "carpeta": F.local.value = m.ruta; break;
      case "clave": F.rutaClave.value = m.ruta; avisosForm(); break;
      case "huella": onHuella(m); break;
      case "progreso": onProgreso(m); break;
      case "conflicto": onConflicto(m); break;
      case "fin": {
        ocupado(false);
        if (m.destino) refrescar(panes[m.dir === "subir" ? "remoto" : "local"], m.destino);
        break;
      }
      case "cambio": refrescar(panes[m.lado], m.dir); break;
      case "notice": aviso(m.text, m.error); break;
    }
  });

  render(panes.local);
  render(panes.remoto);
  if (api) api.postMessage({ type: "ready" });
})();
