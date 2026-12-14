import { describe, it, expect } from 'vitest';
import { gridToPixel, pixelToGrid, distanceCells, GRID } from './GridConstants.js';

describe('GridConstants', () => {
  it('gridToPixel returns correct center of cell (0,0)', () => {
    const pos = gridToPixel(0, 0);
    expect(pos.x).toBe(GRID.OFFSET_X + GRID.CELL_SIZE / 2);
    expect(pos.y).toBe(GRID.OFFSET_Y + GRID.CELL_SIZE / 2);
  });

  it('pixelToGrid returns correct cell for center pixel', () => {
    const px = GRID.OFFSET_X + GRID.CELL_SIZE / 2;
    const py = GRID.OFFSET_Y + GRID.CELL_SIZE / 2;
    const cell = pixelToGrid(px, py);
    expect(cell.col).toBe(0);
    expect(cell.row).toBe(0);
  });

  it('distanceCells returns 0 for same cell', () => {
    expect(distanceCells(5, 5, 5, 5)).toBe(0);
  });

  it('distanceCells returns correct Euclidean distance', () => {
    expect(distanceCells(0, 0, 3, 4)).toBe(5);
  });

  // ---- v9.50 布局约束（战斗区加大 + 城墙靠近底部）----
  it('画布约束：8 列格子 + 左右边距 = 540 宽，不多不少', () => {
    expect(2 * GRID.OFFSET_X + GRID.COLS * GRID.CELL_SIZE).toBe(540);
  });

  it('玩家（row 12.7）脚底 +16 不出 960 画布，且离底部至少 8px', () => {
    const p = gridToPixel(3.5, 12.7);
    const foot = p.y + 16;
    expect(foot).toBeLessThanOrEqual(952);
    expect(foot).toBeGreaterThan(940); // 也不能飘得太高（否则墙下空间又变大）
  });

  it('城墙（row 12）在 y=860：比 v9.49 的 832 更靠底，墙下空间 100px（原 128）', () => {
    const wall = gridToPixel(0, 12).y - GRID.CELL_SIZE / 2;
    expect(wall).toBe(860);
    expect(960 - wall).toBe(100);
  });

  it('战斗区面积比 v9.49（672×448）大 ≥14%（实际 720×480 = +14.8%）', () => {
    const area = (GRID.ROWS * GRID.CELL_SIZE) * (GRID.COLS * GRID.CELL_SIZE);
    expect(area).toBeGreaterThanOrEqual(672 * 448 * 1.14);
  });

  it('敌人区右边 ≤ 510：右侧 SkillBar（中心 GAME_WIDTH-20，半径 16 → 左边 504）重叠 ≤ 6px', () => {
    const right = GRID.OFFSET_X + GRID.COLS * GRID.CELL_SIZE;
    expect(right).toBeLessThanOrEqual(510);
  });
});
