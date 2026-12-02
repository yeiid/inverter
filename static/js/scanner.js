window.WMS = window.WMS || {};

WMS.scanner = (function () {
  let qrInstance = null;
  let running = false;
  let lastCode = "";
  let lastScanAt = 0;

  async function start(onDetected) {
    const readerEl = document.getElementById("camera-reader");
    const statusEl = document.getElementById("camera-status");
    const btnStart = document.getElementById("btn-start-camera");
    const btnStop = document.getElementById("btn-stop-camera");

    if (typeof Html5Qrcode === "undefined") {
      WMS.toast("La librería de cámara no pudo cargarse (requiere internet la primera vez).", "warning");
      statusEl.textContent = "Sin librería de cámara: puedes usar pistola USB o ingreso manual.";
      return;
    }

    if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
      statusEl.textContent =
        "⚠️ Para usar la cámara desde otro dispositivo en red local, abre el servidor con HTTPS (USE_SSL=1) o desde localhost en Termux.";
    }

    readerEl.classList.remove("hidden");
    btnStart.classList.add("hidden");
    btnStop.classList.remove("hidden");
    statusEl.textContent = "Iniciando cámara...";

    try {
      qrInstance = new Html5Qrcode("camera-reader");
      await qrInstance.start(
        { facingMode: "environment" },
        {
          fps: 10,
          qrbox: { width: 250, height: 140 },
          aspectRatio: 1.5,
        },
        (decodedText) => {
          const now = Date.now();
          if (decodedText === lastCode && now - lastScanAt < 2000) return;
          lastCode = decodedText;
          lastScanAt = now;
          WMS.beep(980, 90);
          onDetected(decodedText);
        },
        () => {}
      );
      running = true;
      statusEl.textContent = "Cámara activa: apunta al código de barras del producto.";
    } catch (err) {
      running = false;
      readerEl.classList.add("hidden");
      btnStart.classList.remove("hidden");
      btnStop.classList.add("hidden");
      statusEl.textContent = `No se pudo abrir la cámara (${err?.message || err}). Puedes ingresar el código manualmente.`;
      WMS.toast("No se pudo iniciar la cámara.", "error");
    }
  }

  async function stop() {
    const readerEl = document.getElementById("camera-reader");
    const statusEl = document.getElementById("camera-status");
    const btnStart = document.getElementById("btn-start-camera");
    const btnStop = document.getElementById("btn-stop-camera");

    if (qrInstance && running) {
      try {
        await qrInstance.stop();
        await qrInstance.clear();
      } catch (_) {}
    }
    running = false;
    qrInstance = null;
    readerEl.classList.add("hidden");
    btnStart.classList.remove("hidden");
    btnStop.classList.add("hidden");
    statusEl.textContent = "Cámara detenida. Puedes reactivarla o escanear con pistola USB.";
  }

  return { start, stop };
})();
