window.WMS = window.WMS || {};

WMS.commercials = (function () {
  let commercials = [];
  let selectedCommercialId = "";

  function getSelectedId() {
    return selectedCommercialId;
  }

  function badgeHtml(name, color) {
    if (!name) return "";
    const c = color || "#3b82f6";
    return `<span class="com-badge" style="--com-color:${WMS.escapeHtml(c)}"><i class="com-dot"></i>${WMS.escapeHtml(name)}</span>`;
  }

  function populateAllSelects() {
    const filterEl = document.getElementById("global-commercial-filter");
    if (filterEl) {
      filterEl.innerHTML = '<option value="">🏢 Todos los Comerciales</option>';
      for (const cm of commercials) {
        const opt = document.createElement("option");
        opt.value = cm.id;
        opt.textContent = `👤 ${cm.name}${cm.sector ? ` (${cm.sector})` : ""}`;
        if (String(cm.id) === String(selectedCommercialId)) opt.selected = true;
        filterEl.appendChild(opt);
      }
    }

    const formSelects = [
      { id: "prod-commercial", empty: "-- General / Sin comercial --" },
      { id: "rack-commercial", empty: "-- General / Compartido --" },
      { id: "dt-route-commercial", empty: "-- General / Sin comercial --" },
    ];
    for (const cfg of formSelects) {
      const el = document.getElementById(cfg.id);
      if (!el) continue;
      const prev = el.value;
      el.innerHTML = `<option value="">${cfg.empty}</option>`;
      for (const cm of commercials) {
        const opt = document.createElement("option");
        opt.value = cm.id;
        opt.textContent = `${cm.name} [${cm.code}]`;
        el.appendChild(opt);
      }
      if (prev) el.value = prev;
      else if (selectedCommercialId) el.value = selectedCommercialId;
    }
  }

  function renderDialogList() {
    const listEl = document.getElementById("commercials-list");
    if (!listEl) return;
    if (!commercials.length) {
      listEl.innerHTML = '<li class="empty-state">Aún no hay comerciales creados. Agrega uno arriba o carga Datos Demo.</li>';
      return;
    }
    listEl.innerHTML = commercials
      .map(
        (cm) => `
        <li>
          <div>
            ${badgeHtml(cm.name, cm.color)} <span class="code-chip">${WMS.escapeHtml(cm.code)}</span>
            ${cm.sector ? `<small>· ${WMS.escapeHtml(cm.sector)}</small>` : ""}<br/>
            <small class="helper-text">
              ${cm.rack_count || 0} racks · ${cm.product_count || 0} productos · ${cm.route_count || 0} rutas
            </small>
          </div>
          <button type="button" class="btn btn-danger btn-sm" data-del-commercial="${cm.id}" title="Eliminar comercial">🗑️</button>
        </li>
      `
      )
      .join("");
  }

  async function loadCommercials() {
    const { ok, data } = await WMS.api("/api/commercials");
    if (!ok) return;
    commercials = data.commercials || [];
    if (selectedCommercialId && !commercials.some((c) => String(c.id) === String(selectedCommercialId))) {
      selectedCommercialId = "";
    }
    populateAllSelects();
    renderDialogList();
  }

  function bindEvents() {
    const dialog = document.getElementById("commercials-dialog");

    document.getElementById("btn-open-commercials").addEventListener("click", () => {
      renderDialogList();
      dialog.showModal();
    });

    document.getElementById("btn-close-commercials-dialog").addEventListener("click", () => {
      dialog.close();
    });

    document.getElementById("global-commercial-filter").addEventListener("change", async (e) => {
      selectedCommercialId = e.target.value;
      const cm = commercials.find((c) => String(c.id) === String(selectedCommercialId));
      WMS.toast(
        cm ? `Vista sectorizada: ${cm.name}` : "Mostrando toda la bodega (todos los comerciales)",
        "info"
      );
      await WMS.refreshAll();
    });

    // Al elegir un comercial en el modal de Rack, sugerir su color automáticamente
    const rackComSel = document.getElementById("rack-commercial");
    if (rackComSel) {
      rackComSel.addEventListener("change", (e) => {
        const cm = commercials.find((c) => String(c.id) === String(e.target.value));
        if (cm && cm.color) {
          document.getElementById("rack-color").value = cm.color;
        }
      });
    }

    document.getElementById("commercial-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const payload = {
        name: document.getElementById("com-name").value.trim(),
        code: document.getElementById("com-code").value.trim(),
        sector: document.getElementById("com-sector").value.trim(),
        color: document.getElementById("com-color").value,
      };
      const { ok, data } = await WMS.api("/api/commercials", { method: "POST", body: payload });
      if (ok) {
        document.getElementById("commercial-form").reset();
        WMS.toast(`Comercial "${data.commercial.name}" creado.`, "success");
        await WMS.refreshAll();
      } else {
        WMS.toast(data.error || "No se pudo crear el comercial", "error");
      }
    });

    document.getElementById("commercials-list").addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-del-commercial]");
      if (!btn) return;
      const cid = btn.dataset.delCommercial;
      if (!confirm("¿Eliminar este comercial? Sus racks y productos pasarán a General.")) return;
      const { ok } = await WMS.api(`/api/commercials/${cid}`, { method: "DELETE" });
      if (ok) {
        WMS.toast("Comercial eliminado", "info");
        await WMS.refreshAll();
      }
    });
  }

  return {
    bindEvents,
    loadCommercials,
    getSelectedId,
    badgeHtml,
    getAll: () => commercials,
  };
})();
