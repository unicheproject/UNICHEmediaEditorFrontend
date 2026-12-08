<script setup lang="ts">
import TimeInput from "@/components/ui/TimeInput.vue";

// A time slider paired with a typable box (TimeInput), kept in sync both ways.
const props = withDefaults(
  defineProps<{
    modelValue: number;
    max: number;
    min?: number;
    step?: number;
    disabled?: boolean;
    label?: string;
  }>(),
  { min: 0, step: 0.001, disabled: false, label: "Time" },
);

const emit = defineEmits<{
  "update:modelValue": [value: number];
}>();

function onSlider(event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  emit("update:modelValue", Math.min(Math.max(value, props.min), props.max));
}
</script>

<template>
  <div class="flex items-center gap-3">
    <!-- :max is bound before :value so the browser never clamps a new value
         against a stale maximum. -->
    <input
      class="min-w-0 flex-1 accent-primary"
      type="range"
      :min="min"
      :max="max || 0"
      :step="step"
      :value="modelValue"
      :disabled="disabled"
      :aria-label="label"
      @input="onSlider"
    />
    <TimeInput
      :model-value="modelValue"
      :min="min"
      :max="max"
      :disabled="disabled"
      :label="label"
      @update:model-value="emit('update:modelValue', $event)"
    />
  </div>
</template>
