<script setup lang="ts">
import { computed } from "vue";

import Input from "@/components/ui/Input.vue";
import { cn } from "@/lib/utils";

const props = defineProps<{
  modelValue?: string | number;
  min?: number;
  max?: number;
  step?: string | number;
  required?: boolean;
  suffix?: string;
  // Shown in the numeric field while no value is set.
  placeholder?: string;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: string];
}>();

const sliderMin = computed(() => props.min ?? 0);
const sliderMax = computed(() => props.max ?? 100);

// Size the numeric field to fit its widest value (sign, digits and the
// step's decimals) plus the unit, rather than a fixed width that clips.
const fieldWidth = computed(() => {
  const decimals = String(props.step ?? "").split(".")[1]?.length ?? 0;
  const valueChars = Math.max(
    ...[sliderMin.value, sliderMax.value].map(
      (bound) => String(Math.trunc(bound)).length + (decimals ? decimals + 1 : 0),
    ),
  );
  const suffixChars = props.suffix?.length ?? 0;
  // The placeholder shows while unset, so it must fit too.
  const placeholderChars = (props.placeholder ?? "Not set").length;
  if (placeholderChars > valueChars) {
    return `calc(${placeholderChars + suffixChars}ch + 80px)`;
  }
  // 14px left padding, ~6px between value and unit, 44px for the stepper and
  // right padding, 3px of borders, plus a little breathing room.
  return `calc(${valueChars + suffixChars}ch + 80px)`;
});

// No value yet: the field is left out of the job and the backend default
// applies. The slider is then drawn muted with its thumb parked at a neutral
// spot (0 when in range, e.g. 0 dB, otherwise the middle) so it doesn't read
// as if the minimum had been chosen; moving it sets a real value.
const isUnset = computed(() => Number.isNaN(Number.parseFloat(String(props.modelValue ?? ""))));
const neutralValue = computed(() =>
  sliderMin.value <= 0 && sliderMax.value >= 0 ? 0 : (sliderMin.value + sliderMax.value) / 2,
);

// Keep the slider thumb in range while the numeric field holds an empty or
// out-of-range draft value.
const sliderValue = computed(() => {
  const parsed = Number.parseFloat(String(props.modelValue ?? ""));
  if (Number.isNaN(parsed)) {
    return neutralValue.value;
  }
  return Math.min(Math.max(parsed, sliderMin.value), sliderMax.value);
});
</script>

<template>
  <div class="flex items-center gap-3">
    <div class="min-w-0 flex-1">
      <input
        :class="cn('w-full', isUnset ? 'accent-muted-foreground opacity-50 hover:opacity-80' : 'accent-primary')"
        type="range"
        :min="sliderMin"
        :max="sliderMax"
        :step="step"
        :value="sliderValue"
        @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
      />
      <div class="flex justify-between text-xs text-muted-foreground">
        <span>{{ sliderMin }}</span>
        <span>{{ sliderMax }}</span>
      </div>
    </div>
    <div class="shrink-0">
      <Input
        :style="{ width: fieldWidth }"
        type="number"
        :model-value="modelValue"
        :min="sliderMin"
        :max="sliderMax"
        :step="step"
        :required="required"
        :suffix="suffix"
        :placeholder="placeholder ?? 'Not set'"
        @update:model-value="emit('update:modelValue', String($event))"
      />
    </div>
  </div>
</template>
