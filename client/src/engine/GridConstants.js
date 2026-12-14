export const GRID = {
  COLS: 8,
  ROWS: 12, // 敌人活动区 12 行；城墙在 row 12（GRID.ROWS）
  // v9.50 布局：战斗区加大 + 城墙靠近底部（用户："留出更多空间给战斗区域"）。
  // 约束：宽 540 = 2×OFFSET_X + 8×CELL → 边距 30 时格子 60（再大会和右侧 SkillBar 明显重叠）。
  // 高度：玩家 row 12.7、脚 +16，要不出 960 画布 → OFFSET_Y = 140。
  // 结果：战斗区 720×480（原 672×448，面积 +14.8%）；墙 y=860（原 832，下移 28）；墙下空间 100px（原 128）。
  // 引擎全用格子坐标，改这三个值不影响难度；只有 distanceCells 的"0.55 格"碰撞半径随格子等比放大。
  CELL_SIZE: 60,
  OFFSET_X: 30,
  OFFSET_Y: 140,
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
