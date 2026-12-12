import React, { useCallback, useRef } from "react";
import { formatCompassCardinal, normalizeHeading } from "@/lib/camera-geo";

interface CompassDialProps {
  headingDeg: number;
  fovDeg: number;
  onChange: (headingDeg: number) => void;
  size?: number;
}

/**
 * Interactive 360-degree compass dial for intuitive heading adjustment.
 * Click or drag anywhere around the dial to rotate the camera's FOV cone.
 */
export const CompassDial: React.FC<CompassDialProps> = ({
  headingDeg,
  fovDeg,
  onChange,
  size = 112,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef(false);

  const updateFromClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;
      // 0 deg = North (up), clockwise positive
      const angle = (Math.atan2(dx, -dy) * 180) / Math.PI;
      onChange(Math.round(normalizeHeading(angle)));
    },
    [onChange],
  );

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return;
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
  };

  // Build SVG wedge path for FOV cone preview inside the dial
  const r = 38;
  const cx = 56;
  const cy = 56;
  const half = Math.max(4, Math.min(170, fovDeg)) / 2;
  const startRad = ((headingDeg - half - 90) * Math.PI) / 180;
  const endRad = ((headingDeg + half - 90) * Math.PI) / 180;
  const x1 = cx + r * Math.cos(startRad);
  const y1 = cy + r * Math.sin(startRad);
  const x2 = cx + r * Math.cos(endRad);
  const y2 = cy + r * Math.sin(endRad);
  const largeArc = fovDeg > 180 ? 1 : 0;
  const wedgePath = `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;

  const tipRad = ((headingDeg - 90) * Math.PI) / 180;
  const tipX = cx + (r + 2) * Math.cos(tipRad);
  const tipY = cy + (r + 2) * Math.sin(tipRad);

  return (
    <div className="flex flex-col items-center gap-1.5 select-none">
      <svg
        ref={svgRef}
        width={size}
        height={size}
        viewBox="0 0 112 112"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="cursor-grab active:cursor-grabbing touch-none drop-shadow-xs"
        role="slider"
        aria-label="Camera compass heading"
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={Math.round(headingDeg)}
      >
        <circle
          cx={cx}
          cy={cy}
          r={50}
          fill="var(--card)"
          stroke="var(--border)"
          strokeWidth={1.75}
        />
        <circle
          cx={cx}
          cy={cy}
          r={38}
          fill="var(--secondary)"
          fillOpacity={0.55}
          stroke="var(--border)"
          strokeWidth={1}
          strokeDasharray="2 3"
        />

        {/* Cardinal labels */}
        <text
          x={cx}
          y={15}
          textAnchor="middle"
          className="fill-primary text-[9px] font-bold"
        >
          N
        </text>
        <text
          x={99}
          y={59}
          textAnchor="middle"
          className="fill-muted-foreground text-[9px] font-semibold"
        >
          E
        </text>
        <text
          x={cx}
          y={104}
          textAnchor="middle"
          className="fill-muted-foreground text-[9px] font-semibold"
        >
          S
        </text>
        <text
          x={13}
          y={59}
          textAnchor="middle"
          className="fill-muted-foreground text-[9px] font-semibold"
        >
          W
        </text>

        {/* FOV wedge */}
        <path
          d={wedgePath}
          fill="var(--primary)"
          fillOpacity={0.22}
          stroke="var(--primary)"
          strokeWidth={1.5}
        />

        {/* Centerline arrow */}
        <line
          x1={cx}
          y1={cy}
          x2={tipX}
          y2={tipY}
          stroke="var(--primary)"
          strokeWidth={2}
          strokeLinecap="round"
        />
        <circle
          cx={tipX}
          cy={tipY}
          r={4.5}
          fill="var(--primary)"
          stroke="var(--card)"
          strokeWidth={1.5}
        />
        <circle
          cx={cx}
          cy={cy}
          r={4}
          fill="var(--card)"
          stroke="var(--primary)"
          strokeWidth={1.75}
        />
      </svg>

      <div className="text-center text-xs font-medium text-foreground">
        {Math.round(headingDeg)}°{" "}
        <span className="font-semibold text-primary">
          {formatCompassCardinal(headingDeg)}
        </span>
      </div>
    </div>
  );
};
