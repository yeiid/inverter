window.WMS = window.WMS || {};

WMS.routesExcel = (function () {
  let inspectedFile = null;
  let activeRouteId = null;

  function populateSelect(selectEl, headers, selectedValue, allowEmpty = true) {
    selectEl.innerHTML = "";
    if (allowEmpty) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "-- No usar / Automático --";
      selectEl.appendChild(opt);
    }
    for (const h of headers) {
      const opt = document.createElement("option");
      opt.value = h;
      opt.textContent = h;
      if (h === selectedValue) opt.selected = true;
      selectEl.appendChild(opt);
    }
  }

  function renderPreview(headers, rows) {
    const thead = document.getElementById("excel-preview-head");
    const tbody = document.getElementById("excel-preview-body");
    thead.innerHTML = `<tr>${headers.map((h) => `<th>${WMS.escapeHtml(h)}</th>`).join("")}</tr>`;
    tbody.innerHTML = rows
      .map(
        (r) =>
          `<tr>${headers.map((h) => `<td>${WMS.escapeHtml(r[h] ?? "")}</td>`).join("")}</tr>`
      )
      .join("");
  }

  async function inspectSelectedFile() {
    const input = document.getElementById("excel-file-input");
    const file = input.files?.[0];
    if (!file) {
      WMS.toast("Selecciona primero un archivo Excel (.xlsx) o CSV.", "warning");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);

    const { ok, data } = await WMS.api("/api/excel/inspect", {
      method: "POST",
      body: formData,
    });

    if (!ok) {
      WMS.toast(data.error || "Error al leer el archivo", "error");
      return;
    }

    inspectedFile = file;
    document.getElementById("excel-row-count").textContent = data.total_rows;
    const m = data.suggested_mapping || {};
    populateSelect(document.getElementById("map-route-col"), data.headers, m.route_col, true);
    populateSelect(document.getElementById("map-commercial-col"), data.headers, m.commercial_col, true);
    populateSelect(document.getElementById("map-barcode-col"), data.headers, m.barcode_col, false);
    populateSelect(document.getElementById("map-name-col"), data.headers, m.name_col, true);
    populateSelect(document.getElementById("map-qty-col"), data.headers, m.qty_col, true);

    renderPreview(data.headers, data.preview_rows || []);
    document.getElementById("excel-mapping-panel").classList.remove("hidden");
    WMS.toast(`Se detectaron ${data.headers.length} columnas y ${data.total_rows} filas.`, "success");
  }

  async function importWithMapping() {
    if (!inspectedFile) {
      WMS.toast("Primero lee las columnas de un archivo Excel.", "warning");
      return;
    }
    const mapping = {
      route_col: document.getElementById("map-route-col").value,
      commercial_col: document.getElementById("map-commercial-col").value,
      barcode_col: document.getElementById("map-barcode-col").value,
      name_col: document.getElementById("map-name-col").value,
      qty_col: document.getElementById("map-qty-col").value,
    };

    const formData = new FormData();
    formData.append("file", inspectedFile);
    formData.append("mapping", JSON.stringify(mapping));
    const comId = WMS.commercials ? WMS.commercials.getSelectedId() : "";
    if (comId) formData.append("commercial_id", comId);

    const { ok, data } = await WMS.api("/api/excel/import", {
      method: "POST",
      body: formData,
    });

    if (!ok) {
      WMS.toast(data.error || "Error importando rutas", "error");
      return;
    }

    document.getElementById("excel-mapping-panel").classList.add("hidden");
    document.getElementById("excel-file-input").value = "";
    inspectedFile = null;

    const count = (data.routes || []).length;
    WMS.toast(`¡${count} ruta(s) importadas y optimizadas!`, "success");
    await WMS.refreshAll();
    if (data.routes?.length) {
      await openRoute(data.routes[0].id);
    }
  }

  async function loadRoutes() {
    const comId = WMS.commercials ? WMS.commercials.getSelectedId() : "";
    const qs = comId ? `?commercial_id=${encodeURIComponent(comId)}` : "";
    const { ok, data } = await WMS.api(`/api/routes${qs}`);
    if (!ok) return;
    const routes = data.routes || [];
    const listEl = document.getElementById("routes-list");

    if (!routes.length) {
      listEl.innerHTML = '<p class="empty-state">No hay rutas registradas para este sector.</p>';
      return;
    }

    listEl.innerHTML = routes
      .map((r) => {
        const isActive = r.id === activeRouteId ? "active" : "";
        const statusPill =
          r.status === "completed"
            ? '<span class="pill pill-success">Completada</span>'
            : r.status === "in_progress"
            ? '<span class="pill pill-info">En picking</span>'
            : '<span class="pill pill-warning">Pendiente</span>';
        const comBadge = WMS.commercials
          ? WMS.commercials.badgeHtml(r.commercial_name, r.commercial_color)
          : "";
        return `
          <div class="route-item ${isActive}" data-route-id="${r.id}">
            <div>
              <strong>${WMS.escapeHtml(r.route_name)}</strong> ${comBadge} ${statusPill}<br/>
              <small class="helper-text">
                ${r.picked_items || 0}/${r.total_items || 0} ítems ·
                Ahorro: <strong>${r.saved_percent}%</strong> (${r.original_distance} → ${r.optimized_distance} pasos)
              </small>
            </div>
            <button type="button" class="btn btn-danger btn-sm" data-delete-route="${r.id}" title="Eliminar ruta">🗑️</button>
          </div>
        `;
      })
      .join("");
  }

  async function openRoute(routeId) {
    activeRouteId = routeId;
    const { ok, data } = await WMS.api(`/api/routes/${routeId}`);
    if (!ok) return;
    renderActiveRoute(data.route);
    loadRoutes();
  }

  function renderActiveRoute(route) {
    document.getElementById("active-route-title").textContent = `3. Picking: ${route.route_name}`;
    document.getElementById("active-route-metrics").textContent =
      `Distancia original: ${route.original_distance} pasos → Optimizada: ${route.optimized_distance} pasos (ahorro ${route.saved_percent}%)`;

    document.getElementById("active-route-actions").classList.remove("hidden");
    document.getElementById("picking-scan-bar").classList.remove("hidden");
    document.getElementById("btn-export-route").href = `/api/routes/${route.id}/export`;

    const tbody = document.getElementById("picking-tbody");
    const items = route.items || [];

    if (!items.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">Esta ruta no tiene ítems.</td></tr>';
    } else {
      tbody.innerHTML = items
        .map((it) => {
          const isPicked = it.status === "picked";
          const hasRack = Boolean(it.rack_code);
          const rowClass = isPicked ? "picked-row" : !hasRack ? "unlocated-row" : "";
          const locHtml = hasRack
            ? `<strong>${WMS.escapeHtml(it.rack_code)}</strong><br/><small>${WMS.escapeHtml(it.rack_aisle || "")} · N${it.rack_level}·P${it.rack_slot}</small>`
            : '<span class="pill pill-danger">Sin rack</span>';
          return `
            <tr class="${rowClass}">
              <td data-label="Paso"><strong>#${it.optimized_order}</strong></td>
              <td data-label="Ubicación">${locHtml}</td>
              <td data-label="Producto">
                <strong>${WMS.escapeHtml(it.catalog_name || it.product_name || "Sin nombre")}</strong><br/>
                <span class="code-chip">${WMS.escapeHtml(it.barcode || "-")}</span>
              </td>
              <td data-label="Cantidad"><strong>${it.quantity}</strong></td>
              <td data-label="Estado">
                <button type="button" class="btn btn-sm ${isPicked ? "btn-success" : "btn-secondary"}"
                        data-toggle-pick="${it.id}" data-next-status="${isPicked ? "pending" : "picked"}">
                  ${isPicked ? "✓ Listo" : "Marcar"}
                </button>
              </td>
            </tr>
          `;
        })
        .join("");
    }

    // Construir paradas únicas por rack en orden optimizado para dibujar el recorrido 2D
    const stops = [];
    const seenRack = new Set();
    let stopNum = 1;
    for (const it of items) {
      if (it.rack_id && !seenRack.has(it.rack_id) && it.rack_x !== null && it.rack_y !== null) {
        seenRack.add(it.rack_id);
        stops.push({
          step: stopNum++,
          x: it.rack_x,
          y: it.rack_y,
          width: it.rack_width || 1,
          height: it.rack_height || 1,
        });
      }
    }

    const mapSection = document.getElementById("route-map-section");
    mapSection.classList.remove("hidden");
    document.getElementById("route-savings-badge").textContent =
      `-${route.saved_percent}% pasos (${route.original_distance} → ${route.optimized_distance})`;

    WMS.racks2d.renderMapInto(document.getElementById("picking-map-2d"), {
      interactive: false,
      routeStops: stops,
    });
  }

  async function pickByBarcode() {
    if (!activeRouteId) return;
    const input = document.getElementById("picking-barcode-input");
    const code = input.value.trim();
    if (!code) return;
    const { ok, data } = await WMS.api(`/api/routes/${activeRouteId}/pick`, {
      method: "POST",
      body: { barcode: code, status: "picked" },
    });
    if (ok) {
      WMS.beep(1040, 90);
      input.value = "";
      renderActiveRoute(data.route);
      loadRoutes();
      WMS.toast(`Ítem ${code} confirmado en picking`, "success");
    } else {
      WMS.beep(320, 180);
      WMS.toast(data.error || "Código no encontrado en esta ruta", "warning");
    }
  }

  function bindEvents() {
    document.getElementById("btn-inspect-excel").addEventListener("click", inspectSelectedFile);
    document.getElementById("btn-import-excel").addEventListener("click", importWithMapping);

    document.getElementById("routes-list").addEventListener("click", async (e) => {
      const delBtn = e.target.closest("button[data-delete-route]");
      if (delBtn) {
        e.stopPropagation();
        const rid = parseInt(delBtn.dataset.deleteRoute, 10);
        if (!confirm("¿Eliminar esta ruta de picking?")) return;
        const { ok } = await WMS.api(`/api/routes/${rid}`, { method: "DELETE" });
        if (ok) {
          if (activeRouteId === rid) {
            activeRouteId = null;
            document.getElementById("route-map-section").classList.add("hidden");
            document.getElementById("active-route-actions").classList.add("hidden");
            document.getElementById("picking-scan-bar").classList.add("hidden");
            document.getElementById("picking-tbody").innerHTML =
              '<tr><td colspan="5" class="empty-cell">Selecciona una ruta a la izquierda.</td></tr>';
          }
          await WMS.refreshAll();
        }
        return;
      }
      const item = e.target.closest(".route-item[data-route-id]");
      if (item) {
        openRoute(parseInt(item.dataset.routeId, 10));
      }
    });

    document.getElementById("btn-reoptimize-route").addEventListener("click", async () => {
      if (!activeRouteId) return;
      const { ok, data } = await WMS.api(`/api/routes/${activeRouteId}/reoptimize`, {
        method: "POST",
      });
      if (ok) {
        renderActiveRoute(data.route);
        loadRoutes();
        WMS.toast("Ruta re-optimizada con las ubicaciones actuales de racks.", "success");
      }
    });

    document.getElementById("picking-tbody").addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-toggle-pick]");
      if (!btn || !activeRouteId) return;
      const itemId = parseInt(btn.dataset.togglePick, 10);
      const nextStatus = btn.dataset.nextStatus;
      const { ok, data } = await WMS.api(`/api/routes/${activeRouteId}/pick`, {
        method: "POST",
        body: { item_id: itemId, status: nextStatus },
      });
      if (ok) {
        renderActiveRoute(data.route);
        loadRoutes();
      }
    });

    document.getElementById("btn-picking-scan-submit").addEventListener("click", pickByBarcode);
    document.getElementById("picking-barcode-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        pickByBarcode();
      }
    });
  }

  return { bindEvents, loadRoutes };
})();
