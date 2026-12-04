window.WMS = window.WMS || {};

WMS.racks2d = (function () {
  let config = { grid_cols: 14, grid_rows: 10, start_x: 0, start_y: 0 };
  let racks = [];
  let selectedRackId = null;
  let setStartMode = false;

  function renderMapInto(containerEl, opts = {}) {
    const { interactive = true, routeStops = null } = opts;
    if (!containerEl) return;

    const cols = config.grid_cols || 14;
    const rows = config.grid_rows || 10;

    containerEl.innerHTML = "";
    containerEl.style.gridTemplateColumns = `repeat(${cols}, minmax(32px, 1fr))`;
    containerEl.style.gridTemplateRows = `repeat(${rows}, 38px)`;

    // Celdas base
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

    // Racks 2D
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
        });
      }
      containerEl.appendChild(el);
    }

    // Superposición SVG del recorrido de picking optimizado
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
      // Regreso al despacho
      points.push({ x: sx, y: sy, label: "" });

      const polyline = document.createElementNS(svgNS, "polyline");
      polyline.setAttribute(
        "points",
        points.map((p) => `${p.x},${p.y}`).join(" ")
      );
      polyline.setAttribute("fill", "none");
      polyline.setAttribute("stroke", "#facc15");
      polyline.setAttribute("stroke-width", "12");
      polyline.setAttribute("stroke-linecap", "round");
      polyline.setAttribute("stroke-linejoin", "round");
      polyline.setAttribute("stroke-dasharray", "22 14");
      svg.appendChild(polyline);

      // Marcadores numerados en cada parada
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
    renderMainMap();
    renderInspector();
  }

  function renderInspector() {
    const emptyEl = document.getElementById("inspector-empty");
    const contentEl = document.getElementById("inspector-content");
    const titleEl = document.getElementById("inspector-title");
    const rack = racks.find((r) => r.id === selectedRackId);

    if (!rack) {
      titleEl.textContent = "Inspector de Rack";
      emptyEl.classList.remove("hidden");
      contentEl.classList.add("hidden");
      return;
    }

    titleEl.textContent = `Rack ${rack.code}`;
    emptyEl.classList.add("hidden");
    contentEl.classList.remove("hidden");

    document.getElementById("inspector-meta").innerHTML = `
      <div><strong>Pasillo:</strong> ${WMS.escapeHtml(rack.aisle || "General")}</div>
      <div><strong>Coords 2D:</strong> (${rack.x}, ${rack.y})</div>
      <div><strong>Capacidad:</strong> ${rack.levels} Niv. × ${rack.slots_per_level} Pos.</div>
      <div><strong>Comercial:</strong> ${WMS.escapeHtml(rack.commercial_name || "General")}</div>
    `;

    document.getElementById("assign-level").max = rack.levels;
    document.getElementById("assign-slot").max = rack.slots_per_level;

    const prods = rack.products || [];

    // Renderizar matriz visual de posiciones (ej. 2 posiciones por nivel: Pos 1 / Lado A y Pos 2 / Lado B)
    const matrixEl = document.getElementById("inspector-slots-matrix");
    if (matrixEl) {
      const slotMap = {};
      for (const p of prods) {
        const key = `${p.rack_level}-${p.rack_slot}`;
        slotMap[key] = slotMap[key] || [];
        slotMap[key].push(p);
      }
      const rowsHtml = [];
      for (let lvl = rack.levels; lvl >= 1; lvl--) {
        const slotsHtml = [];
        for (let sl = 1; sl <= rack.slots_per_level; sl++) {
          const items = slotMap[`${lvl}-${sl}`] || [];
          const occupied = items.length > 0;
          const sideLabel = rack.slots_per_level === 2 ? (sl === 1 ? "Pos 1 (A)" : "Pos 2 (B)") : `Pos ${sl}`;
          const prodLabel = occupied
            ? items.map((x) => x.name).join(", ")
            : "Libre";
          slotsHtml.push(`
            <button type="button" class="rack-slot-card ${occupied ? "occupied" : ""}"
                    data-pick-level="${lvl}" data-pick-slot="${sl}"
                    title="Nivel ${lvl} · ${sideLabel}: ${WMS.escapeHtml(prodLabel)}">
              <span class="rack-slot-title">${sideLabel}</span>
              <span class="rack-slot-prod">${WMS.escapeHtml(prodLabel)}</span>
            </button>
          `);
        }
        rowsHtml.push(`
          <div class="rack-level-row">
            <div class="rack-level-label">N${lvl}</div>
            ${slotsHtml.join("")}
          </div>
        `);
      }
      matrixEl.innerHTML = rowsHtml.join("");
    }

    const listEl = document.getElementById("inspector-products-list");
    if (!prods.length) {
      listEl.innerHTML = '<li class="empty-state">Este rack aún no tiene productos asignados.</li>';
    } else {
      listEl.innerHTML = prods
        .map(
          (p) => `
          <li>
            <div>
              <strong>${WMS.escapeHtml(p.name)}</strong><br/>
              <span class="code-chip">${WMS.escapeHtml(p.barcode)}</span>
              <small>Nivel ${p.rack_level} · Pos ${p.rack_slot} · Stock ${p.stock}</small>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" data-unassign-id="${p.id}" title="Quitar del rack">✕</button>
          </li>
        `
        )
        .join("");
    }
  }

  function syncProductSelector(products) {
    const select = document.getElementById("assign-product-select");
    if (!select) return;
    if (!products.length) {
      select.innerHTML = '<option value="">No hay productos en inventario</option>';
      return;
    }
    select.innerHTML = products
      .map(
        (p) =>
          `<option value="${p.id}">${WMS.escapeHtml(p.name)} (${WMS.escapeHtml(p.barcode)})${
            p.rack_code ? ` [${WMS.escapeHtml(p.rack_code)}]` : " [Sin rack]"
          }</option>`
      )
      .join("");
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
    renderMainMap();
    renderInspector();
    if (WMS.inventory) WMS.inventory.populateRackSelect(racks);
    if (WMS.digitalTwin) WMS.digitalTwin.syncRackSelects(racks);
  }

  function bindEvents() {
    const dialog = document.getElementById("rack-dialog");

    document.getElementById("btn-open-new-rack").addEventListener("click", () => {
      openRackDialog({});
    });

    document.getElementById("btn-cancel-rack-dialog").addEventListener("click", () => {
      dialog.close();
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
        WMS.toast(id ? "Rack actualizado" : `Rack ${data.rack.code} creado en el mapa 2D`, "success");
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
        WMS.toast(`Rack ${rack.code} eliminado`, "info");
        await WMS.refreshAll();
      }
    });

    document.getElementById("assign-product-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!selectedRackId) return;
      const prodId = document.getElementById("assign-product-select").value;
      if (!prodId) return;
      const rack_level = parseInt(document.getElementById("assign-level").value, 10) || 1;
      const rack_slot = parseInt(document.getElementById("assign-slot").value, 10) || 1;
      const { ok, data } = await WMS.api(`/api/products/${prodId}`, {
        method: "PUT",
        body: { rack_id: selectedRackId, rack_level, rack_slot },
      });
      if (ok) {
        WMS.toast(`Producto ubicado en ${data.product.rack_code} (N${rack_level}·P${rack_slot})`, "success");
        await WMS.refreshAll();
      } else {
        WMS.toast(data.error || "No se pudo asignar el producto", "error");
      }
    });

    document.getElementById("inspector-slots-matrix").addEventListener("click", (e) => {
      const card = e.target.closest("button[data-pick-level]");
      if (!card) return;
      const lvl = card.dataset.pickLevel;
      const sl = card.dataset.pickSlot;
      document.getElementById("assign-level").value = lvl;
      document.getElementById("assign-slot").value = sl;
      document.querySelectorAll("#inspector-slots-matrix .rack-slot-card").forEach((el) => {
        el.classList.toggle("active-slot", el === card);
      });
      WMS.toast(`Seleccionado Nivel ${lvl} · Posición ${sl}`, "info");
    });

    document.getElementById("inspector-products-list").addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-unassign-id]");
      if (!btn) return;
      const prodId = btn.dataset.unassignId;
      const { ok } = await WMS.api(`/api/products/${prodId}`, {
        method: "PUT",
        body: { rack_id: null },
      });
      if (ok) {
        WMS.toast("Producto desasignado del rack", "info");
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
