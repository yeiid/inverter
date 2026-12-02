window.WMS = window.WMS || {};

WMS.scanner = (function () {
  let qrInstance = null;
  let activeReaderId = null;
  let activeCallbacks = null;
  let running = false;
  let lastCode = "";
  let lastScanAt = 0;

  async function stop() {
    if (qrInstance && running) {
      try {
        await qrInstance.stop();
        await qrInstance.clear();
      } catch (_) {}
    }
    running = false;
    qrInstance = null;

    if (activeCallbacks) {
      const { readerEl, statusEl, btnStart, btnStop } = activeCallbacks;
      if (readerEl) readerEl.classList.add("hidden");
      if (btnStart) btnStart.classList.remove("hidden");
      if (btnStop) btnStop.classList.add("hidden");
      if (statusEl) {
        statusEl.textContent = "Cámara detenida. Puedes reactivarla o escanear con pistola USB.";
      }
    }
    activeReaderId = null;
    activeCallbacks = null;
  }

  async function start(onDetected, uiOpts = {}) {
    // Si ya había otra cámara abierta en otra pestaña, detenerla primero
    if (running) {
      await stop();
    }

    const readerId = uiOpts.readerId || "camera-reader";
    const readerEl = document.getElementById(readerId);
    const statusEl = document.getElementById(uiOpts.statusId || "camera-status");
    const btnStart = document.getElementById(uiOpts.startBtnId || "btn-start-camera");
    const btnStop = document.getElementById(uiOpts.stopBtnId || "btn-stop-camera");

    if (typeof Html5Qrcode === "undefined") {
      WMS.toast("La librería de cámara no pudo cargarse (requiere internet la primera vez).", "warning");
      if (statusEl) statusEl.textContent = "Sin librería de cámara: puedes usar pistola USB o ingreso manual.";
      return;
    }

    if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
      if (statusEl) {
        statusEl.textContent =
          "⚠️ Para usar la cámara desde otro dispositivo en red local, abre el servidor con HTTPS (USE_SSL=1) o desde localhost en Termux.";
      }
    }

    if (readerEl) readerEl.classList.remove("hidden");
    if (btnStart) btnStart.classList.add("hidden");
    if (btnStop) btnStop.classList.remove("hidden");
    if (statusEl) statusEl.textContent = "Iniciando cámara...";

    activeReaderId = readerId;
    activeCallbacks = { readerEl, statusEl, btnStart, btnStop };

    try {
      qrInstance = new Html5Qrcode(readerId);
      await qrInstance.start(
        { facingMode: "environment" },
        {
          fps: 10,
          qrbox: { width: 250, height: 150 },
          aspectRatio: 1.5,
        },
        (decodedText) => {
          const now = Date.now();
          if (decodedText === lastCode && now - lastScanAt < 1800) return;
          lastCode = decodedText;
          lastScanAt = now;
          WMS.beep(980, 90);
          onDetected(decodedText);
        },
        () => {}
      );
      running = true;
      if (statusEl) statusEl.textContent = "Cámara activa: apunta al QR o código de barras del producto.";
    } catch (err) {
      running = false;
      qrInstance = null;
      if (readerEl) readerEl.classList.add("hidden");
      if (btnStart) btnStart.classList.remove("hidden");
      if (btnStop) btnStop.classList.add("hidden");
      if (statusEl) {
        statusEl.textContent = `No se pudo abrir la cámara (${err?.message || err}). Puedes ingresar el código manualmente.`;
      }
      WMS.toast("No se pudo iniciar la cámara.", "error");
    }
  }

  return { start, stop, getActiveReaderId: () => activeReaderId };
})();
