window.WMS = window.WMS || {};

WMS.loadDashboard = async function () {
  const comId = WMS.commercials ? WMS.commercials.getSelectedId() : "";
  const qs = comId ? `?commercial_id=${encodeURIComponent(comId)}` : "";
  const { ok, data } = await WMS.api(`/api/dashboard${qs}`);
  if (!ok) return;
  document.getElementById("kpi-products").textContent = data.total_products;
  document.getElementById("kpi-stock").textContent = data.total_stock;
  document.getElementById("kpi-located").textContent = `${data.located_products}/${data.total_products}`;
  document.getElementById("kpi-racks").textContent = data.total_racks;
  document.getElementById("kpi-routes").textContent = data.total_routes;
};

WMS.refreshAll = async function () {
  await WMS.commercials.loadCommercials();
  await Promise.all([
    WMS.loadDashboard(),
    WMS.racks2d.loadWarehouse(),
    WMS.inventory.loadProducts(),
    WMS.routesExcel.loadRoutes(),
    WMS.digitalTwin.loadRoutes(),
  ]);
};

document.addEventListener("DOMContentLoaded", async () => {
  WMS.initDialogFallbacks();

  // Navegación por pestañas
  const tabs = document.querySelectorAll(".tab");
  const panels = document.querySelectorAll(".tab-panel");
  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.dataset.tab;
      tabs.forEach((t) => {
        const active = t === tab;
        t.classList.toggle("active", active);
        t.setAttribute("aria-selected", String(active));
      });
      panels.forEach((p) => p.classList.toggle("active", p.id === `tab-${target}`));
    });
  });

  // Botón de datos demo
  document.getElementById("btn-seed-demo").addEventListener("click", async () => {
    const { ok, data } = await WMS.api("/api/warehouse/seed-demo", { method: "POST" });
    if (ok && data.seeded) {
      WMS.toast(
        `Demo cargada: ${data.commercials_created || 3} comerciales, ${data.racks_created} racks 2D y ${data.products_created} productos.`,
        "success"
      );
      await WMS.refreshAll();
    } else {
      WMS.toast(data.message || "La bodega ya tiene datos cargados.", "info");
    }
  });

  WMS.commercials.bindEvents();
  WMS.inventory.bindEvents();
  WMS.racks2d.bindEvents();
  WMS.routesExcel.bindEvents();
  WMS.digitalTwin.bindEvents();

  await WMS.refreshAll();
});
