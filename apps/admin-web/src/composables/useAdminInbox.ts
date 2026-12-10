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

const POLL_MS = 15000;

/** 是否具备浏览器桌面通知条件（正式域名 HTTPS，或本地 localhost） */
export function canUseDesktopNotification() {
  return typeof window !== 'undefined' && 'Notification' in window && window.isSecureContext;
}

export function useAdminInbox() {
  const auth = useAuthStore();
  const unreadCount = ref(0);
  const latest = ref<InboxItem[]>([]);
  const desktopEnabled = ref(false);
  const lastSeenAt = ref<string>(localStorage.getItem('pms_inbox_last_seen') || new Date(0).toISOString());
  let timer: ReturnType<typeof setInterval> | null = null;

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

  async function poll() {
    if (!canView.value || !auth.accessToken) return;
    try {
      const data = await http.get<
        never,
        { unreadCount: number; items: InboxItem[] }
      >('/admin-inbox/poll', {
        params: { after: lastSeenAt.value },
        headers: { 'X-Session-Touch': '0' },
      });
      unreadCount.value = data.unreadCount ?? 0;
      // 下拉预览：拉最近未读列表（不带 after）
      const preview = await http.get<never, { list: InboxItem[] }>('/admin-inbox/messages', {
        params: { unreadOnly: '1', page: 1, pageSize: 8 },
        headers: { 'X-Session-Touch': '0' },
      });
      latest.value = preview.list ?? [];

      const items = data.items ?? [];
      // 仅对「晚于上次已见」的新消息弹一次
      for (const item of [...items].reverse()) {
        if (item.createdAt > lastSeenAt.value) {
          showInAppToast(item);
          showDesktop(item);
        }
      }
      const newest = items[0]?.createdAt;
      if (newest && newest > lastSeenAt.value) {
        lastSeenAt.value = newest;
        localStorage.setItem('pms_inbox_last_seen', newest);
      }
    } catch {
      // 静默：无权限或未登录时不打扰
    }
  }

  function start() {
    if (!canView.value) return;
    void requestDesktopPermission().then(() => poll());
    timer = setInterval(() => void poll(), POLL_MS);
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  onMounted(() => start());
  onUnmounted(() => stop());

  return {
    unreadCount,
    latest,
    desktopEnabled,
    canView,
    canUseDesktopNotification: canUseDesktopNotification(),
    poll,
    requestDesktopPermission,
    start,
    stop,
  };
}
