import { onMounted, onUnmounted, ref, type Ref } from 'vue';

/** 响应式媒体查询；浏览器环境初始即按 match 取值，避免首屏闪桌面侧栏。 */
export function useMediaQuery(query: string): Ref<boolean> {
  const matched = ref(typeof window !== 'undefined' ? window.matchMedia(query).matches : false);
  let mql: MediaQueryList | null = null;

  const sync = () => {
    matched.value = !!mql?.matches;
  };

  onMounted(() => {
    mql = window.matchMedia(query);
    sync();
    mql.addEventListener('change', sync);
  });

  onUnmounted(() => {
    mql?.removeEventListener('change', sync);
    mql = null;
  });

  return matched;
}
