window.WMS = window.WMS || {};

WMS.racks2d = (function () {
  let config = { grid_cols: 14, grid_rows: 10, start_x: 0, start_y: 0 };
  let racks = [];
  let allProducts = [];
  let selectedRackId = null;
  let selectedCell = null; // { module: 1, level: 1 }
  let occFilter = "todos"; // 'todos' | 'ocupados' | 'vacios'
  let assigningSlot = null; // 1 | 2 | null
  let assignSearch = "";
  let setStartMode = false;
  let currentSubView = "matrix"; // 'matrix' | 'floorplan'

  /* -----------------------------------------------------------------------
   * 1. RENDERIZADOR DEL PLANO DE PLANTA 2D (usado en Planta, Picking y Gemelo Digital)
   * ----------------------------------------------------------------------- */
  function renderMapInto(containerEl, opts = {}) {
    const { interactive = true, routeStops = null } = opts;
    if (!containerEl) return;

    const cols = config.grid_cols || 14;
    const rows = config.grid_rows || 10;

    containerEl.innerHTML = "";
    containerEl.style.gridTemplateColumns = `repeat(${cols}, minmax(32px, 1fr))`;
    containerEl.style.gridTemplateRows = `repeat(${rows}, 38px)`;

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const cell = document.createElement("div");
        cell.className = "grid-cell";
        cell.style.gridColumn = `${x + 1}`;
        cell.style.gridRow = `${y + 1}`;
        cell.dataset.x = x;
        cell.dataset.y = y;

        if (x === config.start_x && y === config.start_y) {
          cell.classList.add("start-cell");
          cell.textContent = "INICIO";
          cell.title = "Punto de Inicio / Despacho";
        } else {
          cell.textContent = `${x},${y}`;
        }

        if (interactive) {
          cell.addEventListener("click", () => handleEmptyCellClick(x, y));
        }
        containerEl.appendChild(cell);
      }
    }

    for (const r of racks) {
      const el = document.createElement("div");
      el.className = "rack-block";
      if (interactive && r.id === selectedRackId) el.classList.add("selected");
      el.style.gridColumn = `${r.x + 1} / span ${r.width}`;
      el.style.gridRow = `${r.y + 1} / span ${r.height}`;
      el.style.background = r.color || r.commercial_color || "#3b82f6";
      el.title = `${r.code} (${r.aisle || "General"})${r.commercial_name ? ` · ${r.commercial_name}` : ""} · ${r.product_count} productos`;
      el.innerHTML = `
        <span class="rack-block-code">${WMS.escapeHtml(r.code)}</span>
        <span class="rack-block-sub">${r.product_count || 0} prod · ${WMS.escapeHtml(r.commercial_code || r.aisle || `${r.levels}N`)}</span>
      `;
      if (interactive) {
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          selectRack(r.id);
          switchSubView("matrix");
        });
      }
      containerEl.appendChild(el);
    }

    if (routeStops && routeStops.length > 0) {
      const svgNS = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNS, "svg");
      svg.setAttribute("class", "route-svg-overlay");
      svg.setAttribute("viewBox", `0 0 ${cols * 100} ${rows * 100}`);
      svg.setAttribute("preserveAspectRatio", "none");

      const points = [];
      const sx = (config.start_x + 0.5) * 100;
      const sy = (config.start_y + 0.5) * 100;
      points.push({ x: sx, y: sy, label: "S" });

      for (const stop of routeStops) {
        points.push({
          x: (stop.x + stop.width / 2) * 100,
          y: (stop.y + stop.height / 2) * 100,
          label: String(stop.step),
        });
      }
      points.push({ x: sx, y: sy, label: "" });

      const polyline = document.createElementNS(svgNS, "polyline");
      polyline.setAttribute("points", points.map((p) => `${p.x},${p.y}`).join(" "));
      polyline.setAttribute("fill", "none");
      polyline.setAttribute("stroke", "#facc15");
      polyline.setAttribute("stroke-width", "12");
      polyline.setAttribute("stroke-linecap", "round");
      polyline.setAttribute("stroke-linejoin", "round");
      polyline.setAttribute("stroke-dasharray", "22 14");
      svg.appendChild(polyline);

      for (let i = 1; i < points.length - 1; i++) {
        const p = points[i];
        const circle = document.createElementNS(svgNS, "circle");
        circle.setAttribute("cx", p.x);
        circle.setAttribute("cy", p.y);
        circle.setAttribute("r", "34");
        circle.setAttribute("fill", "#facc15");
        circle.setAttribute("stroke", "#0f172a");
        circle.setAttribute("stroke-width", "8");
        svg.appendChild(circle);

        const text = document.createElementNS(svgNS, "text");
        text.setAttribute("x", p.x);
        text.setAttribute("y", p.y + 13);
        text.setAttribute("text-anchor", "middle");
        text.setAttribute("fill", "#0f172a");
        text.setAttribute("font-size", "38");
        text.setAttribute("font-weight", "800");
        text.textContent = p.label;
        svg.appendChild(text);
      }

      containerEl.appendChild(svg);
    }
  }

  /* -----------------------------------------------------------------------
   * 2. HUB SELECTOR DE RACKS (ESTILO INVENTARIO ADN)
   * ----------------------------------------------------------------------- */
  function renderRackHub() {
    const listEl = document.getElementById("adn-rack-hub-list");
    const countEl = document.getElementById("adn-racks-count");
    if (!listEl) return;

    const q = (document.getElementById("adn-rack-search")?.value || "").trim().toLowerCase();
    const filtered = racks.filter((r) => {
      if (!q) return true;
      return (
        (r.code || "").toLowerCase().includes(q) ||
        (r.name || "").toLowerCase().includes(q) ||
        (r.aisle || "").toLowerCase().includes(q) ||
        (r.commercial_name || "").toLowerCase().includes(q)
      );
    });

    if (countEl) countEl.textContent = String(filtered.length);

    if (!filtered.length) {
      listEl.innerHTML =
        '<p class="empty-state">No hay racks que coincidan. Crea uno con "+ Nuevo Rack" o carga Datos Demo.</p>';
      return;
    }

    // Agrupar por Pasillo / Zona
    const groups = {};
    for (const r of filtered) {
      const key = r.aisle || "General";
      groups[key] = groups[key] || [];
      groups[key].push(r);
    }

    listEl.innerHTML = Object.entries(groups)
      .map(([aisle, list]) => {
        const cards = list
          .map((r) => {
            const mods = Math.max(1, r.width || 1);
            const lvls = Math.max(1, r.levels || 1);
            const slots = Math.max(1, r.slots_per_level || 2);
            const totalSlots = mods * lvls * slots;
            const isSel = r.id === selectedRackId ? "selected" : "";
            const dotColor = r.color || r.commercial_color || "#3b82f6";
            const comBadge = r.commercial_code
              ? `<span class="adn-mini-tag" style="border-color:${WMS.escapeHtml(dotColor)}">${WMS.escapeHtml(r.commercial_code)}</span>`
              : "";
            return `
              <button type="button" class="adn-hub-item ${isSel}" data-hub-rack-id="${r.id}">
                <div class="adn-hub-item-top">
                  <span class="adn-hub-code">
                    <i class="com-dot" style="background:${WMS.escapeHtml(dotColor)}"></i>
                    ${WMS.escapeHtml(r.code)}
                  </span>
                  <span class="adn-hub-occ">${r.product_count || 0}/${totalSlots}</span>
                </div>
                <div class="adn-hub-item-sub">
                  <span>${mods}M × ${lvls}N · ${slots}E</span>
                  ${comBadge}
                </div>
              </button>
            `;
          })
          .join("");

        return `
          <div class="adn-hub-group">
            <div class="adn-hub-group-title">${WMS.escapeHtml(aisle)}</div>
            ${cards}
          </div>
        `;
      })
      .join("");
  }

  /* -----------------------------------------------------------------------
   * 3. MATRIZ DE ELEVACIÓN 2D (NIVELES × MÓDULOS × ESTIBAS E1/E2 - ESTILO ADN)
   * ----------------------------------------------------------------------- */
  function renderElevationMatrix() {
    const emptyEl = document.getElementById("adn-elevation-empty");
    const workspaceEl = document.getElementById("adn-elevation-workspace");
    const gridEl = document.getElementById("adn-elevation-grid");
    if (!gridEl) return;

    const rack = racks.find((r) => r.id === selectedRackId);
    if (!rack) {
      emptyEl.classList.remove("hidden");
      workspaceEl.classList.add("hidden");
      return;
    }

    emptyEl.classList.add("hidden");
    workspaceEl.classList.remove("hidden");

    const mods = Math.max(1, rack.width || 3);
    const lvls = Math.max(1, rack.levels || 3);
    const slotsPerCell = Math.max(2, rack.slots_per_level || 2);
    const prods = rack.products || [];

    document.getElementById("adn-elev-title").textContent = `${rack.code} · ${rack.name}`;
    document.getElementById("adn-elev-dims").textContent = `${mods} Mód × ${lvls} Niv · ${slotsPerCell} Estibas`;
    document.getElementById("adn-elev-com").innerHTML = WMS.commercials
      ? WMS.commercials.badgeHtml(rack.commercial_name, rack.commercial_color)
      : "";

    // Indexar productos por (módulo, nivel, slot)
    const cellMap = {};
    for (const p of prods) {
      const m = Math.max(1, Math.min(mods, p.rack_module || 1));
      const n = Math.max(1, Math.min(lvls, p.rack_level || 1));
      const s = Math.max(1, p.rack_slot || 1);
      const key = `${m}-${n}`;
      cellMap[key] = cellMap[key] || {};
      cellMap[key][s] = p;
    }

    const occupiedCells = Object.keys(cellMap).length;
    document.getElementById("adn-elev-stats").textContent =
      `Ocupación: ${occupiedCells}/${mods * lvls} celdas · ${prods.length} productos (${rack.total_stock || 0} uds)`;

    // Niveles de arriba hacia abajo (ej. N3, N2, N1) como en InvertarioADN
    const rowsHtml = [];
    for (let lvl = lvls; lvl >= 1; lvl--) {
      const cellsHtml = [];
      for (let mod = 1; mod <= mods; mod++) {
        const slotItems = cellMap[`${mod}-${lvl}`] || {};
        const hasItems = Object.keys(slotItems).length > 0;
        const dimmed =
          (occFilter === "ocupados" && !hasItems) || (occFilter === "vacios" && hasItems);
        const isSel = selectedCell && selectedCell.module === mod && selectedCell.level === lvl;

        const e1 = slotItems[1];
        const e2 = slotItems[2];

        cellsHtml.push(`
          <button type="button"
                  class="adn-cell ${hasItems ? "occupied" : ""} ${isSel ? "selected" : ""} ${dimmed ? "dimmed" : ""}"
                  data-cell-mod="${mod}" data-cell-lvl="${lvl}"
                  title="Módulo M${String(mod).padStart(2, "0")} · Nivel N${lvl}">
            <div class="adn-cell-head">
              <span class="adn-cell-code">M${String(mod).padStart(2, "0")}</span>
              <span class="adn-cell-dot ${isSel ? "pulse" : hasItems ? "on" : ""}"></span>
            </div>
            <div class="adn-cell-slots">
              <span class="adn-slot-pill ${e1 ? "filled" : ""}" title="${e1 ? WMS.escapeHtml(e1.name) : "Estiba 1 Libre"}">
                ${e1 ? `${e1.stock}` : "E1"}
              </span>
              <span class="adn-slot-pill ${e2 ? "filled" : ""}" title="${e2 ? WMS.escapeHtml(e2.name) : "Estiba 2 Libre"}">
                ${e2 ? `${e2.stock}` : "E2"}
              </span>
            </div>
          </button>
        `);
      }

      rowsHtml.push(`
        <div class="adn-level-row">
          <div class="adn-level-tag">
            <small>NIV</small>
            <strong>N${lvl}</strong>
          </div>
          <div class="adn-cells-row">${cellsHtml.join("")}</div>
        </div>
      `);
    }

    // Pie de etiquetas de Módulos (M01, M02, ...)
    const modHeaders = [];
    for (let mod = 1; mod <= mods; mod++) {
      modHeaders.push(`<div class="adn-mod-label">M${String(mod).padStart(2, "0")}</div>`);
    }
    rowsHtml.push(`
      <div class="adn-level-row adn-mod-footer">
        <div class="adn-mod-corner">MOD</div>
        <div class="adn-cells-row">${modHeaders.join("")}</div>
      </div>
    `);

    gridEl.innerHTML = rowsHtml.join("");
    renderBottomDock(rack, cellMap);
  }

  /* -----------------------------------------------------------------------
   * 4. DOCK INFERIOR: TARJETAS SLOT 1 (ESTIBA 1) Y SLOT 2 (ESTIBA 2)
   * ----------------------------------------------------------------------- */
  function renderBottomDock(rack, cellMap) {
    const emptyEl = document.getElementById("adn-dock-empty");
    const activeEl = document.getElementById("adn-dock-active");
    const slotsEl = document.getElementById("adn-dock-slots");

    if (!selectedCell) {
      emptyEl.classList.remove("hidden");
      activeEl.classList.add("hidden");
      return;
    }

    emptyEl.classList.add("hidden");
    activeEl.classList.remove("hidden");

    const { module: mod, level: lvl } = selectedCell;
    const posCode = `${rack.code}-M${String(mod).padStart(2, "0")}-N${lvl}`;
    document.getElementById("adn-dock-pos-badge").textContent = posCode;
    document.getElementById("adn-dock-pos-desc").textContent =
      `Módulo ${mod} · Nivel ${lvl} · 2 Estibas disponibles (E1 / E2)`;

    const slotItems = cellMap[`${mod}-${lvl}`] || {};

    slotsEl.innerHTML = [1, 2]
      .map((slotNum) => {
        const prod = slotItems[slotNum];
        const isAssigning = assigningSlot === slotNum;

        if (prod) {
          return `
            <div class="adn-dock-card occupied">
              <div class="adn-dock-card-head">
                <span class="adn-dock-slot-name">Slot ${slotNum} (Estiba ${slotNum})</span>
                <span class="pill pill-success">${prod.stock} uds</span>
              </div>
              <div class="adn-dock-prod-row">
                <div class="adn-dock-prod-info">
                  <strong>${WMS.escapeHtml(prod.name)}</strong>
                  <span class="code-chip">${WMS.escapeHtml(prod.barcode)}</span>
                </div>
                <button type="button" class="btn btn-danger btn-sm" data-release-prod="${prod.id}" title="Liberar estiba">
                  🗑️ Liberar
                </button>
              </div>
            </div>
          `;
        }

        if (isAssigning) {
          const q = assignSearch.trim().toLowerCase();
          const candidates = allProducts
            .filter((p) => {
              if (!q) return true;
              return (
                (p.name || "").toLowerCase().includes(q) ||
                (p.barcode || "").toLowerCase().includes(q) ||
                (p.sku || "").toLowerCase().includes(q)
              );
            })
            .slice(0, 6);

          const candHtml = candidates.length
            ? candidates
                .map(
                  (p) => `
                  <button type="button" class="adn-quick-pick-item" data-quick-assign-prod="${p.id}" data-quick-assign-slot="${slotNum}">
                    <span>
                      <strong>${WMS.escapeHtml(p.name)}</strong>
                      <small>${WMS.escapeHtml(p.barcode)}${p.rack_code ? ` · en ${WMS.escapeHtml(p.rack_code)}` : " · Sin rack"}</small>
                    </span>
                    <span class="pill pill-info">+ Ubicar</span>
                  </button>
                `
                )
                .join("")
            : '<p class="helper-text">No hay productos en inventario que coincidan.</p>';

          return `
            <div class="adn-dock-card assigning">
              <div class="adn-dock-card-head">
                <span class="adn-dock-slot-name">Asignar en Estiba ${slotNum}</span>
                <button type="button" class="btn btn-ghost btn-sm" data-cancel-assign="1">✕</button>
              </div>
              <input type="search" class="adn-quick-search" id="adn-quick-search-input"
                     value="${WMS.escapeHtml(assignSearch)}"
                     placeholder="Buscar producto por nombre o código..." />
              <div class="adn-quick-pick-list">${candHtml}</div>
            </div>
          `;
        }

        return `
          <div class="adn-dock-card empty">
            <div class="adn-dock-card-head">
              <span class="adn-dock-slot-name">Slot ${slotNum} (Estiba ${slotNum})</span>
              <span class="pill pill-warning">Libre</span>
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-open-assign-slot="${slotNum}">
              + Asignar producto aquí
            </button>
          </div>
        `;
      })
      .join("");

    if (assigningSlot !== null) {
      const inp = document.getElementById("adn-quick-search-input");
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    }
  }

  /* -----------------------------------------------------------------------
   * 5. INTERACCIONES Y MODAL DE RACK
   * ----------------------------------------------------------------------- */
  function switchSubView(view) {
    currentSubView = view;
    document.getElementById("bodega-view-matrix").classList.toggle("hidden", view !== "matrix");
    document.getElementById("bodega-view-floorplan").classList.toggle("hidden", view !== "floorplan");
    document.getElementById("btn-view-matrix").classList.toggle("active", view === "matrix");
    document.getElementById("btn-view-floorplan").classList.toggle("active", view === "floorplan");
    if (view === "floorplan") {
      renderMainMap();
    }
  }

  async function handleEmptyCellClick(x, y) {
    if (setStartMode) {
      const { ok, data } = await WMS.api("/api/warehouse/config", {
        method: "PUT",
        body: { start_x: x, start_y: y },
      });
      setStartMode = false;
      document.getElementById("btn-set-start-mode").classList.remove("btn-success");
      if (ok) {
        config = data.config;
        WMS.toast(`Punto de inicio movido a (${x}, ${y})`, "success");
        renderMainMap();
      }
      return;
    }
    openRackDialog({ x, y });
  }

  function openRackDialog(prefill = {}) {
    const dialog = document.getElementById("rack-dialog");
    const isEdit = Boolean(prefill.id);
    document.getElementById("rack-dialog-title").textContent = isEdit
      ? `Editar Rack ${prefill.code}`
      : "Nuevo Rack 2D";

    document.getElementById("rack-id").value = prefill.id || "";
    document.getElementById("rack-code").value = prefill.code || `R-${racks.length + 1}`;
    document.getElementById("rack-aisle").value = prefill.aisle || "Pasillo A";
    document.getElementById("rack-name").value = prefill.name || "";
    document.getElementById("rack-x").value = prefill.x ?? 1;
    document.getElementById("rack-y").value = prefill.y ?? 1;
    document.getElementById("rack-width").value = prefill.width ?? 3;
    document.getElementById("rack-height").value = prefill.height ?? 1;
    document.getElementById("rack-levels").value = prefill.levels ?? 3;
    document.getElementById("rack-slots").value = prefill.slots_per_level ?? 2;
    const defaultCom = prefill.commercial_id ?? (WMS.commercials ? WMS.commercials.getSelectedId() : "");
    document.getElementById("rack-commercial").value = defaultCom || "";
    document.getElementById("rack-color").value = prefill.color || "#3b82f6";

    dialog.showModal();
  }

  function selectRack(rackId) {
    selectedRackId = rackId;
    selectedCell = { module: 1, level: 1 };
    assigningSlot = null;
    assignSearch = "";
    renderRackHub();
    renderElevationMatrix();
    renderMainMap();
  }

  function syncProductSelector(products) {
    allProducts = products || [];
    if (selectedRackId) {
      renderElevationMatrix();
    }
  }

  function renderMainMap() {
    const container = document.getElementById("warehouse-grid-2d");
    renderMapInto(container, { interactive: true });
  }

  async function loadWarehouse() {
    const comId = WMS.commercials ? WMS.commercials.getSelectedId() : "";
    const qs = comId ? `?commercial_id=${encodeURIComponent(comId)}` : "";
    const { ok, data } = await WMS.api(`/api/warehouse${qs}`);
    if (!ok) return;
    config = data.config;
    racks = data.racks || [];

    if (selectedRackId && !racks.some((r) => r.id === selectedRackId)) {
      selectedRackId = null;
      selectedCell = null;
    }
    if (!selectedRackId && racks.length > 0) {
      selectedRackId = racks[0].id;
      selectedCell = { module: 1, level: 1 };
    }

    renderRackHub();
    renderElevationMatrix();
    renderMainMap();
    if (WMS.inventory) WMS.inventory.populateRackSelect(racks);
    if (WMS.digitalTwin) WMS.digitalTwin.syncRackSelects(racks);
  }

  function bindEvents() {
    const dialog = document.getElementById("rack-dialog");

    document.getElementById("btn-view-matrix").addEventListener("click", () => switchSubView("matrix"));
    document.getElementById("btn-view-floorplan").addEventListener("click", () => switchSubView("floorplan"));

    document.getElementById("btn-open-new-rack").addEventListener("click", () => openRackDialog({}));
    document.getElementById("btn-cancel-rack-dialog").addEventListener("click", () => dialog.close());

    document.getElementById("adn-rack-search").addEventListener("input", () => renderRackHub());

    document.getElementById("adn-rack-hub-list").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-hub-rack-id]");
      if (!btn) return;
      selectRack(parseInt(btn.dataset.hubRackId, 10));
    });

    // Filtros de ocupación (Todos | Con Stock | Vacíos)
    document.querySelectorAll("button[data-occ-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        occFilter = btn.dataset.occFilter;
        document.querySelectorAll("button[data-occ-filter]").forEach((b) => {
          b.classList.toggle("active", b === btn);
        });
        renderElevationMatrix();
      });
    });

    // Clic en celda (Módulo, Nivel) de la matriz 2D
    document.getElementById("adn-elevation-grid").addEventListener("click", (e) => {
      const cell = e.target.closest("button[data-cell-mod]");
      if (!cell) return;
      selectedCell = {
        module: parseInt(cell.dataset.cellMod, 10),
        level: parseInt(cell.dataset.cellLvl, 10),
      };
      assigningSlot = null;
      assignSearch = "";
      renderElevationMatrix();
    });

    // Acciones del Dock Inferior (Asignar en E1/E2, buscar producto, liberar)
    document.getElementById("adn-dock-slots").addEventListener("click", async (e) => {
      const openBtn = e.target.closest("button[data-open-assign-slot]");
      if (openBtn) {
        assigningSlot = parseInt(openBtn.dataset.openAssignSlot, 10);
        assignSearch = "";
        renderElevationMatrix();
        return;
      }

      if (e.target.closest("button[data-cancel-assign]")) {
        assigningSlot = null;
        assignSearch = "";
        renderElevationMatrix();
        return;
      }

      const pickBtn = e.target.closest("button[data-quick-assign-prod]");
      if (pickBtn && selectedRackId && selectedCell) {
        const prodId = parseInt(pickBtn.dataset.quickAssignProd, 10);
        const slot = parseInt(pickBtn.dataset.quickAssignSlot, 10);
        const { ok, data } = await WMS.api(`/api/products/${prodId}`, {
          method: "PUT",
          body: {
            rack_id: selectedRackId,
            rack_module: selectedCell.module,
            rack_level: selectedCell.level,
            rack_slot: slot,
          },
        });
        if (ok) {
          assigningSlot = null;
          assignSearch = "";
          WMS.toast(
            `Ubicado en ${data.product.rack_code} · M${String(selectedCell.module).padStart(2, "0")} · N${selectedCell.level} · E${slot}`,
            "success"
          );
          await WMS.refreshAll();
        } else {
          WMS.toast(data.error || "No se pudo ubicar el producto", "error");
        }
        return;
      }

      const relBtn = e.target.closest("button[data-release-prod]");
      if (relBtn) {
        const prodId = relBtn.dataset.releaseProd;
        if (!confirm("¿Liberar esta estiba? El producto seguirá en el inventario sin rack asignado.")) return;
        const { ok } = await WMS.api(`/api/products/${prodId}`, {
          method: "PUT",
          body: { rack_id: null },
        });
        if (ok) {
          WMS.toast("Estiba liberada", "info");
          await WMS.refreshAll();
        }
      }
    });

    document.getElementById("adn-dock-slots").addEventListener("input", (e) => {
      if (e.target.id === "adn-quick-search-input") {
        assignSearch = e.target.value;
        renderElevationMatrix();
      }
    });

    document.getElementById("btn-set-start-mode").addEventListener("click", (e) => {
      setStartMode = !setStartMode;
      e.currentTarget.classList.toggle("btn-success", setStartMode);
      if (setStartMode) {
        WMS.toast("Haz clic en cualquier celda libre del plano para mover el punto de inicio.", "info");
      }
    });

    document.getElementById("rack-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = document.getElementById("rack-id").value;
      const comVal = document.getElementById("rack-commercial").value;
      const payload = {
        code: document.getElementById("rack-code").value,
        aisle: document.getElementById("rack-aisle").value,
        name: document.getElementById("rack-name").value,
        x: parseInt(document.getElementById("rack-x").value, 10),
        y: parseInt(document.getElementById("rack-y").value, 10),
        width: parseInt(document.getElementById("rack-width").value, 10),
        height: parseInt(document.getElementById("rack-height").value, 10),
        levels: parseInt(document.getElementById("rack-levels").value, 10),
        slots_per_level: parseInt(document.getElementById("rack-slots").value, 10),
        commercial_id: comVal ? parseInt(comVal, 10) : null,
        color: document.getElementById("rack-color").value,
      };
      const url = id ? `/api/racks/${id}` : "/api/racks";
      const method = id ? "PUT" : "POST";
      const { ok, data } = await WMS.api(url, { method, body: payload });
      if (ok) {
        dialog.close();
        selectedRackId = data.rack.id;
        selectedCell = { module: 1, level: 1 };
        WMS.toast(id ? "Rack actualizado" : `Rack ${data.rack.code} creado`, "success");
        await WMS.refreshAll();
      } else {
        WMS.toast(data.error || "Error guardando rack", "error");
      }
    });

    document.getElementById("btn-edit-selected-rack").addEventListener("click", () => {
      const rack = racks.find((r) => r.id === selectedRackId);
      if (rack) openRackDialog(rack);
    });

    document.getElementById("btn-delete-selected-rack").addEventListener("click", async () => {
      const rack = racks.find((r) => r.id === selectedRackId);
      if (!rack) return;
      if (!confirm(`¿Eliminar el rack ${rack.code}? Los productos quedarán sin ubicación.`)) return;
      const { ok } = await WMS.api(`/api/racks/${rack.id}`, { method: "DELETE" });
      if (ok) {
        selectedRackId = null;
        selectedCell = null;
        WMS.toast(`Rack ${rack.code} eliminado`, "info");
        await WMS.refreshAll();
      }
    });
  }

  return {
    bindEvents,
    loadWarehouse,
    renderMapInto,
    syncProductSelector,
    getRacks: () => racks,
  };
})();
