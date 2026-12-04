window.WMS = window.WMS || {};

WMS.scanner = (function () {
  let qrInstance = null;
  let activeReaderId = null;
  let activeCallbacks = null;
  let running = false;
  let torchOn = false;
  let lastCode = "";
  let lastScanAt = 0;

  function getSupportedFormats() {
    if (typeof Html5QrcodeSupportedFormats === "undefined") return undefined;
    const F = Html5QrcodeSupportedFormats;
    return [
      F.EAN_13,
      F.EAN_8,
      F.UPC_A,
      F.UPC_E,
      F.CODE_128,
      F.CODE_39,
      F.CODE_93,
      F.ITF,
      F.CODABAR,
      F.QR_CODE,
      F.DATA_MATRIX,
      F.PDF_417,
      F.AZTEC,
    ].filter((v) => v !== undefined);
  }

  async function stop() {
    if (qrInstance && running) {
      try {
        await qrInstance.stop();
        await qrInstance.clear();
      } catch (_) {}
    }
    running = false;
    torchOn = false;
    qrInstance = null;

    if (activeCallbacks) {
      const { readerEl, statusEl, btnStart, btnStop, btnTorch } = activeCallbacks;
      if (readerEl) readerEl.classList.add("hidden");
      if (btnStart) btnStart.classList.remove("hidden");
      if (btnStop) btnStop.classList.add("hidden");
      if (btnTorch) {
        btnTorch.classList.add("hidden");
        btnTorch.classList.remove("btn-success");
      }
      if (statusEl) {
        statusEl.textContent = "Cámara detenida. Puedes reactivarla, subir foto o usar pistola USB.";
      }
    }
    activeReaderId = null;
    activeCallbacks = null;
  }

  async function toggleTorch() {
    if (!qrInstance || !running) return;
    try {
      const caps = qrInstance.getRunningTrackCameraCapabilities
        ? qrInstance.getRunningTrackCameraCapabilities()
        : null;
      if (caps && caps.torchFeature && caps.torchFeature().isSupported()) {
        torchOn = !torchOn;
        await caps.torchFeature().apply(torchOn);
        if (activeCallbacks?.btnTorch) {
          activeCallbacks.btnTorch.classList.toggle("btn-success", torchOn);
        }
        return;
      }
    } catch (_) {}
    WMS.toast("Este dispositivo/navegador no permite activar la linterna desde la web.", "info");
  }

  async function start(onDetected, uiOpts = {}) {
    if (running) {
      await stop();
    }

    const readerId = uiOpts.readerId || "camera-reader";
    const readerEl = document.getElementById(readerId);
    const statusEl = document.getElementById(uiOpts.statusId || "camera-status");
    const btnStart = document.getElementById(uiOpts.startBtnId || "btn-start-camera");
    const btnStop = document.getElementById(uiOpts.stopBtnId || "btn-stop-camera");
    const btnTorch = uiOpts.torchBtnId ? document.getElementById(uiOpts.torchBtnId) : null;

    if (typeof Html5Qrcode === "undefined") {
      WMS.toast("La librería de cámara no pudo cargarse (requiere internet la primera vez).", "warning");
      if (statusEl) statusEl.textContent = "Sin librería de cámara: puedes usar pistola USB o ingreso manual.";
      return;
    }

    if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
      if (statusEl) {
        statusEl.textContent =
          "⚠️ Para usar la cámara en red local, abre con HTTPS (USE_SSL=1) o desde localhost en Termux.";
      }
    }

    if (readerEl) readerEl.classList.remove("hidden");
    if (btnStart) btnStart.classList.add("hidden");
    if (btnStop) btnStop.classList.remove("hidden");
    if (statusEl) statusEl.textContent = "Iniciando cámara en alta precisión (1D + QR)...";

    activeReaderId = readerId;
    activeCallbacks = { readerEl, statusEl, btnStart, btnStop, btnTorch };

    try {
      const formats = getSupportedFormats();
      qrInstance = new Html5Qrcode(readerId, {
        formatsToSupport: formats,
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
        verbose: false,
      });

      const scanConfig = {
        fps: 15,
        qrbox: (viewfinderWidth, viewfinderHeight) => ({
          width: Math.max(200, Math.floor(viewfinderWidth * 0.88)),
          height: Math.max(110, Math.floor(viewfinderHeight * 0.48)),
        }),
        disableFlip: false,
        videoConstraints: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      };

      await qrInstance.start(
        { facingMode: "environment" },
        scanConfig,
        (decodedText) => {
          const now = Date.now();
          const clean = String(decodedText || "").trim();
          if (!clean) return;
          if (clean === lastCode && now - lastScanAt < 1800) return;
          lastCode = clean;
          lastScanAt = now;
          WMS.beep(980, 90);
          onDetected(clean);
        },
        () => {}
      );

      running = true;
      if (statusEl) {
        statusEl.textContent = "Cámara activa (EAN-13, Code-128, UPC, QR): centra el código horizontalmente.";
      }

      // Mostrar botón de linterna si la cámara soporta flash
      try {
        const caps = qrInstance.getRunningTrackCameraCapabilities
          ? qrInstance.getRunningTrackCameraCapabilities()
          : null;
        if (btnTorch && caps && caps.torchFeature && caps.torchFeature().isSupported()) {
          btnTorch.classList.remove("hidden");
        }
      } catch (_) {}
    } catch (err) {
      running = false;
      qrInstance = null;
      if (readerEl) readerEl.classList.add("hidden");
      if (btnStart) btnStart.classList.remove("hidden");
      if (btnStop) btnStop.classList.add("hidden");
      if (btnTorch) btnTorch.classList.add("hidden");
      if (statusEl) {
        statusEl.textContent = `No se pudo abrir la cámara (${err?.message || err}). Usa "📸 Foto" o ingreso manual.`;
      }
      WMS.toast("No se pudo iniciar la cámara.", "error");
    }
  }

  /** Respaldo infalible para códigos difíciles: decodifica directamente desde una foto tomada con la cámara nativa */
  async function scanPhotoFile(file, onDetected, readerId = "camera-reader") {
    if (!file) return;

    // 1. Intentar primero con BarcodeDetector nativo del navegador (rápido y muy preciso en Android Chrome)
    if ("BarcodeDetector" in window) {
      try {
        const detector = new window.BarcodeDetector();
        const bitmap = await createImageBitmap(file);
        const results = await detector.detect(bitmap);
        bitmap.close?.();
        if (results && results.length > 0 && results[0].rawValue) {
          const code = String(results[0].rawValue).trim();
          WMS.beep(980, 90);
          onDetected(code);
          return;
        }
      } catch (_) {}
    }

    // 2. Fallback con Html5Qrcode.scanFile
    if (typeof Html5Qrcode !== "undefined") {
      try {
        if (running) await stop();
        const tempScanner = new Html5Qrcode(readerId, {
          formatsToSupport: getSupportedFormats(),
          experimentalFeatures: { useBarCodeDetectorIfSupported: true },
          verbose: false,
        });
        const decoded = await tempScanner.scanFile(file, false);
        tempScanner.clear();
        if (decoded) {
          WMS.beep(980, 90);
          onDetected(String(decoded).trim());
          return;
        }
      } catch (_) {}
    }

    WMS.toast("No se detectó ningún código en la foto. Intenta acercar un poco más con buena luz.", "warning");
  }

  return { start, stop, toggleTorch, scanPhotoFile, getActiveReaderId: () => activeReaderId };
})();
