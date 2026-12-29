// The floor drawing shared by the POS floor and the designer: same grid, same shapes.
import type { CSSProperties, ReactNode } from 'react';
import { Sprout } from 'lucide-react';
import type { FloorElement } from '@workspace/api-client-react';
import { GRID, TABLE_SIZE, type TableShape } from '@workspace/db/floor';
import './floor.css';

// The stage fills whatever space it is given. Positions stretch with it; tables and round
// things keep their proportions, while walls and blocks stretch so rooms still meet.
const UW = `${100 / GRID.cols}cqw`;
const UH = `${100 / GRID.rows}cqh`;
/** A size in grid cells that keeps its shape. */
export const cells = (n: number) => `calc(${n} * min(${UW}, ${UH}))`;

export const tableStyle = (table: { x: number; y: number; shape: string; rotation: number }): CSSProperties => {
  const [w, h] = TABLE_SIZE[table.shape as TableShape] ?? TABLE_SIZE.square;
  return { left: `${table.x}%`, top: `${table.y}%`, width: cells(w), height: cells(h), '--turn': `${table.rotation}deg` } as CSSProperties;
};

/** Keep status pills below the rotated table's full on-screen bounding box. */
export const tableAlertStyle = (table: { x: number; y: number; shape: string; rotation: number }): CSSProperties => {
  const [w, h] = TABLE_SIZE[table.shape as TableShape] ?? TABLE_SIZE.square;
  const radians = (table.rotation * Math.PI) / 180;
  const halfHeight = (Math.abs(Math.sin(radians)) * w + Math.abs(Math.cos(radians)) * h) / 2;
  return {
    left: `${table.x}%`,
    top: `calc(${table.y}% + ${cells(halfHeight)} + 6px)`,
    transform: 'translate(-50%, 0)',
  };
};

/** The 48 × 30 grid, stretched over the whole floor area. */
export function FloorStage({ children, className = '', label, testId, onClear }: { children: ReactNode; className?: string; label: string; testId?: string; onClear?: () => void }) {
  return <div className={`floor-fit ${className}`}>
    <div className="floor-stage" aria-label={label} data-testid={testId} onPointerDown={(event) => { if (event.target === event.currentTarget) onClear?.(); }}>{children}</div>
  </div>;
}

export const elementStyle = (element: FloorElement): CSSProperties => {
  const { w, h, rotation, kind } = element;
  const stretches = (kind === 'wall' || kind === 'rectangle') && rotation % 90 === 0;
  const sideways = rotation % 180 === 90;
  return {
    left: `${element.x}%`, top: `${element.y}%`,
    width: stretches ? `calc(${w} * ${sideways ? UH : UW})` : cells(w),
    height: stretches ? `calc(${h} * ${sideways ? UW : UH})` : cells(h),
    transform: `translate(-50%,-50%) rotate(${rotation}deg)`,
  };
};

export function ElementArt({ element }: { element: FloorElement }) {
  const { kind, color, label } = element;
  if (kind === 'text') return <span className="floor-art text" style={{ color, fontSize: cells(Math.min(element.h * 0.7, 3)) }}>{label || 'Text'}</span>;
  if (kind === 'plant') return <span className="floor-art round plant" style={{ borderColor: color, color }}><Sprout />{label && <small>{label}</small>}</span>;
  if (kind === 'torus') return <span className="floor-art round" style={{ border: `${cells(Math.min(element.thickness, element.w / 2, element.h / 2))} solid ${color}` }}>{label && <small>{label}</small>}</span>;
  return <span className={`floor-art ${kind === 'circle' ? 'round' : ''}`} style={{ background: kind === 'wall' ? color : `${color}55`, border: `2px solid ${color}` }}>{label && <small>{label}</small>}</span>;
}
