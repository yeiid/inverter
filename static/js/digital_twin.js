window.WMS = window.WMS || {};

WMS.digitalTwin = (function () {
  let activeRouteId = null;
  let activeRouteData = null;
  let foundInDb = null; // true | false | null
  let checkTimer = null;

  function syncRackSelects(racks) {
    const selects = [
      document.getElementById("dt-new-rack"),
      document.getElementById("ql-rack-id"),
    ];
    for (const sel of selects) {
      if (!sel) continue;
      const prev = sel.value;
      const isQuickLocate = sel.id === "ql-rack-id";
      sel.innerHTML = isQuickLocate
        ? '<option value="">-- Selecciona un Rack --</option>'
        : '<option value="">-- Ubicar después --</option>';
      for (const r of racks) {
        const opt = document.createElement("option");
        opt.value = r.id;
        opt.textContent = `${r.code} · ${r.aisle || "General"} (${r.levels}N × ${r.slots_per_level}P)`;
        sel.appendChild(opt);
      }
      if (prev) sel.value = prev;
    }
  }

  function resetScanValidation() {
    foundInDb = null;
    document.getElementById("dt-db-found").classList.add("hidden");
    document.getElementById("dt-db-missing").classList.add("hidden");
    document.getElementById("dt-new-product-fields").classList.add("hidden");
    document.getElementById("dt-new-name").required = false;
    document.getElementById("btn-dt-submit-item").textContent = "+ Agregar Producto a la Ruta";
  }

  async function validateBarcodeInDb(rawCode, allowExternal = true) {
    const code = (rawCode || "").trim();
    if (!code) {
      resetScanValidation();
      return;
    }

    const { ok, data } = await WMS.api(
      `/api/barcode/lookup?code=${encodeURIComponent(code)}&external=${allowExternal ? "1" : "0"}`
    );
    if (!ok) return;

    if (data.barcode) {
      document.getElementById("dt-barcode").value = data.barcode;
    }

    const foundEl = document.getElementById("dt-db-found");
    const missingEl = document.getElementById("dt-db-missing");
    const newFieldsEl = document.getElementById("dt-new-product-fields");
    const newNameInput = document.getElementById("dt-new-name");
    const submitBtn = document.getElementById("btn-dt-submit-item");

    if (data.found_local && data.local_product) {
      const p = data.local_product;
      foundInDb = true;
      const posLabel = p.rack_slot === 1 ? "Pos 1 (Lado A)" : p.rack_slot === 2 ? "Pos 2 (Lado B)" : `Pos ${p.rack_slot}`;
      const locText = p.rack_code
        ? `${p.rack_code} · N${p.rack_level} · ${posLabel}`
        : "Sin rack asignado (puedes ubicarlo después)";
      foundEl.innerHTML = `
        <div class="alert-title">✅ Producto encontrado en la Base de Datos</div>
        <strong>${WMS.escapeHtml(p.name)}</strong> · Stock: <strong>${p.stock}</strong><br/>
        Ubicación actual: <strong>${WMS.escapeHtml(locText)}</strong>
      `;
      foundEl.classList.remove("hidden");
      missingEl.classList.add("hidden");
      newFieldsEl.classList.add("hidden");
      newNameInput.required = false;
      submitBtn.textContent = "+ Agregar a la Ruta";
    } else {
      foundInDb = false;
      const ext = data.found_external ? data.extracted : null;
      if (ext) {
        if (ext.name) document.getElementById("dt-new-name").value = ext.name;
        if (ext.category) document.getElementById("dt-new-category").value = ext.category;
        missingEl.innerHTML = `
          <div class="alert-title">✨ Datos extraídos (${WMS.escapeHtml(data.source)}) · Producto nuevo en BD</div>
          Ya autocompletamos los datos: solo confirma la cantidad y guarda para <strong>crearlo en BD y agregarlo a esta ruta</strong>.
        `;
      } else {
        missingEl.innerHTML = `
          <div class="alert-title">🆕 Código nuevo: no está en la Base de Datos</div>
          Completa el nombre abajo para <strong>registrarlo en el inventario y agregarlo a esta ruta</strong> en un solo paso.
        `;
      }
      missingEl.classList.remove("hidden");
      foundEl.classList.add("hidden");
      newFieldsEl.classList.remove("hidden");
      newNameInput.required = true;
      submitBtn.textContent = "💾 Crear en BD y Agregar a Ruta";
    }
  }

  function onQrDetected(code) {
    const input = document.getElementById("dt-barcode");
    input.value = code.trim();
    validateBarcodeInDb(code, true).then(() => {
      if (foundInDb === false && !document.getElementById("dt-new-name").value.trim()) {
        document.getElementById("dt-new-name").focus();
      } else {
        const qtyInput = document.getElementById("dt-quantity");
        qtyInput.focus();
        qtyInput.select();
      }
    });
  }

  async function loadRoutes() {
    const comId = WMS.commercials ? WMS.commercials.getSelectedId() : "";
    const qs = comId ? `?commercial_id=${encodeURIComponent(comId)}` : "";
    const { ok, data } = await WMS.api(`/api/routes${qs}`);
    if (!ok) return;
    const routes = data.routes || [];
    const listEl = document.getElementById("dt-routes-list");

    if (!routes.length) {
      listEl.innerHTML = '<p class="empty-state">Aún no hay rutas creadas para este sector. Crea una arriba o importa un Excel.</p>';
      renderEmptyWorkspace();
      return;
    }

    listEl.innerHTML = routes
      .map((r) => {
        const isActive = r.id === activeRouteId ? "active" : "";
        const noteText = r.notes ? ` · ${WMS.escapeHtml(r.notes)}` : "";
        const comBadge = WMS.commercials
          ? WMS.commercials.badgeHtml(r.commercial_name, r.commercial_color)
          : "";
        return `
          <div class="route-item ${isActive}" data-dt-route-id="${r.id}">
            <div>
              <strong>${WMS.escapeHtml(r.route_name)}</strong> ${comBadge}<br/>
              <small class="helper-text">${r.total_items || 0} productos${noteText}</small>
            </div>
            <button type="button" class="btn btn-danger btn-sm" data-dt-delete-route="${r.id}" title="Eliminar ruta">🗑️</button>
          </div>
        `;
      })
      .join("");

    if (activeRouteId && routes.some((r) => r.id === activeRouteId)) {
      await openRoute(activeRouteId, false);
    } else if (routes.length > 0) {
      await openRoute(routes[0].id, false);
    }
  }

  function renderEmptyWorkspace() {
    document.getElementById("dt-no-route-msg").classList.remove("hidden");
    document.getElementById("dt-capture-workspace").classList.add("hidden");
    document.getElementById("dt-active-title").textContent = "3. Gemelo Digital de la Ruta";
    document.getElementById("dt-active-summary").textContent =
      "Crea o selecciona una ruta para capturar productos con QR y ver el mapa 2D en vivo.";
    document.getElementById("dt-active-actions").classList.add("hidden");
    document.getElementById("dt-unlocated-pill").classList.add("hidden");
    document.getElementById("dt-items-tbody").innerHTML =
      '<tr><td colspan="5" class="empty-cell">Selecciona o crea una ruta para ver sus productos.</td></tr>';
    WMS.racks2d.renderMapInto(document.getElementById("dt-map-2d"), { interactive: false });
  }

  async function openRoute(routeId, reloadList = true) {
    activeRouteId = routeId;
    const { ok, data } = await WMS.api(`/api/routes/${routeId}`);
    if (!ok) return;
    activeRouteData = data.route;

    document.getElementById("dt-no-route-msg").classList.add("hidden");
    document.getElementById("dt-capture-workspace").classList.remove("hidden");
    renderActiveRoute(activeRouteData);

    if (reloadList) {
      document.querySelectorAll("#dt-routes-list .route-item").forEach((el) => {
        el.classList.toggle("active", parseInt(el.dataset.dtRouteId, 10) === activeRouteId);
      });
    }
  }

  function renderActiveRoute(route) {
    const items = route.items || [];
    const totalUnits = items.reduce((acc, it) => acc + (Number(it.quantity) || 0), 0);
    const unlocatedCount = items.filter((it) => !it.rack_code).length;

    document.getElementById("dt-active-title").textContent = `3. Gemelo Digital: ${route.route_name}`;
    document.getElementById("dt-active-summary").textContent =
      `${items.length} productos (${totalUnits} uds) · Recorrido optimizado: ${route.optimized_distance} pasos (ahorro ${route.saved_percent}%)`;

    document.getElementById("dt-active-actions").classList.remove("hidden");
    document.getElementById("dt-export-btn").href = `/api/routes/${route.id}/export`;

    const pill = document.getElementById("dt-unlocated-pill");
    if (unlocatedCount > 0) {
      pill.textContent = `${unlocatedCount} sin acomodar en rack`;
      pill.classList.remove("hidden");
    } else {
      pill.classList.add("hidden");
    }

    const tbody = document.getElementById("dt-items-tbody");
    if (!items.length) {
      tbody.innerHTML =
        '<tr><td colspan="5" class="empty-cell">Escanea el primer producto con QR / código de barras a la izquierda.</td></tr>';
    } else {
      tbody.innerHTML = items
        .map((it) => {
          const hasRack = Boolean(it.rack_code);
          const posText = it.rack_slot === 1 ? "Pos 1 (A)" : it.rack_slot === 2 ? "Pos 2 (B)" : `P${it.rack_slot}`;
          const locHtml = hasRack
            ? `<span class="pill pill-success">${WMS.escapeHtml(it.rack_code)}</span> <small>N${it.rack_level}·${posText}</small>`
            : '<span class="pill pill-warning">Pendiente</span>';
          return `
            <tr class="${hasRack ? "" : "unlocated-row"}">
              <td data-label="Paso"><strong>#${it.optimized_order}</strong></td>
              <td data-label="Producto">
                <strong>${WMS.escapeHtml(it.catalog_name || it.product_name || "Sin nombre")}</strong><br/>
                <span class="code-chip">${WMS.escapeHtml(it.barcode)}</span>
              </td>
              <td data-label="Cantidad"><strong>${it.quantity}</strong></td>
              <td data-label="Rack">${locHtml}</td>
              <td data-label="Acciones">
                <div class="toolbar">
                  ${
                    it.product_id
                      ? `<button type="button" class="btn btn-secondary btn-sm"
                                 data-ql-prod-id="${it.product_id}"
                                 data-ql-name="${WMS.escapeHtml(it.catalog_name || it.product_name)}"
                                 data-ql-rack="${it.rack_id || ""}"
                                 data-ql-level="${it.rack_level || 1}"
                                 data-ql-slot="${it.rack_slot || 1}"
                                 title="Ubicar en Rack (Pos 1 o Pos 2)">📍</button>`
                      : ""
                  }
                  <button type="button" class="btn btn-danger btn-sm" data-dt-del-item="${it.id}" title="Quitar de la ruta">✕</button>
                </div>
              </td>
            </tr>
          `;
        })
        .join("");
    }

    // Dibujar Gemelo Digital 2D en vivo con paradas numeradas
    const stops = [];
    const seen = new Set();
    let stepNum = 1;
    for (const it of items) {
      if (it.rack_id && !seen.has(it.rack_id) && it.rack_x !== null && it.rack_y !== null) {
        seen.add(it.rack_id);
        stops.push({
          step: stepNum++,
          x: it.rack_x,
          y: it.rack_y,
          width: it.rack_width || 1,
          height: it.rack_height || 1,
        });
      }
    }
    WMS.racks2d.renderMapInto(document.getElementById("dt-map-2d"), {
      interactive: false,
      routeStops: stops,
    });
  }

  function bindEvents() {
    // Crear ruta nueva manualmente
    document.getElementById("dt-new-route-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const route_name = document.getElementById("dt-route-name").value.trim();
      const notes = document.getElementById("dt-route-notes").value.trim();
      const comVal = document.getElementById("dt-route-commercial").value;
      const commercial_id = comVal ? parseInt(comVal, 10) : null;
      if (!route_name) return;

      const { ok, data } = await WMS.api("/api/routes", {
        method: "POST",
        body: { route_name, notes, commercial_id },
      });
      if (ok) {
        document.getElementById("dt-new-route-form").reset();
        activeRouteId = data.route.id;
        WMS.toast(`Ruta "${route_name}" creada. ¡Ya puedes capturar productos!`, "success");
        await WMS.refreshAll();
        document.getElementById("dt-barcode").focus();
      } else {
        WMS.toast(data.error || "No se pudo crear la ruta", "error");
      }
    });

    // Seleccionar o eliminar ruta
    document.getElementById("dt-routes-list").addEventListener("click", async (e) => {
      const delBtn = e.target.closest("button[data-dt-delete-route]");
      if (delBtn) {
        e.stopPropagation();
        const rid = parseInt(delBtn.dataset.dtDeleteRoute, 10);
        if (!confirm("¿Eliminar esta ruta?")) return;
        const { ok } = await WMS.api(`/api/routes/${rid}`, { method: "DELETE" });
        if (ok) {
          if (activeRouteId === rid) activeRouteId = null;
          await WMS.refreshAll();
        }
        return;
      }
      const row = e.target.closest(".route-item[data-dt-route-id]");
      if (row) {
        openRoute(parseInt(row.dataset.dtRouteId, 10), true);
      }
    });

    // Cámara QR / Código de barras en Gemelo Digital
    document.getElementById("btn-dt-start-camera").addEventListener("click", () => {
      WMS.scanner.start(onQrDetected, {
        readerId: "dt-camera-reader",
        statusId: "dt-camera-status",
        startBtnId: "btn-dt-start-camera",
        stopBtnId: "btn-dt-stop-camera",
        torchBtnId: "btn-dt-torch",
      });
    });
    document.getElementById("btn-dt-stop-camera").addEventListener("click", () => {
      WMS.scanner.stop();
    });
    document.getElementById("btn-dt-torch").addEventListener("click", () => {
      WMS.scanner.toggleTorch();
    });
    document.getElementById("dt-photo-input").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) {
        WMS.scanner.scanPhotoFile(file, onQrDetected, "dt-camera-reader");
        e.target.value = "";
      }
    });
    document.getElementById("btn-dt-sim-scan").addEventListener("click", () => {
      const codes = [
        "7701001000011",
        "7701001000042",
        `QR-INV-${Math.floor(1000 + Math.random() * 9000)}|Controlador MPPT 60A|Reguladores`,
      ];
      const pick = codes[Math.floor(Math.random() * codes.length)];
      WMS.beep(960, 85);
      onQrDetected(pick);
    });

    // Validación y extracción automática en vivo al escribir o pegar código
    document.getElementById("dt-barcode").addEventListener("input", (e) => {
      clearTimeout(checkTimer);
      const val = e.target.value.trim();
      const shouldQueryExt = val.length >= 6 || val.includes("{") || val.includes("|") || val.includes("(01)");
      checkTimer = setTimeout(() => validateBarcodeInDb(val, shouldQueryExt), 450);
    });

    document.getElementById("dt-barcode").addEventListener("blur", (e) => {
      const val = e.target.value.trim();
      if (val && foundInDb === null) {
        validateBarcodeInDb(val, true);
      }
    });

    // Envío 2-en-1: valida/crea en BD y agrega a la ruta
    document.getElementById("dt-scan-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!activeRouteId) {
        WMS.toast("Primero crea o selecciona una ruta.", "warning");
        return;
      }
      const barcode = document.getElementById("dt-barcode").value.trim();
      const quantity = parseFloat(document.getElementById("dt-quantity").value) || 1;
      if (!barcode) return;

      // Si aún no se validó, validar primero
      if (foundInDb === null) {
        await validateBarcodeInDb(barcode);
        if (foundInDb === false) {
          document.getElementById("dt-new-name").focus();
          return;
        }
      }

      const payload = {
        barcode,
        quantity,
        create_if_missing: foundInDb === false,
      };
      if (foundInDb === false) {
        payload.name = document.getElementById("dt-new-name").value.trim();
        payload.category = document.getElementById("dt-new-category").value.trim();
        payload.stock = parseInt(document.getElementById("dt-new-stock").value, 10) || Math.ceil(quantity);
        const rackVal = document.getElementById("dt-new-rack").value;
        payload.rack_id = rackVal ? parseInt(rackVal, 10) : null;
        payload.rack_level = parseInt(document.getElementById("dt-new-level").value, 10) || 1;
        payload.rack_slot = parseInt(document.getElementById("dt-new-slot").value, 10) || 1;
        if (!payload.name) {
          WMS.toast("Escribe el nombre del producto nuevo para guardarlo en la BD.", "warning");
          document.getElementById("dt-new-name").focus();
          return;
        }
      }

      const { ok, data } = await WMS.api(`/api/routes/${activeRouteId}/scan-add`, {
        method: "POST",
        body: payload,
      });

      if (!ok) {
        WMS.toast(data.error || "No se pudo agregar el producto", "error");
        return;
      }

      WMS.beep(1080, 90);
      if (data.created_in_inventory) {
        WMS.toast(`¡2 en 1! "${data.product.name}" creado en BD y agregado a la ruta.`, "success");
      } else if (data.action === "updated_quantity") {
        WMS.toast(`Cantidad sumada para "${data.product.name}" en la ruta.`, "info");
      } else {
        WMS.toast(`"${data.product.name}" agregado a la ruta.`, "success");
      }

      document.getElementById("dt-scan-form").reset();
      document.getElementById("dt-quantity").value = "1";
      document.getElementById("dt-new-stock").value = "10";
      document.getElementById("dt-new-level").value = "1";
      resetScanValidation();
      await WMS.refreshAll();
      document.getElementById("dt-barcode").focus();
    });

    // Acciones en la tabla de productos de la ruta (ubicar en rack o eliminar)
    const qlDialog = document.getElementById("quick-locate-dialog");
    document.getElementById("btn-cancel-ql-dialog").addEventListener("click", () => qlDialog.close());

    document.getElementById("dt-items-tbody").addEventListener("click", async (e) => {
      const delBtn = e.target.closest("button[data-dt-del-item]");
      if (delBtn && activeRouteId) {
        const itemId = delBtn.dataset.dtDelItem;
        const { ok } = await WMS.api(`/api/routes/${activeRouteId}/items/${itemId}`, {
          method: "DELETE",
        });
        if (ok) {
          WMS.toast("Producto quitado de la ruta", "info");
          await WMS.refreshAll();
        }
        return;
      }

      const locBtn = e.target.closest("button[data-ql-prod-id]");
      if (locBtn) {
        document.getElementById("ql-product-id").value = locBtn.dataset.qlProdId;
        document.getElementById("quick-locate-product-label").textContent =
          `Producto: ${locBtn.dataset.qlName}`;
        document.getElementById("ql-rack-id").value = locBtn.dataset.qlRack || "";
        document.getElementById("ql-level").value = locBtn.dataset.qlLevel || "1";
        document.getElementById("ql-slot").value = locBtn.dataset.qlSlot || "1";
        qlDialog.showModal();
      }
    });

    // Guardar ubicación rápida en Rack (Pos 1 / Pos 2) y re-optimizar ruta en vivo
    document.getElementById("quick-locate-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const prodId = document.getElementById("ql-product-id").value;
      const rack_id = parseInt(document.getElementById("ql-rack-id").value, 10);
      const rack_level = parseInt(document.getElementById("ql-level").value, 10) || 1;
      const rack_slot = parseInt(document.getElementById("ql-slot").value, 10) || 1;
      if (!prodId || !rack_id) return;

      const { ok, data } = await WMS.api(`/api/products/${prodId}`, {
        method: "PUT",
        body: { rack_id, rack_level, rack_slot },
      });
      if (!ok) {
        WMS.toast(data.error || "No se pudo ubicar el producto", "error");
        return;
      }

      qlDialog.close();
      if (activeRouteId) {
        await WMS.api(`/api/routes/${activeRouteId}/reoptimize`, { method: "POST" });
      }
      WMS.toast(`Ubicado en ${data.product.rack_code} (N${rack_level} · Pos ${rack_slot})`, "success");
      await WMS.refreshAll();
    });
  }

  return {
    bindEvents,
    loadRoutes,
    syncRackSelects,
  };
})();
