/* ===================================================================
   PointsTopo — app.js
   Géomètre Topographe — Gestion de points, polyligne, distance, angle
   Convention : X = Est, Y = Nord (affichage Y vers le haut)
   Angle en GRADES (gon), sens horaire positif
=================================================================== */

(function () {
  'use strict';

  /* ---------- STATE ---------- */
  let rawLines = [];        // lignes brutes à traiter (file d'attente)
  let lineQueue = [];        // copie de travail pour la validation séquentielle
  let points = [];           // {nom, x, y}
  let currentErrorIndex = -1;

  let activeTool = null;     // 'polyline' | 'distance' | 'angle' | null
  let polylineSelection = [];   // indices des points cliqués pour la polyligne
  let polylineClosed = false;
  let distanceSelection = [];
  let angleSelection = [];

  // vue du canvas (pan/zoom)
  let view = { scale: 1, offsetX: 0, offsetY: 0 };
  let isPanning = false;
  let panStart = null;
  let lastTouchDist = null;

  /* ---------- DOM ---------- */
  const screenInput = document.getElementById('screen-input');
  const screenCanvas = document.getElementById('screen-canvas');
  const rawInputEl = document.getElementById('raw-input');
  const fileInput = document.getElementById('file-input');
  const fileLabel = document.getElementById('file-label');
  const pointsCountEl = document.getElementById('points-count');
  const btnNext = document.getElementById('btn-next');
  const headerSub = document.getElementById('header-sub');
  const headerCount = document.getElementById('header-count');

  const canvas = document.getElementById('pointsCanvas');
  const ctx = canvas.getContext('2d');
  const canvasWrap = document.getElementById('canvas-wrap');
  const statusBar = document.getElementById('status-bar');
  const btnBack = document.getElementById('btn-back');
  const btnResetView = document.getElementById('btn-reset-view');

  const modalError = document.getElementById('modal-error');
  const errLineText = document.getElementById('err-line-text');
  const errLineFix = document.getElementById('err-line-fix');
  const btnIgnoreLine = document.getElementById('btn-ignore-line');
  const btnFixLine = document.getElementById('btn-fix-line');

  const modalResult = document.getElementById('modal-result');
  const resultTitle = document.getElementById('result-title');
  const resultBody = document.getElementById('result-body');
  const btnResultClose = document.getElementById('btn-result-close');

  const btnAddPoint = document.getElementById('btn-add-point');
  const modalAddPoint = document.getElementById('modal-add-point');
  const addPointNom = document.getElementById('add-point-nom');
  const addPointX = document.getElementById('add-point-x');
  const addPointY = document.getElementById('add-point-y');
  const btnCancelAddPoint = document.getElementById('btn-cancel-add-point');
  const btnConfirmAddPoint = document.getElementById('btn-confirm-add-point');

  const toastEl = document.getElementById('toast');

  /* ---------- UTILS ---------- */
  function toast(msg, ms) {
    toastEl.textContent = msg;
    toastEl.style.display = 'block';
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(() => { toastEl.style.display = 'none'; }, ms || 2200);
  }

  function isNumeric(str) {
    if (typeof str !== 'string' || str.trim() === '') return false;
    return /^-?\d+(\.\d+)?$/.test(str.trim());
  }

  // Parse une ligne -> {ok:true, nom, x, y} ou {ok:false}
  function parseLine(line) {
    const trimmed = line.trim();
    if (trimmed === '') return { ok: null }; // ligne vide -> skip silencieux
    const parts = trimmed.split(/\s+/);
    if (parts.length !== 3) return { ok: false };
    const [nom, xs, ys] = parts;
    if (!isNumeric(xs) || !isNumeric(ys)) return { ok: false };
    return { ok: true, nom: nom, x: parseFloat(xs), y: parseFloat(ys) };
  }

  /* ---------- SCREEN 1: INPUT HANDLERS ---------- */
  fileLabel.addEventListener('click', () => {}); // label triggers input natively

  fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function (ev) {
      const text = ev.target.result;
      rawInputEl.value = text;
      fileLabel.textContent = '📄 ' + file.name;
      updatePreviewCount();
    };
    reader.onerror = function () {
      toast('Erreur de lecture du fichier');
    };
    reader.readAsText(file);
  });

  rawInputEl.addEventListener('input', updatePreviewCount);

  function updatePreviewCount() {
    const lines = rawInputEl.value.split('\n').filter(l => l.trim() !== '');
    pointsCountEl.textContent = lines.length > 0
      ? lines.length + ' ligne(s) saisie(s) — cliquez Suivant pour traiter'
      : '';
  }

  btnNext.addEventListener('click', startProcessing);

  function startProcessing() {
    const text = rawInputEl.value;
    const lines = text.split('\n');
    // garder seulement lignes non vides, avec leur texte original
    lineQueue = lines.map(l => l).filter(l => l.trim() !== '');
    if (lineQueue.length === 0) {
      toast('Aucune ligne à traiter. Saisissez ou importez des points.');
      return;
    }
    points = [];
    processQueue();
  }

  // traite séquentiellement la file ; s'arrête sur la première ligne en erreur
  function processQueue() {
    while (lineQueue.length > 0) {
      const line = lineQueue.shift();
      const res = parseLine(line);
      if (res.ok === null) {
        continue; // ligne vide, ignorée silencieusement
      } else if (res.ok === true) {
        points.push({ nom: res.nom, x: res.x, y: res.y });
      } else {
        // erreur -> ouvrir modal, on remet la ligne en pause (pas dans la queue, gérée par modal)
        showLineError(line);
        return; // on attend la décision utilisateur avant de continuer
      }
    }
    // file vide -> traitement terminé
    finishProcessing();
  }

  function showLineError(line) {
    errLineText.textContent = line;
    errLineFix.value = line;
    modalError.classList.add('active');
    setTimeout(() => errLineFix.focus(), 100);
  }

  btnIgnoreLine.addEventListener('click', () => {
    modalError.classList.remove('active');
    processQueue();
  });

  btnFixLine.addEventListener('click', () => {
    const fixed = errLineFix.value;
    const res = parseLine(fixed);
    if (res.ok === true) {
      points.push({ nom: res.nom, x: res.x, y: res.y });
      modalError.classList.remove('active');
      processQueue();
    } else if (res.ok === null) {
      toast('Ligne vide — utilisez "Ignorer" à la place');
    } else {
      toast('Toujours incorrect : format "Nom X Y" requis');
      errLineText.textContent = fixed;
    }
  });

  // permettre "Entrée" dans le champ de correction
  errLineFix.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      btnFixLine.click();
    }
  });

  function finishProcessing() {
    if (points.length === 0) {
      toast('Aucun point valide trouvé.');
      return;
    }
    toast(points.length + ' point(s) chargé(s) ✓');
    goToCanvasScreen();
  }

  /* ---------- SCREEN SWITCH ---------- */
  function goToCanvasScreen() {
    screenInput.classList.remove('active');
    screenCanvas.classList.add('active');
    headerSub.textContent = 'Visualisation & outils';
    headerCount.textContent = points.length + ' pts';
    resizeCanvas();
    fitView();
    drawAll();
  }

  btnBack.addEventListener('click', () => {
    screenCanvas.classList.remove('active');
    screenInput.classList.add('active');
    headerSub.textContent = 'Saisie des bornes';
    headerCount.textContent = '';
    deactivateTool();
  });

  /* ---------- AJOUT D'UN POINT MANQUANT (depuis l'écran canvas) ---------- */
  btnAddPoint.addEventListener('click', () => {
    addPointNom.value = '';
    addPointX.value = '';
    addPointY.value = '';
    modalAddPoint.classList.add('active');
    setTimeout(() => addPointNom.focus(), 100);
  });

  btnCancelAddPoint.addEventListener('click', () => {
    modalAddPoint.classList.remove('active');
  });

  function tryAddPoint() {
    const nom = addPointNom.value.trim();
    const xs = addPointX.value.trim();
    const ys = addPointY.value.trim();

    if (nom === '') { toast('Le nom de la borne est requis'); addPointNom.focus(); return; }
    if (!isNumeric(xs)) { toast('X doit être un nombre valide'); addPointX.focus(); return; }
    if (!isNumeric(ys)) { toast('Y doit être un nombre valide'); addPointY.focus(); return; }

    points.push({ nom: nom, x: parseFloat(xs), y: parseFloat(ys) });
    modalAddPoint.classList.remove('active');
    headerCount.textContent = points.length + ' pts';
    toast('Point "' + nom + '" ajouté ✓');
    fitView();
    drawAll();
  }

  btnConfirmAddPoint.addEventListener('click', tryAddPoint);

  // Entrée dans n'importe quel champ -> valider (sauf si on veut juste passer au suivant)
  [addPointNom, addPointX, addPointY].forEach((el, i, arr) => {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (i < arr.length - 1) {
          arr[i + 1].focus();
        } else {
          tryAddPoint();
        }
      }
    });
  });

  /* ---------- CANVAS SETUP / RESIZE ---------- */
  function resizeCanvas() {
    const rect = canvasWrap.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    canvas.style.width = rect.width + 'px';
    canvas.style.height = rect.height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', () => { resizeCanvas(); drawAll(); });

  // calcule l'échelle/offset pour que tous les points soient visibles
  function fitView() {
    if (points.length === 0) return;
    const rect = canvasWrap.getBoundingClientRect();
    const pad = 50;
    let minX = Math.min(...points.map(p => p.x));
    let maxX = Math.max(...points.map(p => p.x));
    let minY = Math.min(...points.map(p => p.y));
    let maxY = Math.max(...points.map(p => p.y));
    const spanX = (maxX - minX) || 1;
    const spanY = (maxY - minY) || 1;
    const scaleX = (rect.width - pad * 2) / spanX;
    const scaleY = (rect.height - pad * 2) / spanY;
    view.scale = Math.min(scaleX, scaleY);
    if (!isFinite(view.scale) || view.scale <= 0) view.scale = 1;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    // world->screen : screenX = (x - cx)*scale + width/2 + offsetX
    view.offsetX = rect.width / 2 - cx * view.scale;
    // Y inversé (Y monte vers le haut de l'écran)
    view.offsetY = rect.height / 2 + cy * view.scale;
  }

  function worldToScreen(x, y) {
    return {
      sx: x * view.scale + view.offsetX,
      sy: -y * view.scale + view.offsetY
    };
  }
  function screenToWorld(sx, sy) {
    return {
      x: (sx - view.offsetX) / view.scale,
      y: -(sy - view.offsetY) / view.scale
    };
  }

  /* ---------- DRAWING ---------- */
  function drawAll() {
    const rect = canvasWrap.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);

    // polyligne en cours / fermée
    if (polylineSelection.length > 0) {
      ctx.beginPath();
      polylineSelection.forEach((idx, i) => {
        const p = points[idx];
        const s = worldToScreen(p.x, p.y);
        if (i === 0) ctx.moveTo(s.sx, s.sy); else ctx.lineTo(s.sx, s.sy);
      });
      if (polylineClosed && polylineSelection.length > 2) {
        ctx.closePath();
        ctx.fillStyle = 'rgba(212,175,55,0.15)';
        ctx.fill();
      }
      ctx.strokeStyle = '#d4af37';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // ligne distance
    if (activeTool === 'distance' && distanceSelection.length >= 1) {
      const p0 = points[distanceSelection[0]];
      const s0 = worldToScreen(p0.x, p0.y);
      if (distanceSelection.length === 2) {
        const p1 = points[distanceSelection[1]];
        const s1 = worldToScreen(p1.x, p1.y);
        ctx.beginPath();
        ctx.moveTo(s0.sx, s0.sy);
        ctx.lineTo(s1.sx, s1.sy);
        ctx.strokeStyle = '#6fcf97';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // lignes angle (station -> ref1, station -> ref2)
    if (activeTool === 'angle' && angleSelection.length >= 1) {
      const station = points[angleSelection[0]];
      const sS = worldToScreen(station.x, station.y);
      for (let i = 1; i < angleSelection.length; i++) {
        const p = points[angleSelection[i]];
        const s = worldToScreen(p.x, p.y);
        ctx.beginPath();
        ctx.moveTo(sS.sx, sS.sy);
        ctx.lineTo(s.sx, s.sy);
        ctx.strokeStyle = i === 1 ? '#5dade2' : '#e67e22';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // points
    points.forEach((p, idx) => {
      const s = worldToScreen(p.x, p.y);
      const selected = isSelected(idx);
      ctx.beginPath();
      ctx.arc(s.sx, s.sy, selected ? 7 : 5, 0, Math.PI * 2);
      ctx.fillStyle = selected ? '#ff5c5c' : '#d4af37';
      ctx.fill();
      ctx.strokeStyle = '#0d2818';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#e8eef2';
      ctx.font = '11px Segoe UI, Arial';
      ctx.fillText(p.nom, s.sx + 9, s.sy - 7);
    });
  }

  function isSelected(idx) {
    if (activeTool === 'polyline') return polylineSelection.includes(idx);
    if (activeTool === 'distance') return distanceSelection.includes(idx);
    if (activeTool === 'angle') return angleSelection.includes(idx);
    return false;
  }

  /* ---------- HIT TEST ---------- */
  function findNearestPoint(sx, sy, maxDist) {
    maxDist = maxDist || 22;
    let best = -1, bestD = Infinity;
    points.forEach((p, idx) => {
      const s = worldToScreen(p.x, p.y);
      const d = Math.hypot(s.sx - sx, s.sy - sy);
      if (d < bestD && d <= maxDist) { bestD = d; best = idx; }
    });
    return best;
  }

  /* ---------- TOOLS ---------- */
  const toolButtons = document.querySelectorAll('.tool-btn[data-tool]');
  toolButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const tool = btn.dataset.tool;
      if (activeTool === tool) {
        deactivateTool();
      } else {
        activateTool(tool);
      }
    });
  });

  document.getElementById('tool-clear').addEventListener('click', () => {
    deactivateTool();
    toast('Sélection effacée');
  });

  function activateTool(tool) {
    activeTool = tool;
    polylineSelection = []; polylineClosed = false;
    distanceSelection = [];
    angleSelection = [];
    toolButtons.forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
    updateStatus();
    drawAll();
  }

  function deactivateTool() {
    activeTool = null;
    polylineSelection = []; polylineClosed = false;
    distanceSelection = [];
    angleSelection = [];
    toolButtons.forEach(b => b.classList.remove('active'));
    statusBar.textContent = 'Sélectionnez un outil';
    drawAll();
  }

  function updateStatus() {
    if (activeTool === 'polyline') {
      statusBar.textContent = polylineSelection.length === 0
        ? 'Polyligne : touchez les bornes dans l\'ordre, puis le 1er point pour fermer'
        : 'Polyligne : ' + polylineSelection.length + ' point(s) — touchez le point de départ pour fermer';
    } else if (activeTool === 'distance') {
      statusBar.textContent = distanceSelection.length === 0
        ? 'Distance : touchez le 1er point'
        : 'Distance : touchez le 2ème point';
    } else if (activeTool === 'angle') {
      const labels = ['Angle : touchez la STATION', 'Angle : touchez REF1 (origine)', 'Angle : touchez REF2 (visée)'];
      statusBar.textContent = labels[angleSelection.length] || '';
    }
  }

  /* ---------- CANVAS INTERACTION (tap = select, drag = pan, pinch = zoom) ---------- */
  let touchStartInfo = null;
  const activePointers = new Map(); // pointerId -> {sx, sy}
  let pinchStartDist = null;
  let pinchStartScale = null;
  let pinchStartMid = null;       // point milieu écran au début du pinch
  let pinchStartWorldMid = null;  // point monde correspondant (reste fixe pendant le zoom)

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  function getRectXY(e) {
    const rect = canvas.getBoundingClientRect();
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top };
  }

  function twoPointersArray() {
    return Array.from(activePointers.values());
  }

  function onPointerDown(e) {
    canvas.setPointerCapture(e.pointerId);
    const { sx, sy } = getRectXY(e);
    activePointers.set(e.pointerId, { sx, sy });

    if (activePointers.size === 1) {
      // début possible d'un tap ou d'un pan
      touchStartInfo = { sx, sy, time: Date.now(), moved: false };
      panStart = { sx, sy, offX: view.offsetX, offY: view.offsetY };
      isPanning = true;
    } else if (activePointers.size === 2) {
      // bascule en mode pinch-zoom : on annule le pan/tap simple en cours
      isPanning = false;
      touchStartInfo = null;
      const [p1, p2] = twoPointersArray();
      pinchStartDist = Math.hypot(p2.sx - p1.sx, p2.sy - p1.sy);
      pinchStartScale = view.scale;
      pinchStartMid = { sx: (p1.sx + p2.sx) / 2, sy: (p1.sy + p2.sy) / 2 };
      pinchStartWorldMid = screenToWorld(pinchStartMid.sx, pinchStartMid.sy);
    }
  }

  function onPointerMove(e) {
    if (!activePointers.has(e.pointerId)) return;
    const { sx, sy } = getRectXY(e);
    activePointers.set(e.pointerId, { sx, sy });

    if (activePointers.size >= 2) {
      // PINCH ZOOM
      const [p1, p2] = twoPointersArray();
      const dist = Math.hypot(p2.sx - p1.sx, p2.sy - p1.sy);
      if (pinchStartDist && pinchStartDist > 0) {
        view.scale = pinchStartScale * (dist / pinchStartDist);
        const mid = { sx: (p1.sx + p2.sx) / 2, sy: (p1.sy + p2.sy) / 2 };
        // recentre pour que le point monde sous le milieu des doigts reste fixe
        const after = worldToScreen(pinchStartWorldMid.x, pinchStartWorldMid.y);
        view.offsetX += mid.sx - after.sx;
        view.offsetY += mid.sy - after.sy;
        drawAll();
      }
      return;
    }

    // PAN (un seul doigt / souris)
    if (!isPanning || !panStart) return;
    const dx = sx - panStart.sx, dy = sy - panStart.sy;
    if (Math.hypot(dx, dy) > 6) {
      if (touchStartInfo) touchStartInfo.moved = true;
      view.offsetX = panStart.offX + dx;
      view.offsetY = panStart.offY + dy;
      drawAll();
    }
  }

  function onPointerUp(e) {
    activePointers.delete(e.pointerId);

    if (activePointers.size >= 1) {
      // il reste un doigt posé : on repart sur un pan/tap propre depuis sa position actuelle
      const remaining = twoPointersArray()[0];
      touchStartInfo = { sx: remaining.sx, sy: remaining.sy, time: Date.now(), moved: true };
      panStart = { sx: remaining.sx, sy: remaining.sy, offX: view.offsetX, offY: view.offsetY };
      isPanning = true;
      pinchStartDist = null;
      return;
    }

    // plus aucun doigt
    isPanning = false;
    pinchStartDist = null;
    if (touchStartInfo && !touchStartInfo.moved) {
      handleTap(touchStartInfo.sx, touchStartInfo.sy);
    }
    touchStartInfo = null;
    panStart = null;
  }

  function onWheel(e) {
    e.preventDefault();
    const { sx, sy } = getRectXY(e);
    const before = screenToWorld(sx, sy);
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    view.scale *= factor;
    const after = worldToScreen(before.x, before.y);
    view.offsetX += sx - after.sx;
    view.offsetY += sy - after.sy;
    drawAll();
  }

  btnResetView.addEventListener('click', () => { fitView(); drawAll(); });

  function handleTap(sx, sy) {
    if (!activeTool) return;
    const idx = findNearestPoint(sx, sy);
    if (idx === -1) return;

    if (activeTool === 'polyline') {
      handlePolylineTap(idx);
    } else if (activeTool === 'distance') {
      handleDistanceTap(idx);
    } else if (activeTool === 'angle') {
      handleAngleTap(idx);
    }
  }

  /* ---- POLYLINE ---- */
  function handlePolylineTap(idx) {
    if (polylineClosed) return;
    if (polylineSelection.length >= 3 && idx === polylineSelection[0]) {
      polylineClosed = true;
      computePolylineResult();
      drawAll();
      return;
    }
    if (!polylineSelection.includes(idx)) {
      polylineSelection.push(idx);
    }
    updateStatus();
    drawAll();
  }

  function computePolylineResult() {
    const pts = polylineSelection.map(i => points[i]);
    const n = pts.length;
    // Shoelace formula pour l'aire
    let area2 = 0;
    let perim = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      area2 += (a.x * b.y - b.x * a.y);
      perim += Math.hypot(b.x - a.x, b.y - a.y);
    }
    const area = Math.abs(area2 / 2);

    resultTitle.textContent = '▱ Résultat Polyligne';
    resultBody.innerHTML =
      rowHtml('Sommets', n) +
      rowHtml('Périmètre', perim.toFixed(3) + ' m') +
      rowHtml('Superficie', area.toFixed(3) + ' m²') +
      rowHtml('Superficie', (area / 10000).toFixed(4) + ' ha');
    modalResult.classList.add('active');
  }

  /* ---- DISTANCE ---- */
  function handleDistanceTap(idx) {
    if (distanceSelection.length === 2) distanceSelection = [];
    if (!distanceSelection.includes(idx)) distanceSelection.push(idx);
    updateStatus();
    drawAll();
    if (distanceSelection.length === 2) {
      computeDistanceResult();
    }
  }

  function computeDistanceResult() {
    const p0 = points[distanceSelection[0]];
    const p1 = points[distanceSelection[1]];
    const dx = p1.x - p0.x, dy = p1.y - p0.y;
    const dist = Math.hypot(dx, dy);
    const gisement = computeGisementGon(p0, p1);

    resultTitle.textContent = '📏 Résultat Distance';
    resultBody.innerHTML =
      rowHtml('De', p0.nom) +
      rowHtml('À', p1.nom) +
      rowHtml('ΔX', dx.toFixed(3) + ' m') +
      rowHtml('ΔY', dy.toFixed(3) + ' m') +
      rowHtml('Distance', dist.toFixed(3) + ' m') +
      rowHtml('Gisement', gisement.toFixed(4) + ' gon');
    modalResult.classList.add('active');
  }

  /* ---- ANGLE ---- */
  function handleAngleTap(idx) {
    if (angleSelection.length === 3) angleSelection = [];
    // permettre de re-sélectionner le même point dans des rôles différents,
    // mais éviter doublon strict de clic immédiat sur le même rôle
    angleSelection.push(idx);
    updateStatus();
    drawAll();
    if (angleSelection.length === 3) {
      computeAngleResult();
    }
  }

  // gisement (bearing) en gon, 0 = vers le Nord (Y+), sens horaire positif
  function computeGisementGon(from, to) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    let angleRad = Math.atan2(dx, dy); // atan2(East, North) -> bearing depuis le Nord, horaire
    let gon = angleRad * (200 / Math.PI);
    if (gon < 0) gon += 400;
    return gon;
  }

  function computeAngleResult() {
    const station = points[angleSelection[0]];
    const ref1 = points[angleSelection[1]];
    const ref2 = points[angleSelection[2]];

    const g1 = computeGisementGon(station, ref1);
    const g2 = computeGisementGon(station, ref2);
    let angle = g2 - g1;
    if (angle < 0) angle += 400;
    if (angle >= 400) angle -= 400;

    const dist1 = Math.hypot(ref1.x - station.x, ref1.y - station.y);
    const dist2 = Math.hypot(ref2.x - station.x, ref2.y - station.y);

    resultTitle.textContent = '∠ Résultat Angle';
    resultBody.innerHTML =
      rowHtml('Station', station.nom) +
      rowHtml('Réf 1 (origine)', ref1.nom) +
      rowHtml('Réf 2 (visée)', ref2.nom) +
      rowHtml('Dist. Station→Réf1', dist1.toFixed(3) + ' m') +
      rowHtml('Dist. Station→Réf2', dist2.toFixed(3) + ' m') +
      rowHtml('Gisement→Réf1', g1.toFixed(4) + ' gon') +
      rowHtml('Gisement→Réf2', g2.toFixed(4) + ' gon') +
      rowHtml('Angle (horaire)', angle.toFixed(4) + ' gon');
    modalResult.classList.add('active');
  }

  function rowHtml(label, value) {
    return '<div class="result-row"><span class="lbl">' + label + '</span><span class="val">' + value + '</span></div>';
  }

  btnResultClose.addEventListener('click', () => {
    modalResult.classList.remove('active');
    // reset sélection en cours pour permettre une nouvelle opération
    if (activeTool === 'polyline') { polylineSelection = []; polylineClosed = false; }
    if (activeTool === 'distance') { distanceSelection = []; }
    if (activeTool === 'angle') { angleSelection = []; }
    updateStatus();
    drawAll();
  });

  /* ---------- SERVICE WORKER ---------- */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js');
    });
  }

})();
