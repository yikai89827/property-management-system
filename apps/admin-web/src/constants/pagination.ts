/** 列表统一可选每页条数 */
export const PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100, 200] as const;

export const DEFAULT_PAGE_SIZE = 20;

/** Element Plus 分页完整布局：总数 / 每页条数 / 页码 / 跳转 */
export const PAGINATION_LAYOUT = 'total, sizes, prev, pager, next, jumper';

/** 窄屏分页：去掉 jumper，减少换行占位 */
export const PAGINATION_LAYOUT_COMPACT = 'total, prev, pager, next';
