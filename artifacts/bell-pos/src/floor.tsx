// The floor drawing shared by the POS floor and the designer: same grid, same shapes.
import type { CSSProperties, ReactNode } from 'react';
import { Sprout } from 'lucide-react';
import type { FloorElement } from '@workspace/api-client-react';
import { GRID, TABLE_SIZE, type TableShape } from '@workspace/db/floor';
import './floor.css';

/** A width in grid cells, as a share of the stage's width. */
export const cells = (n: number) => `${(n / GRID.cols) * 100}cqw`;

export const tableStyle = (table: { x: number; y: number; shape: string; rotation: number }): CSSProperties => {
  const [w, h] = TABLE_SIZE[table.shape as TableShape] ?? TABLE_SIZE.square;
  return { left: `${table.x}%`, top: `${table.y}%`, width: cells(w), height: cells(h), '--turn': `${table.rotation}deg` } as CSSProperties;
};

/** Keeps the 48 × 30 proportions at any size, so the POS matches the design. */
export function FloorStage({ children, className = '', label, testId, onClear }: { children: ReactNode; className?: string; label: string; testId?: string; onClear?: () => void }) {
  return <div className={`floor-fit ${className}`}>
    <div className="floor-stage" aria-label={label} data-testid={testId} onPointerDown={(event) => { if (event.target === event.currentTarget) onClear?.(); }}>{children}</div>
  </div>;
}

export const elementStyle = (element: FloorElement): CSSProperties => ({
  left: `${element.x}%`, top: `${element.y}%`, width: cells(element.w), height: cells(element.h),
  transform: `translate(-50%,-50%) rotate(${element.rotation}deg)`,
});

export function ElementArt({ element }: { element: FloorElement }) {
  const { kind, color, label } = element;
  if (kind === 'text') return <span className="floor-art text" style={{ color, fontSize: cells(Math.min(element.h * 0.7, 3)) }}>{label || 'Text'}</span>;
  if (kind === 'plant') return <span className="floor-art round plant" style={{ borderColor: color, color }}><Sprout />{label && <small>{label}</small>}</span>;
  if (kind === 'torus') return <span className="floor-art round" style={{ border: `${cells(Math.min(element.thickness, element.w / 2, element.h / 2))} solid ${color}` }}>{label && <small>{label}</small>}</span>;
  return <span className={`floor-art ${kind === 'circle' ? 'round' : ''}`} style={{ background: kind === 'wall' ? color : `${color}55`, border: `2px solid ${color}` }}>{label && <small>{label}</small>}</span>;
}
