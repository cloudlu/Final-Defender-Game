export const GRID = {
  COLS: 8,
  ROWS: 12, // 敌人活动区 12 行；城墙在 row 12（GRID.ROWS）
  // v9.50b 布局：战斗区加大 + 城墙靠近底部 + 顶部天空还原到原版高度（三者零和，画布 960 固定）。
  // 宽：540 = 2×OFFSET_X + 8×CELL → 边距 30 时格子 60（再大会和右侧 SkillBar 明显重叠）
  // 高：玩家 row 12（墙下方那格的中心 = 墙后 30px）+ 脚 16 → 墙下 68px 容纳 Q 版大头；天空带 = OFFSET_Y-44-48
  // 结果：战斗区 720×480（原 672×448，面积 +14.8%）；墙 y=892（原 832，下移 60）；墙下 68px（原 128）；
  //      天空带 80px（原版 82）。引擎全用格子坐标，改这三个值不影响难度。
  CELL_SIZE: 60,
  OFFSET_X: 30,
  OFFSET_Y: 172,
};

export const GAME_WIDTH = 540;
export const GAME_HEIGHT = 960;

export function gridToPixel(col, row) {
  return {
    x: GRID.OFFSET_X + col * GRID.CELL_SIZE + GRID.CELL_SIZE / 2,
    y: GRID.OFFSET_Y + row * GRID.CELL_SIZE + GRID.CELL_SIZE / 2,
  };
}

export function pixelToGrid(x, y) {
  return {
    col: Math.floor((x - GRID.OFFSET_X) / GRID.CELL_SIZE),
    row: Math.floor((y - GRID.OFFSET_Y) / GRID.CELL_SIZE),
  };
}

export function distanceCells(c1, r1, c2, r2) {
  return Math.sqrt((c1 - c2) ** 2 + (r1 - r2) ** 2);
}
