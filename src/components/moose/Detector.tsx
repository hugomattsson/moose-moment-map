import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Radio, RefreshCw, Send, Sliders, Upload, Video, VideoOff } from 'lucide-react';

type ZoneStatus = 'ON_ROAD' | 'IN_BUFFER' | 'CLEAR';
type Mode = 'cameras' | 'upload' | 'webcam';

interface Detection {
  track_id: number;
  class_name: string;
  confidence: number;
  bbox: [number, number, number, number];
  footpoint: [number, number];
  height_pct: number;
  zone: ZoneStatus;
}

interface SavedZone {
  road_polygon: [number, number][];
  buffer_polygon?: [number, number][];
  buffer_m: number;
  road_width_m: number;
}

interface SampleCamera {
  name: string;
  label: string;
  width: number;
  height: number;
  image_url: string;
  saved_zone: SavedZone;
  preset_polygon: [number, number][];
}

interface CachedAnalysis {
  detections: Detection[];
  status: ZoneStatus;
  inference_ms: number;
}

const DEFAULT_API =
  (import.meta.env['VITE_DETECTOR_API_URL'] as string | undefined)?.replace(/\/$/, '') ||
  'http://127.0.0.1:8000';

function ptsToSvg(pts: [number, number][]): string {
  return pts.map(([x, y]) => `${(x * 1000).toFixed(1)},${(y * 1000).toFixed(1)}`).join(' ');
}

function zoneColor(zone: ZoneStatus): string {
  if (zone === 'ON_ROAD') return '#ef4444';
  if (zone === 'IN_BUFFER') return '#f59e0b';
  return '#22c55e';
}

export default function Detector() {
  const [apiBase, setApiBase] = useState<string>(DEFAULT_API);
  const [mode, setMode] = useState<Mode>('cameras');
  const [samples, setSamples] = useState<SampleCamera[]>([]);
  const [selectedSample, setSelectedSample] = useState<SampleCamera | null>(null);

  // MegaDetector V6 & corridor controls
  const [model, setModel] = useState<string>('MDV6b-yolov9c.pt');
  const [conf, setConf] = useState<number>(0.3);
  const [bufferM, setBufferM] = useState<number>(3.0);
  const [roadWidthM, setRoadWidthM] = useState<number>(6.0);
  const [includePeople, setIncludePeople] = useState<boolean>(false);
  const [minHeightPct, setMinHeightPct] = useState<number>(0);

  // Viewport state
  const [imageUrl, setImageUrl] = useState<string>('');
  const [imgWidth, setImgWidth] = useState<number>(1024);
  const [imgHeight, setImgHeight] = useState<number>(683);
  const [roadPolygon, setRoadPolygon] = useState<[number, number][]>([]);
  const [bufferPolygon, setBufferPolygon] = useState<[number, number][]>([]);
  const [detections, setDetections] = useState<Detection[]>([]);
  const [status, setStatus] = useState<ZoneStatus>('CLEAR');
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [saveState, setSaveState] = useState<'' | 'saving' | 'saved'>('');

  // Road editing
  const [editRoad, setEditRoad] = useState<boolean>(false);
  const [draggingIdx, setDraggingIdx] = useState<number>(-1);
  const [tracing, setTracing] = useState<boolean>(false);
  const [tracePts, setTracePts] = useState<[number, number][]>([]);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Upload & webcam
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [webcamActive, setWebcamActive] = useState<boolean>(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const webcamRunningRef = useRef<boolean>(false);

  // Push-to-map integration (calls /api/public/trailcam-ingest)
  const [ingestToken, setIngestToken] = useState<string>('');
  const [ingestMsg, setIngestMsg] = useState<string>('');
  const [sendingToMap, setSendingToMap] = useState<boolean>(false);

  const analyzeSeqRef = useRef<number>(0);
  const cacheRef = useRef<Map<string, CachedAnalysis>>(new Map());
  const bufferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeCameraId = useMemo(() => {
    if (mode === 'webcam') return 'webcam';
    if (mode === 'upload' && uploadedFile) return uploadedFile.name;
    return selectedSample?.name ?? null;
  }, [mode, uploadedFile, selectedSample]);

  const statusMeta = useMemo(() => {
    if (status === 'ON_ROAD') {
      return {
        label: 'CRITICAL — MOOSE ON ROAD',
        short: 'ON ROAD',
        color: '#ef4444',
        badgeClass: 'bg-red-500/20 text-red-400 border-red-500/50',
      };
    }
    if (status === 'IN_BUFFER') {
      return {
        label: `WALL BREACHED — WITHIN ${bufferM.toFixed(1)}m`,
        short: `IN ${bufferM.toFixed(1)}m`,
        color: '#f59e0b',
        badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/50',
      };
    }
    return {
      label: 'INVISIBLE WALL CLEAR',
      short: 'CLEAR',
      color: '#22c55e',
      badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40',
    };
  }, [status, bufferM]);

  const peakConf = useMemo(() => {
    if (!detections.length) return '—';
    return `${Math.round(Math.max(...detections.map((d) => d.confidence)) * 100)}%`;
  }, [detections]);

  const zoneText = useCallback(
    (z: ZoneStatus) => {
      if (z === 'ON_ROAD') return 'ON ROAD';
      if (z === 'IN_BUFFER') return `IN ${bufferM.toFixed(1)}m`;
      return 'FOREST';
    },
    [bufferM]
  );

  const cacheKey = useCallback(
    (sampleName: string, m = model, c = conf, p = includePeople, h = minHeightPct) =>
      `${sampleName}|${m}|${c}|${p}|${h}`,
    [model, conf, includePeople, minHeightPct]
  );

  const persistZone = useCallback(
    async (poly: [number, number][], buf: number, rw: number, bufPoly?: [number, number][]) => {
      if (!activeCameraId || poly.length < 3) return;
      setSaveState('saving');
      try {
        const res = await fetch(`${apiBase}/api/cameras/${encodeURIComponent(activeCameraId)}/zone`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            road_polygon: poly,
            buffer_m: buf,
            road_width_m: rw,
          }),
        });
        if (res.ok) {
          setSaveState('saved');
          setSamples((prev) =>
            prev.map((s) =>
              s.name === activeCameraId
                ? {
                    ...s,
                    saved_zone: {
                      road_polygon: poly,
                      ...(bufPoly ?? s.saved_zone.buffer_polygon ? { buffer_polygon: bufPoly ?? s.saved_zone.buffer_polygon! } : {}),
                      buffer_m: buf,
                      road_width_m: rw,
                    },
                  }
                : s
            )
          );
        }
      } catch {
        setSaveState('');
      }
    },
    [activeCameraId, apiBase]
  );

  const scheduleBufferUpdate = useCallback(
    (
      poly: [number, number][],
      buf: number,
      rw: number,
      dets: Detection[],
      w: number,
      h: number
    ) => {
      if (poly.length < 3) return;
      if (bufferTimerRef.current) clearTimeout(bufferTimerRef.current);
      bufferTimerRef.current = setTimeout(async () => {
        try {
          const res = await fetch(`${apiBase}/api/buffer`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              width: w,
              height: h,
              road_polygon: poly,
              buffer_m: buf,
              road_width_m: rw,
              detections: dets,
            }),
          });
          if (!res.ok) return;
          const data = await res.json();
          setBufferPolygon(data.buffer_polygon);
          setDetections(data.detections);
          setStatus(data.status);
        } catch {
          // ignore transient drag errors
        }
      }, 25);
    },
    [apiBase]
  );

  const runSampleAnalysis = useCallback(
    async (
      sample: SampleCamera,
      opts?: {
        model?: string;
        conf?: number;
        bufferM?: number;
        roadWidthM?: number;
        includePeople?: boolean;
        minHeightPct?: number;
        roadPoly?: [number, number][];
      }
    ) => {
      const m = opts?.model ?? model;
      const c = opts?.conf ?? conf;
      const b = opts?.bufferM ?? bufferM;
      const rw = opts?.roadWidthM ?? roadWidthM;
      const ip = opts?.includePeople ?? includePeople;
      const mh = opts?.minHeightPct ?? minHeightPct;
      const rp = opts?.roadPoly ?? roadPolygon;

      const seq = ++analyzeSeqRef.current;
      setLoading(true);
      setErrorMsg('');
      try {
        const res = await fetch(`${apiBase}/api/analyze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sample_name: sample.name,
            model: m,
            conf: c,
            buffer_m: b,
            road_width_m: rw,
            include_people: ip,
            min_height_pct: mh,
            road_polygon: rp.length >= 3 ? rp : null,
          }),
        });
        if (!res.ok) throw new Error(`Detector API returned HTTP ${res.status}`);
        const data = await res.json();
        cacheRef.current.set(cacheKey(sample.name, m, c, ip, mh), {
          detections: data.detections,
          status: data.status,
          inference_ms: data.inference_ms,
        });
        if (seq !== analyzeSeqRef.current) return;
        setImgWidth(data.width);
        setImgHeight(data.height);
        setRoadPolygon(data.road_polygon);
        setBufferPolygon(data.buffer_polygon);
        setDetections(data.detections);
        setStatus(data.status);
        setInferenceMs(data.inference_ms);
      } catch (err) {
        if (seq === analyzeSeqRef.current) {
          setErrorMsg(
            `Could not reach MegaDetector API at ${apiBase}. Start it with: uvicorn api.server:app --port 8000`
          );
        }
      } finally {
        if (seq === analyzeSeqRef.current) setLoading(false);
      }
    },
    [apiBase, model, conf, bufferM, roadWidthM, includePeople, minHeightPct, roadPolygon, cacheKey]
  );

  const selectSample = useCallback(
    async (sample: SampleCamera) => {
      setSelectedSample(sample);
      setImageUrl(`${apiBase}${sample.image_url}`);
      setImgWidth(sample.width);
      setImgHeight(sample.height);
      const saved = sample.saved_zone;
      const nextRoad =
        saved?.road_polygon?.length >= 3 ? saved.road_polygon : sample.preset_polygon;
      const nextBuf = saved?.buffer_polygon ?? [];
      const nextBufM = saved?.buffer_m ?? 3.0;
      const nextRwM = saved?.road_width_m ?? 6.0;

      setRoadPolygon(nextRoad);
      setBufferPolygon(nextBuf);
      setBufferM(nextBufM);
      setRoadWidthM(nextRwM);
      setSaveState('saved');
      setTracing(false);
      setTracePts([]);

      const cached = cacheRef.current.get(cacheKey(sample.name));
      if (cached) {
        setDetections(cached.detections);
        setStatus(cached.status);
        setInferenceMs(cached.inference_ms);
        setLoading(false);
        scheduleBufferUpdate(nextRoad, nextBufM, nextRwM, cached.detections, sample.width, sample.height);
        return;
      }

      setDetections([]);
      setStatus('CLEAR');
      setInferenceMs(null);
      await runSampleAnalysis(sample, {
        roadPoly: nextRoad,
        bufferM: nextBufM,
        roadWidthM: nextRwM,
      });
    },
    [apiBase, cacheKey, runSampleAnalysis, scheduleBufferUpdate]
  );

  const loadSamples = useCallback(async () => {
    setErrorMsg('');
    try {
      const res = await fetch(`${apiBase}/api/samples`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const list: SampleCamera[] = data.samples || [];
      setSamples(list);
      for (const s of list) {
        const pre = new Image();
        pre.src = `${apiBase}${s.image_url}`;
      }
      if (list[0]) {
        await selectSample(list[0]);
      }
    } catch {
      setErrorMsg(
        `MegaDetector API offline at ${apiBase}. Run: uvicorn api.server:app --host 127.0.0.1 --port 8000`
      );
    }
  }, [apiBase, selectSample]);

  useEffect(() => {
    loadSamples();
    return () => {
      webcamRunningRef.current = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiBase]);

  const analyzeUploadedFile = useCallback(
    async (
      file: File,
      customPoly: [number, number][] | null,
      opts?: { model?: string; conf?: number; includePeople?: boolean; minHeightPct?: number }
    ) => {
      setLoading(true);
      setErrorMsg('');
      try {
        const form = new FormData();
        form.append('file', file);
        form.append('model', opts?.model ?? model);
        form.append('conf', String(opts?.conf ?? conf));
        form.append('buffer_m', String(bufferM));
        form.append('road_width_m', String(roadWidthM));
        form.append('include_people', String(opts?.includePeople ?? includePeople));
        form.append('min_height_pct', String(opts?.minHeightPct ?? minHeightPct));
        if (customPoly && customPoly.length >= 3) {
          form.append('road_polygon_json', JSON.stringify(customPoly));
        }
        const res = await fetch(`${apiBase}/api/analyze-upload`, { method: 'POST', body: form });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        setImgWidth(data.width);
        setImgHeight(data.height);
        setRoadPolygon(data.road_polygon);
        setBufferPolygon(data.buffer_polygon);
        setDetections(data.detections);
        setStatus(data.status);
        setInferenceMs(data.inference_ms);
      } catch (err) {
        setErrorMsg(String(err));
      } finally {
        setLoading(false);
      }
    },
    [apiBase, model, conf, bufferM, roadWidthM, includePeople, minHeightPct]
  );

  const stopWebcam = useCallback(() => {
    webcamRunningRef.current = false;
    setWebcamActive(false);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const startWebcam = useCallback(async () => {
    setErrorMsg('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 960, height: 540 },
      });
      streamRef.current = stream;
      setWebcamActive(true);

      let poly: [number, number][] = [
        [0.35, 0.35],
        [0.65, 0.35],
        [0.85, 0.98],
        [0.15, 0.98],
      ];
      try {
        const zRes = await fetch(`${apiBase}/api/cameras/webcam/zone`);
        if (zRes.ok) {
          const zData = await zRes.json();
          poly = zData.road_polygon;
          setRoadPolygon(poly);
          setBufferM(zData.buffer_m ?? 3.0);
          setRoadWidthM(zData.road_width_m ?? 6.0);
        }
      } catch {
        setRoadPolygon(poly);
      }

      setTimeout(async () => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        setImgWidth(video.videoWidth || 960);
        setImgHeight(video.videoHeight || 540);
        webcamRunningRef.current = true;

        const canvas = document.createElement('canvas');
        while (webcamRunningRef.current && videoRef.current) {
          const v = videoRef.current;
          if (v.readyState >= 2) {
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            canvas.getContext('2d')?.drawImage(v, 0, 0);
            const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
            if (blob && webcamRunningRef.current) {
              const form = new FormData();
              form.append('file', blob, 'frame.jpg');
              form.append('model', 'MDV6-yolov10n.pt');
              form.append('conf', String(conf));
              form.append('buffer_m', String(bufferM));
              form.append('road_width_m', String(roadWidthM));
              form.append('include_people', 'true');
              form.append('min_height_pct', String(minHeightPct));
              form.append('road_polygon_json', JSON.stringify(poly));
              try {
                const res = await fetch(`${apiBase}/api/analyze-upload`, { method: 'POST', body: form });
                if (res.ok) {
                  const data = await res.json();
                  setBufferPolygon(data.buffer_polygon);
                  setDetections(data.detections);
                  setStatus(data.status);
                  setInferenceMs(data.inference_ms);
                }
              } catch {
                // continue loop
              }
            }
          }
          await new Promise((r) => setTimeout(r, 120));
        }
      }, 60);
    } catch {
      setErrorMsg('Webcam permission denied or camera unavailable.');
      setWebcamActive(false);
    }
  }, [apiBase, conf, bufferM, roadWidthM, minHeightPct]);

  const sendBreachToLiveMap = useCallback(async () => {
    if (!ingestToken.trim()) {
      setIngestMsg('Paste a camera ingest token from the Cameras page first.');
      return;
    }
    setSendingToMap(true);
    setIngestMsg('');
    try {
      let blob: Blob | null = null;
      if (mode === 'upload' && uploadedFile) {
        blob = uploadedFile;
      } else if (imageUrl) {
        const r = await fetch(imageUrl);
        blob = await r.blob();
      }
      if (!blob) throw new Error('No image loaded to send');

      const form = new FormData();
      form.append('token', ingestToken.trim());
      form.append('image', new File([blob], 'moose_breach.jpg', { type: 'image/jpeg' }));
      const res = await fetch('/api/public/trailcam-ingest', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setIngestMsg(`Sent to Live Map! Report ID ${data.id} (${data.verification})`);
    } catch (err) {
      setIngestMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSendingToMap(false);
    }
  }, [ingestToken, mode, uploadedFile, imageUrl]);

  // SVG interactive road editing
  const eventToNorm = (e: React.MouseEvent | React.PointerEvent): [number, number] => {
    const rect = svgRef.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return [Number(x.toFixed(4)), Number(y.toFixed(4))];
  };

  const handleAutoRoad = async () => {
    if (!selectedSample) return;
    try {
      const res = await fetch(`${apiBase}/api/auto-road`, {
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
      setRoadPolygon(data.road_polygon);
      setBufferPolygon(data.buffer_polygon);
      setTracing(false);
      setTracePts([]);
      scheduleBufferUpdate(data.road_polygon, bufferM, roadWidthM, detections, imgWidth, imgHeight);
      await persistZone(data.road_polygon, bufferM, roadWidthM, data.buffer_polygon);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleResetPreset = async () => {
    if (!selectedSample) return;
    const poly = selectedSample.preset_polygon;
    setRoadPolygon(poly);
    setTracing(false);
    setTracePts([]);
    scheduleBufferUpdate(poly, bufferM, roadWidthM, detections, imgWidth, imgHeight);
    await persistZone(poly, bufferM, roadWidthM);
  };

  return (
    <div className="min-h-[calc(100vh-4.5rem)] bg-[#070b0f] text-slate-100">
      <div className="mx-auto max-w-[1380px] px-4 py-5 md:px-6">
        {/* Top Command Header */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0e151d]/90 px-5 py-3.5 shadow-xl">
          <div className="flex items-center gap-3">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: statusMeta.color, boxShadow: `0 0 12px ${statusMeta.color}` }}
            />
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                Microsoft MegaDetector V6 &bull; Road Corridor
              </div>
              <h1 className="text-lg font-bold tracking-tight text-white">Invisible Moose Wall</h1>
            </div>
          </div>

          <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#070b0f] p-1">
            {(
              [
                ['cameras', 'Field Cameras', Camera],
                ['upload', 'Upload Photo', Upload],
                ['webcam', 'Live Webcam', Video],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  if (mode === 'webcam' && key !== 'webcam') stopWebcam();
                  setMode(key);
                  setErrorMsg('');
                  if (key === 'cameras' && selectedSample) {
                    setImageUrl(`${apiBase}${selectedSample.image_url}`);
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  mode === key
                    ? 'bg-[#172230] text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div
            className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-bold tracking-wide ${statusMeta.badgeClass}`}
          >
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: statusMeta.color }} />
            {statusMeta.label}
          </div>
        </div>

        {errorMsg && (
          <div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
            {errorMsg}
          </div>
        )}

        {/* Main Grid */}
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_330px]">
          {/* Left Viewport */}
          <div>
            {/* Toolbar */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              {mode === 'cameras' && (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {samples.map((s) => (
                      <button
                        key={s.name}
                        type="button"
                        onClick={() => selectSample(s)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                          selectedSample?.name === s.name
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                            : 'border-white/10 bg-[#0e151d] text-slate-300 hover:bg-[#15202c]'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditRoad((v) => !v);
                        setTracing(false);
                        setTracePts([]);
                      }}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        editRoad
                          ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                          : 'border-white/10 bg-[#0e151d] text-slate-300 hover:bg-[#15202c]'
                      }`}
                    >
                      {editRoad ? 'Done Editing' : 'Edit Road Zone'}
                    </button>
                    <button
                      type="button"
                      onClick={handleResetPreset}
                      className="rounded-lg border border-white/10 bg-[#0e151d] px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-[#15202c]"
                    >
                      Reset
                    </button>
                  </div>
                </>
              )}

              {mode === 'upload' && (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="cursor-pointer rounded-lg border border-white/10 bg-[#0e151d] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#15202c]">
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        setUploadedFile(f);
                        setImageUrl(URL.createObjectURL(f));
                        analyzeUploadedFile(f, null);
                      }}
                    />
                    Choose Trail-Cam Photo
                  </label>
                  {uploadedFile && (
                    <>
                      <span className="text-xs text-slate-400">{uploadedFile.name}</span>
                      <button
                        type="button"
                        onClick={() => setEditRoad((v) => !v)}
                        className="rounded-lg border border-white/10 bg-[#0e151d] px-3 py-1.5 text-xs text-slate-300"
                      >
                        {editRoad ? 'Done Editing' : 'Edit Road Zone'}
                      </button>
                    </>
                  )}
                </div>
              )}

              {mode === 'webcam' && (
                <div className="flex flex-wrap items-center gap-2">
                  {!webcamActive ? (
                    <button
                      type="button"
                      onClick={startWebcam}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-emerald-950"
                    >
                      <Video className="h-3.5 w-3.5" /> Start Live Webcam
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopWebcam}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/50 bg-red-500/20 px-3.5 py-1.5 text-xs font-semibold text-red-300"
                    >
                      <VideoOff className="h-3.5 w-3.5" /> Stop Webcam
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditRoad((v) => !v)}
                    className="rounded-lg border border-white/10 bg-[#0e151d] px-3 py-1.5 text-xs text-slate-300"
                  >
                    {editRoad ? 'Done Editing' : 'Edit Road Zone'}
                  </button>
                  <span className="text-xs text-slate-400">Fast MDV6-yolov10n (animals + people)</span>
                </div>
              )}
            </div>

            {editRoad && (
              <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
                {!tracing ? (
                  <>
                    <span>Drag any yellow handle (auto-saves per camera), or</span>
                    <button
                      type="button"
                      onClick={() => {
                        setTracing(true);
                        setTracePts([]);
                      }}
                      className="rounded-md border border-white/15 bg-[#0e151d] px-2.5 py-1 text-xs text-white"
                    >
                      Trace New Polygon
                    </button>
                    {mode === 'cameras' && (
                      <button
                        type="button"
                        onClick={handleAutoRoad}
                        className="rounded-md border border-white/15 bg-[#0e151d] px-2.5 py-1 text-xs text-white"
                      >
                        One-Time Auto-Detect
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <span>Click 3+ road-edge points ({tracePts.length} placed)</span>
                    <button
                      type="button"
                      disabled={tracePts.length < 3}
                      onClick={async () => {
                        setRoadPolygon(tracePts);
                        setTracing(false);
                        setTracePts([]);
                        scheduleBufferUpdate(tracePts, bufferM, roadWidthM, detections, imgWidth, imgHeight);
                        await persistZone(tracePts, bufferM, roadWidthM);
                      }}
                      className="rounded-md bg-emerald-500 px-2.5 py-1 text-xs font-bold text-emerald-950 disabled:opacity-40"
                    >
                      Save Polygon
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTracing(false);
                        setTracePts([]);
                      }}
                      className="rounded-md border border-white/15 bg-[#0e151d] px-2.5 py-1 text-xs text-white"
                    >
                      Cancel
                    </button>
                  </>
                )}
              </div>
            )}

            {/* Camera Stage + Vector SVG Overlay */}
            <div
              className="relative w-full overflow-hidden rounded-2xl border border-white/10 bg-[#0a1016] shadow-2xl"
              style={{ aspectRatio: `${imgWidth} / ${imgHeight}` }}
            >
              {mode === 'webcam' ? (
                <>
                  <video ref={videoRef} autoPlay playsInline muted className="block h-full w-full object-cover" />
                  {!webcamActive && (
                    <div className="absolute inset-0 grid place-items-center text-sm text-slate-400">
                      Click Start Live Webcam to stream MegaDetector V6
                    </div>
                  )}
                </>
              ) : imageUrl ? (
                <img src={imageUrl} alt="Camera view" className="block h-full w-full object-cover" />
              ) : (
                <div className="absolute inset-0 grid place-items-center text-sm text-slate-400">
                  Select a camera or upload a photo
                </div>
              )}

              <svg
                ref={svgRef}
                viewBox="0 0 1000 1000"
                preserveAspectRatio="none"
                className={`absolute inset-0 h-full w-full ${tracing ? 'cursor-crosshair' : ''}`}
                onClick={(e) => {
                  if (!tracing) return;
                  setTracePts((prev) => [...prev, eventToNorm(e)]);
                }}
                onPointerMove={(e) => {
                  if (draggingIdx < 0) return;
                  const pt = eventToNorm(e);
                  setRoadPolygon((prev) => {
                    const next = prev.map((p, i) => (i === draggingIdx ? pt : p));
                    scheduleBufferUpdate(next, bufferM, roadWidthM, detections, imgWidth, imgHeight);
                    return next;
                  });
                }}
                onPointerUp={() => {
                  if (draggingIdx >= 0) {
                    setDraggingIdx(-1);
                    persistZone(roadPolygon, bufferM, roadWidthM, bufferPolygon);
                  }
                }}
              >
                {/* Outer Invisible Wall Buffer — hidden in normal view, shown while editing */}
                {editRoad && bufferPolygon.length >= 3 && (
                  <polygon
                    points={ptsToSvg(bufferPolygon)}
                    fill={statusMeta.color}
                    fillOpacity="0.16"
                    stroke={statusMeta.color}
                    strokeWidth="3"
                    strokeDasharray="12 6"
                    vectorEffect="non-scaling-stroke"
                  />
                )}

                {/* Visible Road Surface Polygon */}
                {roadPolygon.length >= 3 && (
                  <polygon
                    points={ptsToSvg(roadPolygon)}
                    fill={status === 'ON_ROAD' ? '#ef4444' : '#94a3b8'}
                    fillOpacity={status === 'ON_ROAD' ? '0.24' : '0.16'}
                    stroke="rgba(255,255,255,0.45)"
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                  />
                )}

                {/* Editable Road Vertices */}
                {editRoad &&
                  !tracing &&
                  roadPolygon.map((pt, idx) => (
                    <circle
                      key={idx}
                      cx={pt[0] * 1000}
                      cy={pt[1] * 1000}
                      r="8"
                      fill="#fbbf24"
                      stroke="#070b0f"
                      strokeWidth="2.5"
                      className="cursor-grab active:cursor-grabbing"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setDraggingIdx(idx);
                        e.currentTarget.setPointerCapture(e.pointerId);
                      }}
                    />
                  ))}

                {/* In-progress trace */}
                {tracing && tracePts.length > 0 && (
                  <>
                    <polyline
                      points={ptsToSvg(tracePts)}
                      fill="none"
                      stroke="#fbbf24"
                      strokeWidth="2.5"
                      vectorEffect="non-scaling-stroke"
                    />
                    {tracePts.map((pt, idx) => (
                      <circle
                        key={idx}
                        cx={pt[0] * 1000}
                        cy={pt[1] * 1000}
                        r="7"
                        fill="#fbbf24"
                        stroke="#070b0f"
                        strokeWidth="2"
                      />
                    ))}
                  </>
                )}

                {/* MegaDetector V6 Bounding Boxes & Footpoints */}
                {detections.map((d) => {
                  const x1 = d.bbox[0] * 1000;
                  const y1 = d.bbox[1] * 1000;
                  const x2 = d.bbox[2] * 1000;
                  const y2 = d.bbox[3] * 1000;
                  const col = zoneColor(d.zone);
                  const cl = Math.min(28, (x2 - x1) * 0.18, (y2 - y1) * 0.18);
                  return (
                    <g key={d.track_id}>
                      <rect
                        x={x1}
                        y={y1}
                        width={x2 - x1}
                        height={y2 - y1}
                        fill={col}
                        fillOpacity="0.08"
                        stroke={col}
                        strokeOpacity="0.55"
                        strokeWidth="1.5"
                        vectorEffect="non-scaling-stroke"
                      />
                      <path
                        d={`M ${x1} ${y1 + cl} L ${x1} ${y1} L ${x1 + cl} ${y1} M ${x2 - cl} ${y1} L ${x2} ${y1} L ${x2} ${y1 + cl} M ${x1} ${y2 - cl} L ${x1} ${y2} L ${x1 + cl} ${y2} M ${x2 - cl} ${y2} L ${x2} ${y2} L ${x2} ${y2 - cl}`}
                        fill="none"
                        stroke={col}
                        strokeWidth="3.5"
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle
                        cx={d.footpoint[0] * 1000}
                        cy={d.footpoint[1] * 1000}
                        r="9"
                        fill="none"
                        stroke={col}
                        strokeWidth="2.5"
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle cx={d.footpoint[0] * 1000} cy={d.footpoint[1] * 1000} r="4" fill="#ffffff" />
                    </g>
                  );
                })}
              </svg>

              {/* Floating Pill Labels */}
              {detections.map((d) => {
                const col = zoneColor(d.zone);
                return (
                  <div
                    key={d.track_id}
                    className="pointer-events-none absolute -translate-y-[115%] whitespace-nowrap rounded-full border bg-[#090e14]/85 px-2.5 py-0.5 text-[11px] font-semibold backdrop-blur"
                    style={{
                      left: `${d.bbox[0] * 100}%`,
                      top: `${Math.max(3, d.bbox[1] * 100)}%`,
                      borderColor: col,
                    }}
                  >
                    <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: col }} />
                    <span className="capitalize text-white">{d.class_name}</span>{' '}
                    <span className="font-mono text-slate-400">{Math.round(d.confidence * 100)}%</span>{' '}
                    <span className="ml-1 font-bold" style={{ color: col }}>
                      {zoneText(d.zone)}
                    </span>
                  </div>
                );
              })}

              {loading && (
                <div className="absolute bottom-3 right-3 rounded-full border border-white/15 bg-[#090e14]/85 px-3 py-1 text-xs text-slate-300">
                  Running MegaDetector V6…
                </div>
              )}
            </div>

            {/* KPI Strip */}
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-white/10 bg-[#0e151d] px-3.5 py-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Corridor State
                </div>
                <div className="mt-1 font-mono text-base font-bold" style={{ color: statusMeta.color }}>
                  {statusMeta.short}
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#0e151d] px-3.5 py-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Animals
                </div>
                <div className="mt-1 font-mono text-base font-bold text-white">{detections.length}</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#0e151d] px-3.5 py-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Peak Confidence
                </div>
                <div className="mt-1 font-mono text-base font-bold text-white">{peakConf}</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#0e151d] px-3.5 py-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Inference
                </div>
                <div className="mt-1 font-mono text-base font-bold text-white">
                  {inferenceMs != null ? `${Math.round(inferenceMs)} ms` : '—'}
                </div>
              </div>
            </div>
          </div>

          {/* Right Inspector */}
          <aside className="flex flex-col gap-3.5">
            {/* Buffer Controls */}
            <div className="rounded-2xl border border-white/10 bg-[#0e151d] p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <Sliders className="h-3.5 w-3.5" /> Invisible Wall Buffer
                </span>
                {saveState && (
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
                    {saveState === 'saving' ? 'Saving…' : 'Saved'}
                  </span>
                )}
              </div>

              <div className="mb-3">
                <div className="mb-1 flex justify-between text-xs text-slate-300">
                  <span>Buffer from road</span>
                  <span className="font-mono text-white">{bufferM.toFixed(1)} m</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={8}
                  step={0.5}
                  value={bufferM}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setBufferM(v);
                    scheduleBufferUpdate(roadPolygon, v, roadWidthM, detections, imgWidth, imgHeight);
                  }}
                  onMouseUp={() => persistZone(roadPolygon, bufferM, roadWidthM, bufferPolygon)}
                  onTouchEnd={() => persistZone(roadPolygon, bufferM, roadWidthM, bufferPolygon)}
                  className="w-full accent-emerald-500"
                />
              </div>

              <div>
                <div className="mb-1 flex justify-between text-xs text-slate-300">
                  <span>Road width scale</span>
                  <span className="font-mono text-white">{roadWidthM.toFixed(1)} m</span>
                </div>
                <input
                  type="range"
                  min={3}
                  max={12}
                  step={0.5}
                  value={roadWidthM}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setRoadWidthM(v);
                    scheduleBufferUpdate(roadPolygon, bufferM, v, detections, imgWidth, imgHeight);
                  }}
                  onMouseUp={() => persistZone(roadPolygon, bufferM, roadWidthM, bufferPolygon)}
                  onTouchEnd={() => persistZone(roadPolygon, bufferM, roadWidthM, bufferPolygon)}
                  className="w-full accent-emerald-500"
                />
              </div>
            </div>

            {/* MegaDetector Settings */}
            <div className="rounded-2xl border border-white/10 bg-[#0e151d] p-4">
              <div className="mb-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                MegaDetector V6
              </div>

              <div className="mb-3 grid grid-cols-2 gap-2">
                {[
                  ['MDV6b-yolov9c.pt', 'Accurate', 'YOLOv9c'],
                  ['MDV6-yolov10n.pt', 'Fast', 'YOLOv10n'],
                ].map(([val, title, sub]) => val ? (
                  <button
                    key={val}
                    type="button"
                    onClick={() => {
                      setModel(val);
                      if (mode === 'cameras' && selectedSample) {
                        runSampleAnalysis(selectedSample, { model: val });
                      } else if (uploadedFile) {
                        analyzeUploadedFile(uploadedFile, roadPolygon, { model: val });
                      }
                    }}
                    className={`rounded-xl border px-2.5 py-2 text-center transition ${
                      model === val
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                        : 'border-white/10 bg-[#070b0f] text-slate-400'
                    }`}
                  >
                    <div className="text-xs font-semibold">{title}</div>
                    <div className="text-[10px] opacity-75">{sub}</div>
                  </button>
                ) : null)}
              </div>

              <div className="mb-3">
                <div className="mb-1 flex justify-between text-xs text-slate-300">
                  <span>Confidence</span>
                  <span className="font-mono text-white">{Math.round(conf * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.15}
                  max={0.9}
                  step={0.05}
                  value={conf}
                  onChange={(e) => setConf(Number(e.target.value))}
                  onMouseUp={() => {
                    if (mode === 'cameras' && selectedSample) runSampleAnalysis(selectedSample);
                    else if (uploadedFile) analyzeUploadedFile(uploadedFile, roadPolygon);
                  }}
                  className="w-full accent-emerald-500"
                />
              </div>

              <div className="mb-3">
                <div className="mb-1 flex justify-between text-xs text-slate-300">
                  <span>Min size filter</span>
                  <span className="font-mono text-white">{minHeightPct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={50}
                  step={2}
                  value={minHeightPct}
                  onChange={(e) => setMinHeightPct(Number(e.target.value))}
                  onMouseUp={() => {
                    if (mode === 'cameras' && selectedSample) runSampleAnalysis(selectedSample);
                    else if (uploadedFile) analyzeUploadedFile(uploadedFile, roadPolygon);
                  }}
                  className="w-full accent-emerald-500"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={includePeople}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setIncludePeople(next);
                    if (mode === 'cameras' && selectedSample) {
                      runSampleAnalysis(selectedSample, { includePeople: next });
                    } else if (uploadedFile) {
                      analyzeUploadedFile(uploadedFile, roadPolygon, { includePeople: next });
                    }
                  }}
                />
                Also detect people
              </label>
            </div>

            {/* Detections List */}
            <div className="rounded-2xl border border-white/10 bg-[#0e151d] p-4">
              <div className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Detections ({detections.length})
              </div>
              {detections.length === 0 ? (
                <div className="text-xs text-slate-400">No wildlife above {Math.round(conf * 100)}%.</div>
              ) : (
                <div className="flex flex-col gap-2">
                  {detections.map((d) => {
                    const col = zoneColor(d.zone);
                    return (
                      <div
                        key={d.track_id}
                        className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2"
                      >
                        <div>
                          <div className="text-xs font-semibold capitalize text-white">
                            {d.class_name}{' '}
                            <span className="font-mono text-slate-300">
                              {Math.round(d.confidence * 100)}%
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400">
                            Height {d.height_pct}% &bull; Foot ({Math.round(d.footpoint[0] * 100)}%,{' '}
                            {Math.round(d.footpoint[1] * 100)}%)
                          </div>
                        </div>
                        <span
                          className="rounded-full border px-2 py-0.5 text-[10px] font-bold"
                          style={{ color: col, borderColor: `${col}66`, backgroundColor: `${col}22` }}
                        >
                          {zoneText(d.zone)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Live Map Integration + Backend URL */}
            <div className="rounded-2xl border border-white/10 bg-[#0e151d] p-4">
              <div className="mb-2.5 inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <Radio className="h-3.5 w-3.5" /> Live Map Bridge
              </div>
              <input
                type="password"
                placeholder="Camera ingest token (from /cameras)"
                value={ingestToken}
                onChange={(e) => setIngestToken(e.target.value)}
                className="mb-2 w-full rounded-lg border border-white/10 bg-[#070b0f] px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
              />
              <button
                type="button"
                disabled={sendingToMap || status === 'CLEAR'}
                onClick={sendBreachToLiveMap}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-emerald-950 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                {sendingToMap ? 'Sending…' : 'Push Breach to Live Map'}
              </button>
              {ingestMsg && <div className="mt-2 text-[11px] text-slate-300">{ingestMsg}</div>}

              <div className="mt-3 border-t border-white/10 pt-3">
                <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500">
                  <span>Detector API</span>
                  <button
                    type="button"
                    onClick={loadSamples}
                    className="inline-flex items-center gap-1 text-slate-400 hover:text-white"
                  >
                    <RefreshCw className="h-3 w-3" /> Reload
                  </button>
                </div>
                <input
                  type="text"
                  value={apiBase}
                  onChange={(e) => setApiBase(e.target.value.replace(/\/$/, ''))}
                  className="w-full rounded-lg border border-white/10 bg-[#070b0f] px-2.5 py-1 font-mono text-[11px] text-slate-300"
                />
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
