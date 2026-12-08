'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ICON_PATHS, TEXT_LAYOUT, layoutChat, type ChatLayer, type ChatMeasure, type ChatWeight } from '../contracts';

const SANS = 'var(--font-instrument), sans-serif';

/**
 * A chat layer drawn read-only as SVG from the SAME layout the server renderer paints
 * (contracts/chat.ts). Text is measured with a canvas in the page's own Instrument Sans, so lines
 * wrap where the server wraps them.
 */
export function ChatPreview({ layer, width, height }: { layer: ChatLayer; width: number; height: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const [measure, setMeasure] = useState<ChatMeasure | null>(null);

  useEffect(() => {
    let cancelled = false;
    void document.fonts.ready.then(() => {
      if (cancelled || !ref.current) return;
      // The resolved family list behind the CSS variable (next/font's generated name).
      const family = getComputedStyle(ref.current).fontFamily;
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) return;
      const cache = new Map<string, number>();
      setMeasure(() => (text: string, weight: ChatWeight) => {
        const key = `${weight}|${text}`;
        let em = cache.get(key);
        if (em === undefined) {
          ctx.font = `${weight} 100px ${family}`;
          em = ctx.measureText(text).width / 100;
          cache.set(key, em);
        }
        return em;
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const drawing = useMemo(() => (measure ? layoutChat(layer, width, height, measure) : null), [layer, width, height, measure]);

  return (
    <svg
      ref={ref}
      aria-hidden
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 size-full"
      style={{ fontFamily: SANS }}
    >
      {drawing?.shapes.map((shape, i) => {
        if (shape.kind === 'path') {
          return (
            <path
              key={i}
              d={shape.d}
              fill={shape.fill ?? 'none'}
              stroke={shape.stroke}
              strokeWidth={shape.lineWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        }
        if (shape.kind === 'photo') {
          return <rect key={i} x={shape.x} y={shape.y} width={shape.w} height={shape.h} rx={shape.radius} fill="#C9CED3" />;
        }
        if (shape.kind === 'text') {
          return (
            <text
              key={i}
              x={shape.x}
              y={shape.y}
              fontSize={shape.size}
              fontWeight={shape.weight}
              fill={shape.color}
              dominantBaseline="central"
              textAnchor={shape.align === 'left' ? 'start' : shape.align === 'right' ? 'end' : 'middle'}
              style={{ whiteSpace: 'pre' }}
            >
              {shape.text}
            </text>
          );
        }
        const unit = shape.size / 24;
        return (
          <path
            key={i}
            d={ICON_PATHS[shape.name]}
            transform={`translate(${shape.x - shape.size / 2} ${shape.y - shape.size / 2}) scale(${unit})`}
            fill="none"
            stroke={shape.color}
            strokeWidth={TEXT_LAYOUT.iconStroke}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      })}
    </svg>
  );
}
