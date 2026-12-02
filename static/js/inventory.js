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
    WMS.beep(360, 160);
  }

  function showSimilarAlert(similarList) {
    const names = similarList.map((p) => `${p.name} (${p.barcode})`).join(", ");
    document.getElementById("similar-info").textContent = `Ya existe: ${names}.`;
    document.getElementById("similar-alert").classList.remove("hidden");
  }

  async function checkBarcodeLive(rawBarcode) {
    const editingId = document.getElementById("prod-id").value;
    if (editingId) return; // En modo edición no bloqueamos el mismo registro
    const code = (rawBarcode || "").trim();
    if (!code) {
      hideAlerts();
      return;
    }
    const { ok, data } = await WMS.api(`/api/products/check?barcode=${encodeURIComponent(code)}`);
    if (!ok) return;
    if (data.exists && data.existing_product) {
      showDuplicateAlert(data.existing_product);
    } else {
      duplicateProduct = null;
      document.getElementById("duplicate-alert").classList.add("hidden");
    }
  }

  function onBarcodeScanned(code) {
    const input = document.getElementById("prod-barcode");
    input.value = code.trim();
    document.getElementById("prod-id").value = "";
    document.getElementById("btn-save-product").textContent = "💾 Guardar Producto";
    checkBarcodeLive(code);
    document.getElementById("prod-name").focus();
  }

  function resetForm() {
    document.getElementById("product-form").reset();
    document.getElementById("prod-id").value = "";
    document.getElementById("prod-stock").value = "1";
    document.getElementById("prod-level").value = "1";
    document.getElementById("prod-slot").value = "1";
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
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (unassigned) params.set("unassigned", "1");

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
        return `
          <tr>
            <td><span class="code-chip">${WMS.escapeHtml(p.barcode)}</span></td>
            <td>
              <strong>${WMS.escapeHtml(p.name)}</strong>
              ${p.sku || p.category ? `<div class="helper-text">${WMS.escapeHtml(p.sku)} ${p.category ? "· " + WMS.escapeHtml(p.category) : ""}</div>` : ""}
            </td>
            <td><strong>${p.stock}</strong></td>
            <td>${locHtml}</td>
            <td>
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
      WMS.scanner.start(onBarcodeScanned);
    });
    document.getElementById("btn-stop-camera").addEventListener("click", () => {
      WMS.scanner.stop();
    });

    document.getElementById("btn-simulate-scan").addEventListener("click", () => {
      const sampleCodes = [
        "7701001000011",
        "7701001000042",
        `770999${Math.floor(100000 + Math.random() * 899999)}`,
      ];
      const pick = sampleCodes[Math.floor(Math.random() * sampleCodes.length)];
      WMS.beep(940, 80);
      onBarcodeScanned(pick);
      WMS.toast(`Código simulado: ${pick}`, "info");
    });

    document.getElementById("prod-barcode").addEventListener("input", (e) => {
      clearTimeout(checkTimer);
      checkTimer = setTimeout(() => checkBarcodeLive(e.target.value), 260);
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
      const payload = {
        barcode: document.getElementById("prod-barcode").value,
        name: document.getElementById("prod-name").value,
        sku: document.getElementById("prod-sku").value,
        category: document.getElementById("prod-category").value,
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
