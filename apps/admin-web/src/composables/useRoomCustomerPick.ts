import { ref } from 'vue';

export type RoomCustomerCandidate = {
  id: number;
  roomNo: string;
  name: string;
  propertyType?: string;
  propertyTypeLabel?: string;
};

export function roomCandidatesOf(err: unknown): RoomCustomerCandidate[] {
  const data = (err as { data?: { candidates?: RoomCustomerCandidate[] } } | null)?.data;
  return Array.isArray(data?.candidates) ? data.candidates : [];
}

/** 同房号多套档案时弹出选择；收费页用 customerId 锁定其中一套 */
export function useRoomCustomerPick() {
  const customerId = ref<number | undefined>();
  const pickVisible = ref(false);
  const candidates = ref<RoomCustomerCandidate[]>([]);
  let pending: ((id: number | null) => void) | null = null;

  function resetCustomerId() {
    customerId.value = undefined;
  }

  function rememberCustomerId(id: unknown) {
    const n = Number(id);
    customerId.value = Number.isFinite(n) && n > 0 ? n : undefined;
  }

  function askPick(err: unknown): Promise<number | null> | null {
    const list = roomCandidatesOf(err);
    if (list.length < 2) return null;
    candidates.value = list;
    pickVisible.value = true;
    return new Promise((resolve) => {
      pending = resolve;
    });
  }

  function confirmPick(id: number) {
    customerId.value = id;
    pickVisible.value = false;
    pending?.(id);
    pending = null;
  }

  function cancelPick() {
    pickVisible.value = false;
    pending?.(null);
    pending = null;
  }

  return {
    customerId,
    pickVisible,
    candidates,
    resetCustomerId,
    rememberCustomerId,
    askPick,
    confirmPick,
    cancelPick,
  };
}
