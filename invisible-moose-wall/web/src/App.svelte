<script>
  import { onMount, onDestroy } from 'svelte';

  let mode = $state('cameras'); // 'cameras' | 'upload' | 'webcam'
  let samples = $state([]);
  let selectedSample = $state(null);

  // Detector & corridor parameters
  let model = $state('MDV6b-yolov9c.pt');
  let conf = $state(0.30);
  let bufferM = $state(3.0);
  let roadWidthM = $state(6.0);
  let includePeople = $state(false);
  let minHeightPct = $state(0);

  // Active viewport state
  let imageUrl = $state('');
  let imgWidth = $state(1024);
  let imgHeight = $state(683);
  let roadPolygon = $state([]);
  let bufferPolygon = $state([]);
  let detections = $state([]);
  let status = $state('CLEAR');
  let inferenceMs = $state(null);
  let loading = $state(false);
  let errorMsg = $state('');
  let saveState = $state(''); // '' | 'saving' | 'saved'
  let analyzeSeq = 0;
  const analysisCache = new Map();

  // Road polygon interactive editing
  let editRoad = $state(false);
  let draggingIdx = $state(-1);
  let tracing = $state(false);
  let tracePts = $state([]);
  let svgEl = $state(null);

  // Upload state
  let uploadedFile = $state(null);

  // Webcam state
  let webcamActive = $state(false);
  let videoEl = $state(null);
  let webcamStream = null;
  let webcamLoopRunning = false;

  const statusMeta = $derived.by(() => {
    if (status === 'ON_ROAD') {
      return {
        label: 'CRITICAL — MOOSE ON ROAD',
        short: 'ON ROAD',
        cls: 'pill-road',
        color: '#ef4444',
      };
    }
    if (status === 'IN_BUFFER') {
      return {
        label: `WALL BREACHED — WITHIN ${bufferM.toFixed(1)}m`,
        short: `IN ${bufferM.toFixed(1)}m WALL`,
        cls: 'pill-buffer',
        color: '#f59e0b',
      };
    }
    return {
      label: 'INVISIBLE WALL CLEAR',
      short: 'CLEAR',
      cls: 'pill-clear',
      color: '#22c55e',
    };
  });

  const peakConf = $derived(
    detections.length
      ? `${Math.round(Math.max(...detections.map((d) => d.confidence)) * 100)}%`
      : '—'
  );

  function ptsToSvg(pts) {
    return pts.map(([x, y]) => `${(x * 1000).toFixed(1)},${(y * 1000).toFixed(1)}`).join(' ');
  }

  function zoneColor(zone) {
    if (zone === 'ON_ROAD') return '#ef4444';
    if (zone === 'IN_BUFFER') return '#f59e0b';
    return '#22c55e';
  }

  function zoneText(zone) {
    if (zone === 'ON_ROAD') return 'ON ROAD';
    if (zone === 'IN_BUFFER') return `IN ${bufferM.toFixed(1)}m`;
    return 'FOREST';
  }

  async function loadSamples() {
    try {
      const res = await fetch('/api/samples');
      const data = await res.json();
      samples = data.samples || [];
      // Preload sample JPEGs in browser cache for 0ms switching.
      for (const s of samples) {
        const pre = new Image();
        pre.src = s.image_url;
      }
      if (samples.length > 0) {
        await selectSample(samples[0]);
      }
    } catch (e) {
      errorMsg = 'Cannot reach backend API on :8000';
    }
  }

  const activeCameraId = $derived.by(() => {
    if (mode === 'webcam') return 'webcam';
    if (mode === 'upload' && uploadedFile) return uploadedFile.name;
    return selectedSample?.name || null;
  });

  async function persistZone() {
    const cid = activeCameraId;
    if (!cid || roadPolygon.length < 3) return;
    saveState = 'saving';
    try {
      const res = await fetch(`/api/cameras/${encodeURIComponent(cid)}/zone`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          road_polygon: roadPolygon,
          buffer_m: bufferM,
          road_width_m: roadWidthM,
        }),
      });
      if (res.ok) {
        saveState = 'saved';
        if (selectedSample && selectedSample.name === cid) {
          selectedSample.saved_zone = {
            road_polygon: roadPolygon.map((p) => [...p]),
            buffer_polygon: bufferPolygon.map((p) => [...p]),
            buffer_m: bufferM,
            road_width_m: roadWidthM,
          };
        }
      }
    } catch {
      saveState = '';
    }
  }

  function cacheKeyFor(sampleName) {
    return `${sampleName}|${model}|${conf}|${includePeople}|${minHeightPct}`;
  }

  async function selectSample(sample) {
    selectedSample = sample;
    imageUrl = sample.image_url;
    imgWidth = sample.width;
    imgHeight = sample.height;
    const saved = sample.saved_zone;
    if (saved && saved.road_polygon?.length >= 3) {
      roadPolygon = saved.road_polygon.map((p) => [...p]);
      bufferPolygon = (saved.buffer_polygon || []).map((p) => [...p]);
      bufferM = saved.buffer_m ?? 3.0;
      roadWidthM = saved.road_width_m ?? 6.0;
    } else {
      roadPolygon = sample.preset_polygon.map((p) => [...p]);
      bufferPolygon = [];
    }
    saveState = 'saved';
    tracing = false;
    tracePts = [];

    // Use cached detections immediately if available (0ms switch), else clear stale boxes.
    const cached = analysisCache.get(cacheKeyFor(sample.name));
    if (cached) {
      detections = cached.detections;
      status = cached.status;
      inferenceMs = cached.inference_ms;
      loading = false;
      scheduleBufferUpdate();
      return;
    }
    detections = [];
    status = 'CLEAR';
    inferenceMs = null;
    await runSampleAnalysis();
  }

  async function runSampleAnalysis() {
    if (!selectedSample) return;
    const sampleName = selectedSample.name;
    const seq = ++analyzeSeq;
    loading = true;
    errorMsg = '';
    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sample_name: sampleName,
          model,
          conf,
          buffer_m: bufferM,
          road_width_m: roadWidthM,
          include_people: includePeople,
          min_height_pct: minHeightPct,
          road_polygon: roadPolygon.length >= 3 ? roadPolygon : null,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      analysisCache.set(cacheKeyFor(sampleName), {
        detections: data.detections,
        status: data.status,
        inference_ms: data.inference_ms,
      });
      // Ignore stale responses if the user already switched to another camera.
      if (seq !== analyzeSeq) return;
      imgWidth = data.width;
      imgHeight = data.height;
      roadPolygon = data.road_polygon;
      bufferPolygon = data.buffer_polygon;
      detections = data.detections;
      status = data.status;
      inferenceMs = data.inference_ms;
    } catch (e) {
      if (seq === analyzeSeq) errorMsg = String(e);
    } finally {
      if (seq === analyzeSeq) loading = false;
    }
  }

  let bufferTimer = null;
  function scheduleBufferUpdate() {
    if (roadPolygon.length < 3) return;
    clearTimeout(bufferTimer);
    bufferTimer = setTimeout(async () => {
      try {
        const res = await fetch('/api/buffer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            width: imgWidth,
            height: imgHeight,
            road_polygon: roadPolygon,
            buffer_m: bufferM,
            road_width_m: roadWidthM,
            detections,
          }),
        });
        if (!res.ok) return;
        const data = await res.json();
        bufferPolygon = data.buffer_polygon;
        detections = data.detections;
        status = data.status;
      } catch {
        // ignore transient errors during rapid slider drags
      }
    }, 25);
  }

  async function runAutoRoad() {
    if (!selectedSample) return;
    try {
      const res = await fetch('/api/auto-road', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sample_name: selectedSample.name,
          buffer_m: bufferM,
          road_width_m: roadWidthM,
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      roadPolygon = data.road_polygon;
      bufferPolygon = data.buffer_polygon;
      tracing = false;
      tracePts = [];
      scheduleBufferUpdate();
      await persistZone();
    } catch (e) {
      errorMsg = String(e);
    }
  }

  async function resetPreset() {
    if (!selectedSample) return;
    roadPolygon = selectedSample.preset_polygon.map((p) => [...p]);
    tracing = false;
    tracePts = [];
    scheduleBufferUpdate();
    await persistZone();
  }

  // Interactive SVG coordinate helpers
  function eventToNorm(e) {
    const rect = svgEl.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return [Number(x.toFixed(4)), Number(y.toFixed(4))];
  }

  function onSvgClick(e) {
    if (!tracing) return;
    tracePts = [...tracePts, eventToNorm(e)];
  }

  function onVertexPointerDown(idx, e) {
    if (!editRoad || tracing) return;
    e.stopPropagation();
    draggingIdx = idx;
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onSvgPointerMove(e) {
    if (draggingIdx < 0) return;
    const pt = eventToNorm(e);
    roadPolygon = roadPolygon.map((p, i) => (i === draggingIdx ? pt : p));
    scheduleBufferUpdate();
  }

  function onSvgPointerUp() {
    if (draggingIdx >= 0) {
      draggingIdx = -1;
      persistZone();
    }
  }

  async function applyTrace() {
    if (tracePts.length < 3) return;
    roadPolygon = tracePts.map((p) => [...p]);
    tracing = false;
    tracePts = [];
    scheduleBufferUpdate();
    await persistZone();
  }

  // Upload photo handler
  async function handleFileSelect(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    uploadedFile = file;
    imageUrl = URL.createObjectURL(file);
    await analyzeUploadedFile(file, null);
  }

  async function analyzeUploadedFile(file, customPoly) {
    loading = true;
    errorMsg = '';
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('model', model);
      form.append('conf', String(conf));
      form.append('buffer_m', String(bufferM));
      form.append('road_width_m', String(roadWidthM));
      form.append('include_people', String(includePeople));
      form.append('min_height_pct', String(minHeightPct));
      if (customPoly && customPoly.length >= 3) {
        form.append('road_polygon_json', JSON.stringify(customPoly));
      }
      const res = await fetch('/api/analyze-upload', { method: 'POST', body: form });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      imgWidth = data.width;
      imgHeight = data.height;
      roadPolygon = data.road_polygon;
      bufferPolygon = data.buffer_polygon;
      detections = data.detections;
      status = data.status;
      inferenceMs = data.inference_ms;
    } catch (err) {
      errorMsg = String(err);
    } finally {
      loading = false;
    }
  }

  // Webcam loop
  async function startWebcam() {
    errorMsg = '';
    try {
      webcamStream = await navigator.mediaDevices.getUserMedia({ video: { width: 960, height: 540 } });
      webcamActive = true;
      await new Promise((r) => setTimeout(r, 50));
      if (videoEl) {
        videoEl.srcObject = webcamStream;
        await videoEl.play();
        imgWidth = videoEl.videoWidth || 960;
        imgHeight = videoEl.videoHeight || 540;
        // Load saved stationary webcam road zone from disk
        try {
          const zRes = await fetch('/api/cameras/webcam/zone');
          if (zRes.ok) {
            const zData = await zRes.json();
            roadPolygon = zData.road_polygon;
            bufferM = zData.buffer_m ?? 3.0;
            roadWidthM = zData.road_width_m ?? 6.0;
          }
        } catch {
          roadPolygon = [
            [0.35, 0.35],
            [0.65, 0.35],
            [0.85, 0.98],
            [0.15, 0.98],
          ];
        }
        webcamLoopRunning = true;
        runWebcamLoop();
      }
    } catch (e) {
      errorMsg = 'Webcam access denied or unavailable.';
      webcamActive = false;
    }
  }

  function stopWebcam() {
    webcamLoopRunning = false;
    webcamActive = false;
    if (webcamStream) {
      webcamStream.getTracks().forEach((t) => t.stop());
      webcamStream = null;
    }
  }

  async function runWebcamLoop() {
    const canvas = document.createElement('canvas');
    while (webcamLoopRunning && videoEl) {
      if (videoEl.readyState >= 2) {
        canvas.width = videoEl.videoWidth;
        canvas.height = videoEl.videoHeight;
        canvas.getContext('2d').drawImage(videoEl, 0, 0);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
        if (blob && webcamLoopRunning) {
          const form = new FormData();
          form.append('file', blob, 'frame.jpg');
          form.append('model', 'MDV6-yolov10n.pt');
          form.append('conf', String(conf));
          form.append('buffer_m', String(bufferM));
          form.append('road_width_m', String(roadWidthM));
          form.append('include_people', 'true');
          form.append('min_height_pct', String(minHeightPct));
          form.append('road_polygon_json', JSON.stringify(roadPolygon));
          try {
            const res = await fetch('/api/analyze-upload', { method: 'POST', body: form });
            if (res.ok) {
              const data = await res.json();
              bufferPolygon = data.buffer_polygon;
              detections = data.detections;
              status = data.status;
              inferenceMs = data.inference_ms;
            }
          } catch {
            // keep streaming
          }
        }
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  function switchMode(next) {
    if (mode === 'webcam' && next !== 'webcam') stopWebcam();
    mode = next;
    errorMsg = '';
    if (next === 'cameras' && selectedSample) {
      imageUrl = selectedSample.image_url;
      runSampleAnalysis();
    }
  }

  onMount(loadSamples);
  onDestroy(stopWebcam);
</script>

<div class="shell">
  <!-- Top Bar -->
  <header class="topbar">
    <div class="brand">
      <div class="brand-dot" style="background:{statusMeta.color}; box-shadow:0 0 14px {statusMeta.color};"></div>
      <div>
        <div class="eyebrow">FIXATHON PHYSICAL AI &bull; MEGADETECTOR V6</div>
        <h1>Invisible Moose Wall</h1>
      </div>
    </div>

    <nav class="mode-tabs">
      <button class:active={mode === 'cameras'} onclick={() => switchMode('cameras')}>Field Cameras</button>
      <button class:active={mode === 'upload'} onclick={() => switchMode('upload')}>Upload Photo</button>
      <button class:active={mode === 'webcam'} onclick={() => switchMode('webcam')}>Live Webcam</button>
    </nav>

    <div class="status-pill {statusMeta.cls}">
      <span class="pulse" style="background:{statusMeta.color};"></span>
      {statusMeta.label}
    </div>
  </header>

  {#if errorMsg}
    <div class="error-banner">{errorMsg}</div>
  {/if}

  <!-- Main Workspace Grid -->
  <main class="workspace">
    <!-- Left: Camera Viewport -->
    <section class="viewport-col">
      <!-- Camera switcher / Upload bar -->
      <div class="toolbar">
        {#if mode === 'cameras'}
          <div class="pill-group">
            {#each samples as s}
              <button
                class:selected={selectedSample?.name === s.name}
                onclick={() => selectSample(s)}
              >
                {s.label}
              </button>
            {/each}
          </div>
          <div class="toolbar-actions">
            <button class:active-btn={editRoad} onclick={() => { editRoad = !editRoad; tracing = false; tracePts = []; }}>
              {editRoad ? 'Done Editing' : 'Edit Road Zone'}
            </button>
            <button onclick={resetPreset}>Reset</button>
          </div>
        {:else if mode === 'upload'}
          <label class="upload-btn">
            <input type="file" accept="image/*" onchange={handleFileSelect} hidden />
            Choose Trail-Cam Photo
          </label>
          {#if uploadedFile}
            <span class="muted-label">{uploadedFile.name}</span>
            <button class:active-btn={editRoad} onclick={() => { editRoad = !editRoad; }}>
              {editRoad ? 'Done Editing' : 'Edit Road'}
            </button>
          {/if}
        {:else}
          <div class="toolbar-actions">
            {#if !webcamActive}
              <button class="primary-btn" onclick={startWebcam}>Start Live Webcam</button>
            {:else}
              <button class="danger-btn" onclick={stopWebcam}>Stop Webcam</button>
            {/if}
            <button class:active-btn={editRoad} onclick={() => { editRoad = !editRoad; }}>
              {editRoad ? 'Done Editing' : 'Edit Road Zone'}
            </button>
          </div>
          <span class="muted-label">Using fast MDV6-yolov10n.pt (animals + people)</span>
        {/if}
      </div>

      {#if editRoad}
        <div class="edit-hint">
          {#if !tracing}
            <span>Drag any yellow handle (auto-saves per camera), or</span>
            <button onclick={() => { tracing = true; tracePts = []; }}>Trace New Polygon</button>
            {#if mode === 'cameras'}
              <button onclick={runAutoRoad}>One-Time Auto-Detect</button>
            {/if}
          {:else}
            <span>Click 3+ points along the road edges ({tracePts.length} placed)</span>
            <button class="primary-btn" disabled={tracePts.length < 3} onclick={applyTrace}>Save Polygon</button>
            <button onclick={() => { tracing = false; tracePts = []; }}>Cancel</button>
          {/if}
        </div>
      {/if}

      <!-- Viewport Canvas + Vector SVG Overlay -->
      <div class="stage" style="aspect-ratio: {imgWidth} / {imgHeight};">
        {#if mode === 'webcam'}
          <video bind:this={videoEl} autoplay playsinline muted class="stage-media"></video>
          {#if !webcamActive}
            <div class="stage-empty">Click <strong>Start Live Webcam</strong> to test MegaDetector V6 in real time</div>
          {/if}
        {:else if imageUrl}
          <img src={imageUrl} alt="Camera feed" class="stage-media" />
        {:else}
          <div class="stage-empty">Select a camera or upload a photo to begin</div>
        {/if}

        <!-- Retina Vector Overlay -->
        <svg
          bind:this={svgEl}
          class="overlay-svg"
          class:clickable={tracing}
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          onclick={onSvgClick}
          onpointermove={onSvgPointerMove}
          onpointerup={onSvgPointerUp}
        >
          <defs>
            <filter id="wallGlow" x="-10%" y="-10%" width="120%" height="120%">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <!-- Outer Invisible Wall Buffer (hidden in normal view; shown while editing) -->
          {#if editRoad && bufferPolygon.length >= 3}
            <polygon
              points={ptsToSvg(bufferPolygon)}
              fill={statusMeta.color}
              fill-opacity="0.16"
              stroke={statusMeta.color}
              stroke-width="3"
              stroke-dasharray="12 6"
              filter="url(#wallGlow)"
              vector-effect="non-scaling-stroke"
            />
          {/if}

          <!-- Road Surface Polygon -->
          {#if roadPolygon.length >= 3}
            <polygon
              points={ptsToSvg(roadPolygon)}
              fill={status === 'ON_ROAD' ? '#ef4444' : '#94a3b8'}
              fill-opacity={status === 'ON_ROAD' ? '0.24' : '0.16'}
              stroke="rgba(255,255,255,0.45)"
              stroke-width="1.5"
              vector-effect="non-scaling-stroke"
            />
          {/if}

          <!-- Editable Road Vertices -->
          {#if editRoad && !tracing}
            {#each roadPolygon as pt, idx}
              <circle
                cx={pt[0] * 1000}
                cy={pt[1] * 1000}
                r="8"
                fill="#fbbf24"
                stroke="#070b0f"
                stroke-width="2.5"
                class="vertex-handle"
                onpointerdown={(e) => onVertexPointerDown(idx, e)}
              />
            {/each}
          {/if}

          <!-- In-progress manual trace -->
          {#if tracing && tracePts.length > 0}
            <polyline
              points={ptsToSvg(tracePts)}
              fill="none"
              stroke="#fbbf24"
              stroke-width="2.5"
              vector-effect="non-scaling-stroke"
            />
            {#each tracePts as pt}
              <circle cx={pt[0] * 1000} cy={pt[1] * 1000} r="7" fill="#fbbf24" stroke="#070b0f" stroke-width="2" />
            {/each}
          {/if}

          <!-- MegaDetector V6 Bounding Boxes & Ground Footpoints -->
          {#each detections as d}
            {@const x1 = d.bbox[0] * 1000}
            {@const y1 = d.bbox[1] * 1000}
            {@const x2 = d.bbox[2] * 1000}
            {@const y2 = d.bbox[3] * 1000}
            {@const col = zoneColor(d.zone)}
            {@const cl = Math.min(28, (x2 - x1) * 0.18, (y2 - y1) * 0.18)}
            <rect
              x={x1}
              y={y1}
              width={x2 - x1}
              height={y2 - y1}
              fill={col}
              fill-opacity="0.08"
              stroke={col}
              stroke-opacity="0.55"
              stroke-width="1.5"
              vector-effect="non-scaling-stroke"
            />
            <!-- Corner Brackets -->
            <path
              d="M {x1} {y1 + cl} L {x1} {y1} L {x1 + cl} {y1}
                 M {x2 - cl} {y1} L {x2} {y1} L {x2} {y1 + cl}
                 M {x1} {y2 - cl} L {x1} {y2} L {x1 + cl} {y2}
                 M {x2 - cl} {y2} L {x2} {y2} L {x2} {y2 - cl}"
              fill="none"
              stroke={col}
              stroke-width="3.5"
              vector-effect="non-scaling-stroke"
            />
            <!-- Footpoint Target Ring -->
            <circle
              cx={d.footpoint[0] * 1000}
              cy={d.footpoint[1] * 1000}
              r="9"
              fill="none"
              stroke={col}
              stroke-width="2.5"
              vector-effect="non-scaling-stroke"
            />
            <circle cx={d.footpoint[0] * 1000} cy={d.footpoint[1] * 1000} r="4" fill="#ffffff" />
          {/each}
        </svg>

        <!-- HTML Floating Pill Labels (crisp text regardless of aspect ratio) -->
        {#each detections as d}
          {@const col = zoneColor(d.zone)}
          <div
            class="det-pill"
            style="left:{d.bbox[0] * 100}%; top:{Math.max(2, d.bbox[1] * 100)}%; border-color:{col};"
          >
            <span class="dot" style="background:{col};"></span>
            <span class="det-pill-cls">{d.class_name}</span>
            <span class="det-pill-conf">{Math.round(d.confidence * 100)}%</span>
            <span class="det-pill-zone" style="color:{col};">{zoneText(d.zone)}</span>
          </div>
        {/each}

        {#if loading}
          <div class="loading-chip">Running MegaDetector V6…</div>
        {/if}
      </div>

      <!-- KPI Strip -->
      <div class="kpi-row">
        <div class="kpi">
          <span class="kpi-k">Corridor State</span>
          <strong class="kpi-v" style="color:{statusMeta.color};">{statusMeta.short}</strong>
        </div>
        <div class="kpi">
          <span class="kpi-k">Animals</span>
          <strong class="kpi-v">{detections.length}</strong>
        </div>
        <div class="kpi">
          <span class="kpi-k">Peak Confidence</span>
          <strong class="kpi-v">{peakConf}</strong>
        </div>
        <div class="kpi">
          <span class="kpi-k">Inference</span>
          <strong class="kpi-v">{inferenceMs != null ? `${Math.round(inferenceMs)} ms` : '—'}</strong>
        </div>
      </div>
    </section>

    <!-- Right: Inspector Sidebar -->
    <aside class="inspector">
      <div class="card">
        <div class="card-head-row">
          <div class="card-title" style="margin-bottom:0;">Invisible Wall Buffer</div>
          {#if saveState === 'saved'}
            <span class="saved-badge">Saved</span>
          {:else if saveState === 'saving'}
            <span class="saved-badge">Saving…</span>
          {/if}
        </div>
        <div class="control">
          <div class="control-head">
            <span>Buffer from road</span>
            <span class="mono">{bufferM.toFixed(1)} m</span>
          </div>
          <input
            type="range"
            min="0"
            max="8"
            step="0.5"
            bind:value={bufferM}
            oninput={scheduleBufferUpdate}
            onchange={persistZone}
          />
        </div>
        <div class="control">
          <div class="control-head">
            <span>Road width scale</span>
            <span class="mono">{roadWidthM.toFixed(1)} m</span>
          </div>
          <input
            type="range"
            min="3"
            max="12"
            step="0.5"
            bind:value={roadWidthM}
            oninput={scheduleBufferUpdate}
            onchange={persistZone}
          />
        </div>
      </div>

      <div class="card">
        <div class="card-title">MegaDetector V6</div>
        <div class="seg-model">
          <button
            class:active={model === 'MDV6b-yolov9c.pt'}
            onclick={() => {
              model = 'MDV6b-yolov9c.pt';
              if (mode === 'cameras') runSampleAnalysis();
              else if (uploadedFile) analyzeUploadedFile(uploadedFile, roadPolygon);
            }}
          >
            Accurate<small>YOLOv9c</small>
          </button>
          <button
            class:active={model === 'MDV6-yolov10n.pt'}
            onclick={() => {
              model = 'MDV6-yolov10n.pt';
              if (mode === 'cameras') runSampleAnalysis();
              else if (uploadedFile) analyzeUploadedFile(uploadedFile, roadPolygon);
            }}
          >
            Fast<small>YOLOv10n</small>
          </button>
        </div>

        <div class="control">
          <div class="control-head">
            <span>Confidence threshold</span>
            <span class="mono">{Math.round(conf * 100)}%</span>
          </div>
          <input
            type="range"
            min="0.15"
            max="0.90"
            step="0.05"
            bind:value={conf}
            onchange={() => {
              if (mode === 'cameras') runSampleAnalysis();
              else if (uploadedFile) analyzeUploadedFile(uploadedFile, roadPolygon);
            }}
          />
        </div>

        <div class="control">
          <div class="control-head">
            <span>Min size filter</span>
            <span class="mono">{minHeightPct}%</span>
          </div>
          <input
            type="range"
            min="0"
            max="50"
            step="2"
            bind:value={minHeightPct}
            onchange={() => {
              if (mode === 'cameras') runSampleAnalysis();
              else if (uploadedFile) analyzeUploadedFile(uploadedFile, roadPolygon);
            }}
          />
        </div>

        <label class="toggle-row">
          <input
            type="checkbox"
            bind:checked={includePeople}
            onchange={() => {
              if (mode === 'cameras') runSampleAnalysis();
              else if (uploadedFile) analyzeUploadedFile(uploadedFile, roadPolygon);
            }}
          />
          <span>Also detect people</span>
        </label>
      </div>

      <div class="card">
        <div class="card-title">Detections ({detections.length})</div>
        {#if detections.length === 0}
          <div class="empty-list">No wildlife detected above {Math.round(conf * 100)}%.</div>
        {:else}
          <div class="det-list">
            {#each detections as d}
              {@const col = zoneColor(d.zone)}
              <div class="det-item">
                <div>
                  <div class="det-name">{d.class_name} <span class="mono">{Math.round(d.confidence * 100)}%</span></div>
                  <div class="det-sub">Height {d.height_pct}% &bull; Foot ({Math.round(d.footpoint[0] * 100)}%, {Math.round(d.footpoint[1] * 100)}%)</div>
                </div>
                <span class="det-tag" style="color:{col}; background:{col}22; border:1px solid {col}55;">
                  {zoneText(d.zone)}
                </span>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </aside>
  </main>
</div>

<style>
  .shell {
    max-width: 1400px;
    margin: 0 auto;
    padding: 1.25rem 1.5rem 2.5rem;
  }

  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.9rem 1.25rem;
    background: rgba(14, 21, 29, 0.85);
    backdrop-filter: blur(12px);
    border: 1px solid var(--border);
    border-radius: 16px;
    margin-bottom: 1.15rem;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 0.85rem;
  }

  .brand-dot {
    width: 11px;
    height: 11px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .eyebrow {
    font-size: 0.68rem;
    letter-spacing: 0.13em;
    color: var(--muted);
    font-weight: 600;
  }

  h1 {
    margin: 0.1rem 0 0;
    font-size: 1.25rem;
    font-weight: 700;
    letter-spacing: -0.01em;
  }

  .mode-tabs {
    display: flex;
    gap: 0.3rem;
    background: var(--bg);
    padding: 0.28rem;
    border-radius: 10px;
    border: 1px solid var(--border);
  }

  .mode-tabs button {
    background: transparent;
    border: none;
    color: var(--muted);
    padding: 0.45rem 0.9rem;
    border-radius: 7px;
    font-size: 0.84rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .mode-tabs button.active {
    background: var(--surface-2);
    color: var(--text);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.46rem 0.9rem;
    border-radius: 999px;
    font-size: 0.78rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    white-space: nowrap;
  }

  .pill-clear { background: rgba(34, 197, 94, 0.14); color: #4ade80; border: 1px solid rgba(34, 197, 94, 0.35); }
  .pill-buffer { background: rgba(245, 158, 11, 0.16); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.42); }
  .pill-road { background: rgba(239, 68, 68, 0.18); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.48); }

  .pulse {
    width: 8px;
    height: 8px;
    border-radius: 50%;
  }

  .error-banner {
    background: rgba(239, 68, 68, 0.14);
    border: 1px solid rgba(239, 68, 68, 0.4);
    color: #fca5a5;
    padding: 0.65rem 1rem;
    border-radius: 10px;
    margin-bottom: 1rem;
    font-size: 0.85rem;
  }

  .workspace {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 330px;
    gap: 1.15rem;
    align-items: start;
  }

  @media (max-width: 980px) {
    .workspace { grid-template-columns: 1fr; }
    .topbar { flex-wrap: wrap; }
  }

  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.6rem;
    margin-bottom: 0.7rem;
  }

  .pill-group,
  .toolbar-actions {
    display: flex;
    gap: 0.4rem;
    flex-wrap: wrap;
  }

  .toolbar button,
  .upload-btn,
  .edit-hint button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    padding: 0.44rem 0.82rem;
    border-radius: 9px;
    font-size: 0.82rem;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .toolbar button:hover,
  .upload-btn:hover {
    border-color: var(--border-strong);
    background: var(--surface-2);
  }

  .pill-group button.selected {
    background: rgba(34, 197, 94, 0.15);
    border-color: rgba(34, 197, 94, 0.45);
    color: #86efac;
  }

  button.active-btn {
    background: rgba(245, 158, 11, 0.16);
    border-color: rgba(245, 158, 11, 0.5);
    color: #fcd34d;
  }

  button.primary-btn {
    background: var(--emerald);
    color: #052e16;
    border-color: transparent;
    font-weight: 700;
  }

  button.danger-btn {
    background: rgba(239, 68, 68, 0.2);
    border-color: rgba(239, 68, 68, 0.5);
    color: #fca5a5;
  }

  .muted-label {
    font-size: 0.8rem;
    color: var(--muted);
  }

  .edit-hint {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.5rem 0.85rem;
    margin-bottom: 0.7rem;
    background: rgba(245, 158, 11, 0.1);
    border: 1px solid rgba(245, 158, 11, 0.3);
    border-radius: 10px;
    font-size: 0.82rem;
    color: #fde68a;
  }

  .stage {
    position: relative;
    width: 100%;
    background: #0a1016;
    border-radius: 16px;
    overflow: hidden;
    border: 1px solid var(--border);
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.45);
  }

  .stage-media {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .stage-empty {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: var(--muted);
    font-size: 0.92rem;
  }

  .overlay-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  .overlay-svg.clickable {
    cursor: crosshair;
  }

  .vertex-handle {
    cursor: grab;
  }

  .vertex-handle:active {
    cursor: grabbing;
  }

  .det-pill {
    position: absolute;
    transform: translateY(-115%);
    display: inline-flex;
    align-items: center;
    gap: 0.42rem;
    padding: 0.24rem 0.6rem;
    border-radius: 999px;
    background: rgba(9, 14, 20, 0.84);
    backdrop-filter: blur(8px);
    border: 1px solid;
    font-size: 0.74rem;
    font-weight: 600;
    pointer-events: none;
    white-space: nowrap;
  }

  .det-pill .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
  }

  .det-pill-cls { text-transform: capitalize; color: #f8fafc; }
  .det-pill-conf { font-family: 'JetBrains Mono', monospace; color: var(--muted); }
  .det-pill-zone { font-weight: 700; letter-spacing: 0.03em; }

  .loading-chip {
    position: absolute;
    right: 12px;
    bottom: 12px;
    background: rgba(9, 14, 20, 0.85);
    border: 1px solid var(--border-strong);
    padding: 0.35rem 0.7rem;
    border-radius: 999px;
    font-size: 0.75rem;
    color: var(--muted);
  }

  .kpi-row {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.7rem;
    margin-top: 0.85rem;
  }

  .kpi {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 0.75rem 0.95rem;
  }

  .kpi-k {
    display: block;
    font-size: 0.69rem;
    text-transform: uppercase;
    letter-spacing: 0.09em;
    color: var(--muted);
    font-weight: 600;
  }

  .kpi-v {
    display: block;
    margin-top: 0.2rem;
    font-size: 1.18rem;
    font-weight: 700;
    font-family: 'JetBrains Mono', monospace;
  }

  .inspector {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }

  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.05rem;
  }

  .card-title {
    font-size: 0.72rem;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--muted);
    font-weight: 700;
    margin-bottom: 0.8rem;
  }

  .card-head-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.8rem;
  }

  .saved-badge {
    font-size: 0.68rem;
    font-weight: 600;
    color: #4ade80;
    background: rgba(34, 197, 94, 0.12);
    border: 1px solid rgba(34, 197, 94, 0.3);
    padding: 0.14rem 0.5rem;
    border-radius: 999px;
  }

  .control {
    margin-bottom: 0.85rem;
  }

  .control:last-child {
    margin-bottom: 0;
  }

  .control-head {
    display: flex;
    justify-content: space-between;
    font-size: 0.82rem;
    color: #cbd5e1;
    margin-bottom: 0.32rem;
  }

  .mono {
    font-family: 'JetBrains Mono', monospace;
    color: var(--text);
  }

  .seg-model {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.45rem;
    margin-bottom: 0.9rem;
  }

  .seg-model button {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 0.5rem;
    border-radius: 10px;
    background: var(--bg);
    border: 1px solid var(--border);
    color: var(--muted);
    font-weight: 600;
    font-size: 0.82rem;
    cursor: pointer;
  }

  .seg-model button small {
    font-size: 0.7rem;
    font-weight: 500;
    opacity: 0.75;
  }

  .seg-model button.active {
    background: rgba(34, 197, 94, 0.14);
    border-color: rgba(34, 197, 94, 0.45);
    color: #bbf7d0;
  }

  .toggle-row {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    font-size: 0.83rem;
    color: #cbd5e1;
    cursor: pointer;
    margin-top: 0.25rem;
  }

  .det-list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .det-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.6rem 0.72rem;
    background: rgba(255, 255, 255, 0.025);
    border: 1px solid var(--border);
    border-radius: 10px;
  }

  .det-name {
    font-size: 0.85rem;
    font-weight: 600;
    text-transform: capitalize;
  }

  .det-sub {
    font-size: 0.72rem;
    color: var(--muted);
    margin-top: 0.12rem;
  }

  .det-tag {
    font-size: 0.69rem;
    font-weight: 700;
    padding: 0.22rem 0.55rem;
    border-radius: 999px;
    white-space: nowrap;
  }

  .empty-list {
    font-size: 0.82rem;
    color: var(--muted);
  }
</style>
