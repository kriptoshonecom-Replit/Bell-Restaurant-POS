/** The floor plan's design space, shared by the designer and the POS floor. */
export const GRID = { cols: 48, rows: 30 };
export type TableShape = "round" | "square" | "rectangle";
/** Width and height in grid cells. */
export const TABLE_SIZE: Record<TableShape, [number, number]> = { round: [4.5, 4.5], square: [4.5, 4.5], rectangle: [7.5, 4.5] };
