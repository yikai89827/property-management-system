import { computed, onMounted, onUnmounted, ref } from 'vue';
import { ElNotification } from 'element-plus';
import { http } from '@/api/request';
import { useAuthStore } from '@/stores/auth';
import { PermissionCodes } from '@pms/shared';

export type InboxItem = {
  id: number;
  type: string;
  typeLabel: string;
  title: string;
  content: string;
  linkPath?: string | null;
  createdAt: string;
  read?: boolean;
};

/** 是否具备浏览器桌面通知条件（正式域名 HTTPS，或本地 localhost） */
export function canUseDesktopNotification() {
  return typeof window !== 'undefined' && 'Notification' in window && window.isSecureContext;
}

/** 解析 SSE 文本块为事件列表 */
function parseSseChunk(buffer: string): { events: { event: string; data: string }[]; rest: string } {
  const parts = buffer.split('\n\n');
  const rest = parts.pop() ?? '';
  const events: { event: string; data: string }[] = [];
  for (const block of parts) {
    if (!block.trim() || block.startsWith(':')) continue;
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length) events.push({ event, data: dataLines.join('\n') });
  }
  return { events, rest };
}

export function useAdminInbox() {
  const auth = useAuthStore();
  const unreadCount = ref(0);
  const latest = ref<InboxItem[]>([]);
  const desktopEnabled = ref(false);
  const connected = ref(false);
  /** 有新推送时闪烁提示，打开铃铛后清除 */
  const alerting = ref(false);
  const lastSeenAt = ref<string>(localStorage.getItem('pms_inbox_last_seen') || new Date(0).toISOString());

  let abort: AbortController | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let reconnectAttempt = 0;

  const canView = computed(() => auth.hasPermission(PermissionCodes.NOTIFICATION_VIEW));

  async function requestDesktopPermission() {
    if (!canUseDesktopNotification()) {
      desktopEnabled.value = false;
      return false;
    }
    if (Notification.permission === 'granted') {
      desktopEnabled.value = true;
      return true;
    }
    if (Notification.permission === 'denied') {
      desktopEnabled.value = false;
      return false;
    }
    const result = await Notification.requestPermission();
    desktopEnabled.value = result === 'granted';
    return desktopEnabled.value;
  }

  function showDesktop(item: InboxItem) {
    if (!desktopEnabled.value || !canUseDesktopNotification()) return;
    try {
      const n = new Notification(item.title, {
        body: item.content,
        tag: `inbox-${item.id}`,
      });
      n.onclick = () => {
        window.focus();
        if (item.linkPath) {
          window.location.hash = `#${item.linkPath}`;
        }
        n.close();
      };
    } catch {
      // ignore
    }
  }

  function showInAppToast(item: InboxItem) {
    ElNotification({
      title: item.title,
      message: item.content,
      type: 'warning',
      duration: 6000,
      onClick: () => {
        if (item.linkPath) window.location.hash = `#${item.linkPath}`;
      },
    });
  }

  function rememberSeen(items: InboxItem[]) {
    let newest = lastSeenAt.value;
    for (const item of items) {
      if (item.createdAt > newest) newest = item.createdAt;
    }
    if (newest > lastSeenAt.value) {
      lastSeenAt.value = newest;
      localStorage.setItem('pms_inbox_last_seen', newest);
    }
  }

  function handleNewItems(items: InboxItem[], bumpToast: boolean) {
    if (!items.length) return;
    const fresh = items.filter((item) => item.createdAt > lastSeenAt.value);
    if (bumpToast) {
      for (const item of [...fresh].reverse()) {
        showInAppToast(item);
        showDesktop(item);
      }
    }
    rememberSeen(items);
    // 预览列表：新消息插到前面去重
    const map = new Map<number, InboxItem>();
    for (const it of [...items, ...latest.value]) {
      if (!map.has(it.id)) map.set(it.id, it);
    }
    latest.value = [...map.values()]
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .slice(0, 8);
  }

  async function refreshLatest() {
    if (!canView.value || !auth.accessToken) return;
    try {
      const preview = await http.get<never, { list: InboxItem[]; unreadCount?: number }>(
        '/admin-inbox/messages',
        {
          params: { unreadOnly: '1', page: 1, pageSize: 8 },
          headers: { 'X-Session-Touch': '0' },
        },
      );
      latest.value = preview.list ?? [];
      const count = await http.get<never, { unreadCount: number }>('/admin-inbox/unread-count', {
        headers: { 'X-Session-Touch': '0' },
      });
      unreadCount.value = count.unreadCount ?? 0;
    } catch {
      // 静默
    }
  }

  function handleSseEvent(event: string, raw: string) {
    let data: any;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }
    if (event === 'snapshot') {
      unreadCount.value = data.unreadCount ?? 0;
      const items = (data.items ?? []) as InboxItem[];
      latest.value = items.slice(0, 8);
      // 首包只同步已见水位，不弹历史通知
      rememberSeen(items);
      return;
    }
    if (event === 'inbox') {
      const item = data.item as InboxItem;
      if (typeof data.unreadCount === 'number') unreadCount.value = data.unreadCount;
      if (item?.id) {
        handleNewItems([item], true);
        alerting.value = true;
      }
      return;
    }
    // heartbeat / connected：忽略
  }

  async function connectStream() {
    if (stopped || !canView.value) return;
    const token = localStorage.getItem('pms_access_token') || auth.accessToken;
    if (!token) return;

    abort?.abort();
    abort = new AbortController();
    connected.value = false;

    try {
      const res = await fetch('/api/v1/admin-inbox/stream', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'text/event-stream',
          'X-Session-Touch': '0',
        },
        signal: abort.signal,
        cache: 'no-store',
      });

      if (res.status === 401) {
        localStorage.removeItem('pms_access_token');
        window.location.hash = '#/login';
        return;
      }
      if (!res.ok || !res.body) {
        throw new Error(`SSE HTTP ${res.status}`);
      }

      connected.value = true;
      reconnectAttempt = 0;
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseSseChunk(buffer);
        buffer = parsed.rest;
        for (const ev of parsed.events) {
          handleSseEvent(ev.event, ev.data);
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      connected.value = false;
    } finally {
      connected.value = false;
    }

    if (!stopped && canView.value && auth.accessToken) {
      const delay = Math.min(30000, 1000 * 2 ** Math.min(reconnectAttempt, 4));
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(() => void connectStream(), delay);
    }
  }

  function start() {
    if (!canView.value) return;
    stopped = false;
    void requestDesktopPermission().then(() => {
      void connectStream();
    });
  }

  function stop() {
    stopped = true;
    connected.value = false;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    abort?.abort();
    abort = null;
  }

  /** 兼容旧调用名：打开铃铛时刷新预览列表 */
  async function poll() {
    await refreshLatest();
  }

  function acknowledgeAlert() {
    alerting.value = false;
  }

  onMounted(() => start());
  onUnmounted(() => stop());

  return {
    unreadCount,
    latest,
    desktopEnabled,
    connected,
    alerting,
    canView,
    canUseDesktopNotification: canUseDesktopNotification(),
    poll,
    refreshLatest,
    acknowledgeAlert,
    requestDesktopPermission,
    start,
    stop,
  };
}
