<template>
  <el-dialog :model-value="modelValue" title="该房号有多套档案" width="440px" @close="emit('cancel')">
    <p class="hint">同一房号可对应门面一楼、二楼等不同房屋性质，请选择本次要操作的档案。</p>
    <el-radio-group v-model="picked" class="pick-list">
      <el-radio v-for="c in candidates" :key="c.id" :value="c.id" class="pick-item">
        {{ c.propertyTypeLabel || c.propertyType || '档案' }} · {{ c.roomNo }} · {{ c.name }}
      </el-radio>
    </el-radio-group>
    <template #footer>
      <el-button @click="emit('cancel')">取消</el-button>
      <el-button type="primary" :disabled="!picked" @click="picked && emit('confirm', picked)">确定</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import type { RoomCustomerCandidate } from '@/composables/useRoomCustomerPick';

const props = defineProps<{
  modelValue: boolean;
  candidates: RoomCustomerCandidate[];
}>();
const emit = defineEmits<{
  confirm: [id: number];
  cancel: [];
}>();
const picked = ref<number | undefined>();
watch(
  () => props.modelValue,
  (open) => {
    if (open) picked.value = props.candidates[0]?.id;
  },
);
</script>

<style scoped>
.hint { margin: 0 0 12px; color: #606266; font-size: 13px; line-height: 1.5; }
.pick-list { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.pick-item { margin-right: 0; height: auto; white-space: normal; }
</style>
