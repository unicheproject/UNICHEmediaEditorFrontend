<script setup lang="ts">
import { computed, ref } from "vue";

import { cn } from "@/lib/utils";
import { formatTime, parseTime } from "@/lib/time";

// A time slider paired with a typable box, kept in sync both ways. The box
// shows mm:ss.mmm and accepts seconds, mm:ss or hh:mm:ss; a typed value is
// applied on Enter or when the box loses focus (Escape discards it), so the
// video doesn't jump around mid-typing.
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

// The text being typed; null while the box just mirrors the model, so live
// updates (e.g. the playhead during playback) don't overwrite a draft.
const draft = ref<string | null>(null);
const invalid = ref(false);

const boxText = computed(() => draft.value ?? formatTime(props.modelValue));

function clamp(value: number) {
  return Math.min(Math.max(value, props.min), props.max);
}

function onSlider(event: Event) {
  emit("update:modelValue", clamp(Number((event.target as HTMLInputElement).value)));
}

function onType(event: Event) {
  draft.value = (event.target as HTMLInputElement).value;
  invalid.value = false;
}

function commit() {
  if (draft.value === null) {
    return;
  }
  const parsed = parseTime(draft.value);
  if (parsed === null) {
    invalid.value = true;
    return;
  }
  draft.value = null;
  invalid.value = false;
  emit("update:modelValue", clamp(Number(parsed.toFixed(3))));
}

function discard() {
  draft.value = null;
  invalid.value = false;
}

function onBlur() {
  commit();
  // An unparsable entry is dropped on blur rather than left in the box.
  discard();
}
</script>

<template>
  <div class="flex items-center gap-3">
    <!-- :max is bound before :value so the browser never clamps a new value
         against a stale maximum (see VideoTimelineAction). -->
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
    <input
      :class="
        cn(
          'form-input w-[7.5rem] shrink-0 text-center font-mono tabular-nums disabled:cursor-not-allowed disabled:opacity-50',
          invalid && 'border-destructive focus-visible:ring-destructive',
        )
      "
      type="text"
      inputmode="decimal"
      spellcheck="false"
      :value="boxText"
      :disabled="disabled"
      :aria-label="`${label} (mm:ss.mmm or seconds)`"
      :aria-invalid="invalid"
      title="Type a time as mm:ss.mmm or in seconds, then press Enter"
      @input="onType"
      @keydown.enter.prevent="commit"
      @keydown.esc="discard"
      @blur="onBlur"
    />
  </div>
</template>
