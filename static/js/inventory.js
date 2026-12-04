window.WMS = window.WMS || {};

WMS.inventory = (function () {
  let productsCache = [];
  let duplicateProduct = null;
  let checkTimer = null;

  function populateRackSelect(racks) {
    const select = document.getElementById("prod-rack");
    if (!select) return;
    const current = select.value;
    select.innerHTML = '<option value="">-- Sin asignar aún --</option>';
    for (const r of racks) {
      const opt = document.createElement("option");
      opt.value = r.id;
      opt.textContent = `${r.code} · ${r.aisle || "General"} (${r.name})`;
      select.appendChild(opt);
    }
    if (current) select.value = current;
  }

  function hideAlerts() {
    duplicateProduct = null;
    document.getElementById("duplicate-alert").classList.add("hidden");
    document.getElementById("similar-alert").classList.add("hidden");
    document.getElementById("inv-extract-banner").classList.add("hidden");
    document.getElementById("confirm-similar-name").checked = false;
  }

  function showDuplicateAlert(prod) {
    duplicateProduct = prod;
    const loc = prod.rack_code
      ? `${prod.rack_code} (Nivel ${prod.rack_level}, Pos ${prod.rack_slot})`
      : "Sin rack asignado";
    document.getElementById("duplicate-info").innerHTML = `
      <strong>${WMS.escapeHtml(prod.name)}</strong> · Código <span class="code-chip">${WMS.escapeHtml(prod.barcode)}</span><br/>
      Stock actual: <strong>${prod.stock}</strong> · Ubicación: <strong>${WMS.escapeHtml(loc)}</strong>
    `;
    document.getElementById("duplicate-alert").classList.remove("hidden");
    document.getElementById("inv-extract-banner").classList.add("hidden");
    WMS.beep(360, 160);
  }

  function showSimilarAlert(similarList) {
    const names = similarList.map((p) => `${p.name} (${p.barcode})`).join(", ");
    document.getElementById("similar-info").textContent = `Ya existe: ${names}.`;
    document.getElementById("similar-alert").classList.remove("hidden");
  }

  async function lookupAndAutofill(rawCode, allowExternal = true) {
    const editingId = document.getElementById("prod-id").value;
    if (editingId) return;
    const code = (rawCode || "").trim();
    if (!code) {
      hideAlerts();
      return;
    }

    const banner = document.getElementById("inv-extract-banner");
    if (allowExternal) {
      banner.innerHTML = "🔎 Extrayendo datos del código de barras / QR...";
      banner.classList.remove("hidden");
    }

    const { ok, data } = await WMS.api(
      `/api/barcode/lookup?code=${encodeURIComponent(code)}&external=${allowExternal ? "1" : "0"}`
    );
    if (!ok) {
      banner.classList.add("hidden");
      return;
    }

    if (data.barcode) {
      document.getElementById("prod-barcode").value = data.barcode;
    }

    if (data.found_local && data.local_product) {
      showDuplicateAlert(data.local_product);
      return;
    }

    duplicateProduct = null;
    document.getElementById("duplicate-alert").classList.add("hidden");

    if (data.found_external && data.extracted) {
      const ext = data.extracted;
      if (ext.name) document.getElementById("prod-name").value = ext.name;
      if (ext.sku) document.getElementById("prod-sku").value = ext.sku;
      if (ext.category) document.getElementById("prod-category").value = ext.category;
      banner.innerHTML = `
        <div class="alert-title">✨ Datos extraídos automáticamente (${WMS.escapeHtml(data.source)})</div>
        ${ext.name ? `<strong>${WMS.escapeHtml(ext.name)}</strong>` : "Metadatos extraídos."}
        ${ext.category ? ` · ${WMS.escapeHtml(ext.category)}` : ""}
      `;
      banner.classList.remove("hidden");
      WMS.toast(`Datos extraídos de ${data.source}`, "success");
    } else {
      banner.classList.add("hidden");
    }
  }

  function onBarcodeScanned(code) {
    document.getElementById("prod-barcode").value = code.trim();
    document.getElementById("prod-id").value = "";
    document.getElementById("btn-save-product").textContent = "💾 Guardar Producto";
    lookupAndAutofill(code, true);
    document.getElementById("prod-name").focus();
  }

  function resetForm() {
    document.getElementById("product-form").reset();
    document.getElementById("prod-id").value = "";
    document.getElementById("prod-stock").value = "1";
    document.getElementById("prod-level").value = "1";
    document.getElementById("prod-slot").value = "1";
    if (WMS.commercials && WMS.commercials.getSelectedId()) {
      document.getElementById("prod-commercial").value = WMS.commercials.getSelectedId();
    }
    document.getElementById("btn-save-product").textContent = "💾 Guardar Producto";
    hideAlerts();
  }

  function fillFormForEdit(prod) {
    hideAlerts();
    document.getElementById("prod-id").value = prod.id;
    document.getElementById("prod-barcode").value = prod.barcode;
    document.getElementById("prod-name").value = prod.name;
    document.getElementById("prod-sku").value = prod.sku || "";
    document.getElementById("prod-category").value = prod.category || "";
    document.getElementById("prod-commercial").value = prod.commercial_id || "";
    document.getElementById("prod-stock").value = prod.stock;
    document.getElementById("prod-rack").value = prod.rack_id || "";
    document.getElementById("prod-level").value = prod.rack_level || 1;
    document.getElementById("prod-slot").value = prod.rack_slot || 1;
    document.getElementById("btn-save-product").textContent = "💾 Actualizar Producto";
    document.getElementById("prod-name").focus();
  }

  async function loadProducts() {
    const search = document.getElementById("inv-search").value.trim();
    const unassigned = document.getElementById("inv-only-unassigned").checked;
    const comId = WMS.commercials ? WMS.commercials.getSelectedId() : "";
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (unassigned) params.set("unassigned", "1");
    if (comId) params.set("commercial_id", comId);

    const { ok, data } = await WMS.api(`/api/products?${params.toString()}`);
    if (!ok) return;
    productsCache = data.products || [];
    renderTable(productsCache);
    if (WMS.racks2d) WMS.racks2d.syncProductSelector(productsCache);
  }

  function renderTable(products) {
    const tbody = document.getElementById("inventory-tbody");
    if (!products.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">No hay productos que coincidan.</td></tr>';
      return;
    }

    tbody.innerHTML = products
      .map((p) => {
        const locHtml = p.rack_code
          ? `<span class="pill pill-info">${WMS.escapeHtml(p.rack_code)}</span> <small>N${p.rack_level}·P${p.rack_slot}</small>`
          : '<span class="pill pill-warning">Sin rack</span>';
        const comBadge = WMS.commercials
          ? WMS.commercials.badgeHtml(p.commercial_name, p.commercial_color)
          : "";
        return `
          <tr>
            <td data-label="Código"><span class="code-chip">${WMS.escapeHtml(p.barcode)}</span></td>
            <td data-label="Producto">
              <strong>${WMS.escapeHtml(p.name)}</strong> ${comBadge}
              ${p.sku || p.category ? `<div class="helper-text">${WMS.escapeHtml(p.sku)} ${p.category ? "· " + WMS.escapeHtml(p.category) : ""}</div>` : ""}
            </td>
            <td data-label="Stock"><strong>${p.stock}</strong></td>
            <td data-label="Ubicación">${locHtml}</td>
            <td data-label="Acciones">
              <div class="toolbar">
                <button type="button" class="btn btn-secondary btn-sm" data-action="edit" data-id="${p.id}">✏️</button>
                <button type="button" class="btn btn-danger btn-sm" data-action="delete" data-id="${p.id}">🗑️</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  function bindEvents() {
    document.getElementById("btn-start-camera").addEventListener("click", () => {
      WMS.scanner.start(onBarcodeScanned, {
        readerId: "camera-reader",
        statusId: "camera-status",
        startBtnId: "btn-start-camera",
        stopBtnId: "btn-stop-camera",
        torchBtnId: "btn-inv-torch",
      });
    });
    document.getElementById("btn-stop-camera").addEventListener("click", () => {
      WMS.scanner.stop();
    });
    document.getElementById("btn-inv-torch").addEventListener("click", () => {
      WMS.scanner.toggleTorch();
    });
    document.getElementById("inv-photo-input").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) {
        WMS.scanner.scanPhotoFile(file, onBarcodeScanned, "camera-reader");
        e.target.value = "";
      }
    });

    document.getElementById("btn-simulate-scan").addEventListener("click", () => {
      const sampleCodes = [
        "7701001000011",
        "7701001000042",
        '{"barcode":"QR-SOL-900","name":"Microinversor 1200W WiFi","category":"Inversores","sku":"MIV-1200"}',
      ];
      const pick = sampleCodes[Math.floor(Math.random() * sampleCodes.length)];
      WMS.beep(940, 80);
      onBarcodeScanned(pick);
    });

    // Extracción automática al escribir, pegar, salir del campo o usar pistola USB
    document.getElementById("prod-barcode").addEventListener("input", (e) => {
      clearTimeout(checkTimer);
      const val = e.target.value.trim();
      const shouldQueryExt = val.length >= 6 || val.includes("{") || val.includes("|") || val.includes("(01)");
      checkTimer = setTimeout(() => lookupAndAutofill(val, shouldQueryExt), 450);
    });

    document.getElementById("prod-barcode").addEventListener("blur", (e) => {
      const val = e.target.value.trim();
      if (val && !document.getElementById("prod-name").value.trim()) {
        lookupAndAutofill(val, true);
      }
    });

    document.getElementById("prod-barcode").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        clearTimeout(checkTimer);
        lookupAndAutofill(e.target.value, true);
      }
    });

    document.getElementById("btn-dup-add-stock").addEventListener("click", async () => {
      if (!duplicateProduct) return;
      const qty = parseInt(document.getElementById("dup-add-qty").value, 10) || 1;
      const { ok, data } = await WMS.api(`/api/products/${duplicateProduct.id}/adjust-stock`, {
        method: "POST",
        body: { delta: qty },
      });
      if (ok) {
        WMS.toast(`Stock actualizado: ${data.product.name} (${data.product.stock} uds)`, "success");
        resetForm();
        await WMS.refreshAll();
      } else {
        WMS.toast(data.error || "Error actualizando stock", "error");
      }
    });

    document.getElementById("btn-dup-edit").addEventListener("click", () => {
      if (duplicateProduct) fillFormForEdit(duplicateProduct);
    });

    document.getElementById("btn-reset-product").addEventListener("click", resetForm);

    document.getElementById("product-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = document.getElementById("prod-id").value;
      const comVal = document.getElementById("prod-commercial").value;
      const payload = {
        barcode: document.getElementById("prod-barcode").value,
        name: document.getElementById("prod-name").value,
        sku: document.getElementById("prod-sku").value,
        category: document.getElementById("prod-category").value,
        commercial_id: comVal ? parseInt(comVal, 10) : null,
        stock: parseInt(document.getElementById("prod-stock").value, 10) || 0,
        rack_id: document.getElementById("prod-rack").value ? parseInt(document.getElementById("prod-rack").value, 10) : null,
        rack_level: parseInt(document.getElementById("prod-level").value, 10) || 1,
        rack_slot: parseInt(document.getElementById("prod-slot").value, 10) || 1,
        confirm_similar_name: document.getElementById("confirm-similar-name").checked,
      };

      const url = id ? `/api/products/${id}` : "/api/products";
      const method = id ? "PUT" : "POST";
      const { ok, status, data } = await WMS.api(url, { method, body: payload });

      if (ok) {
        WMS.toast(id ? "Producto actualizado" : "Producto registrado en inventario", "success");
        resetForm();
        await WMS.refreshAll();
        return;
      }

      if (status === 409 && data.duplicate_type === "barcode") {
        showDuplicateAlert(data.existing_product);
        WMS.toast(data.error, "warning");
      } else if (status === 409 && data.duplicate_type === "similar_name") {
        showSimilarAlert(data.similar_products || []);
        WMS.toast(data.error, "warning");
      } else {
        WMS.toast(data.error || "No se pudo guardar el producto", "error");
      }
    });

    document.getElementById("inv-search").addEventListener("input", () => loadProducts());
    document.getElementById("inv-only-unassigned").addEventListener("change", () => loadProducts());

    document.getElementById("inventory-tbody").addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      const id = parseInt(btn.dataset.id, 10);
      const prod = productsCache.find((p) => p.id === id);
      if (!prod) return;

      if (btn.dataset.action === "edit") {
        fillFormForEdit(prod);
      } else if (btn.dataset.action === "delete") {
        if (!confirm(`¿Eliminar "${prod.name}" del inventario?`)) return;
        const { ok } = await WMS.api(`/api/products/${id}`, { method: "DELETE" });
        if (ok) {
          WMS.toast("Producto eliminado", "info");
          await WMS.refreshAll();
        }
      }
    });
  }

  return {
    bindEvents,
    loadProducts,
    populateRackSelect,
    getProducts: () => productsCache,
  };
})();
