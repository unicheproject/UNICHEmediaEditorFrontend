<script setup lang="ts">
import { computed, ref } from "vue";

import TimeInput from "@/components/ui/TimeInput.vue";
import { cn } from "@/lib/utils";
import { formatTime } from "@/lib/time";

// One track with a start and an end handle. The span between them is
// highlighted and its length shown live; both ends also have a typable box.
const props = withDefaults(
  defineProps<{
    start: number;
    end: number;
    max: number;
    // Smallest allowed span between the handles, in seconds.
    minGap?: number;
    disabled?: boolean;
  }>(),
  { minGap: 0.1, disabled: false },
);

const emit = defineEmits<{
  "update:start": [value: number];
  "update:end": [value: number];
  // The time of the handle being moved, so the caller can show that frame.
  preview: [value: number];
}>();

type Handle = "start" | "end";

const track = ref<HTMLElement | null>(null);
const dragging = ref<Handle | null>(null);

const gap = computed(() => Math.min(props.minGap, props.max));
const spanDuration = computed(() => Math.max(props.end - props.start, 0));

function percent(value: number) {
  return props.max ? `${(value / props.max) * 100}%` : "0%";
}

function rounded(value: number) {
  return Number(value.toFixed(3));
}

// Moves one handle, never past the other one (keeping at least `gap` apart).
function setHandle(handle: Handle, raw: number) {
  if (handle === "start") {
    const value = rounded(Math.min(Math.max(raw, 0), props.end - gap.value));
    emit("update:start", Math.max(value, 0));
    emit("preview", Math.max(value, 0));
  } else {
    const value = rounded(Math.max(Math.min(raw, props.max), props.start + gap.value));
    emit("update:end", Math.min(value, props.max));
    emit("preview", Math.min(value, props.max));
  }
}

function timeAt(clientX: number) {
  const rect = track.value?.getBoundingClientRect();
  if (!rect || !rect.width) {
    return 0;
  }
  return (Math.min(Math.max(clientX - rect.left, 0), rect.width) / rect.width) * props.max;
}

// Clicking the track grabs the nearer handle; when both sit on the same
// spot, the side clicked on decides.
function nearestHandle(time: number): Handle {
  const toStart = Math.abs(time - props.start);
  const toEnd = Math.abs(time - props.end);
  if (toStart === toEnd) {
    return time < props.start ? "start" : "end";
  }
  return toStart < toEnd ? "start" : "end";
}

function onPointerDown(event: PointerEvent, handle?: Handle) {
  if (props.disabled || !props.max || event.button !== 0) {
    return;
  }
  event.preventDefault();
  const time = timeAt(event.clientX);
  dragging.value = handle ?? nearestHandle(time);
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  document.getElementById(handleId(dragging.value))?.focus();
  if (!handle) {
    setHandle(dragging.value, time);
  }
}

function onPointerMove(event: PointerEvent) {
  if (dragging.value) {
    setHandle(dragging.value, timeAt(event.clientX));
  }
}

function onPointerUp() {
  dragging.value = null;
}

// Arrow keys nudge by 0.1s (1s with Shift); Home/End jump to the limits.
function onKeydown(event: KeyboardEvent, handle: Handle) {
  if (props.disabled) {
    return;
  }
  const current = handle === "start" ? props.start : props.end;
  const step = event.shiftKey ? 1 : 0.1;
  const moves: Record<string, number> = {
    ArrowLeft: current - step,
    ArrowDown: current - step,
    ArrowRight: current + step,
    ArrowUp: current + step,
    Home: 0,
    End: props.max,
  };
  if (event.key in moves) {
    event.preventDefault();
    setHandle(handle, moves[event.key]);
  }
}

const uid = Math.random().toString(36).slice(2, 8);
function handleId(handle: Handle) {
  return `time-range-${uid}-${handle}`;
}

const handles = computed(() => [
  { key: "start" as const, label: "Trim start", value: props.start, min: 0, max: props.end - gap.value },
  { key: "end" as const, label: "Trim end", value: props.end, min: props.start + gap.value, max: props.max },
]);
</script>

<template>
  <div :class="cn('space-y-4', disabled && 'opacity-50')">
    <!-- Tall hit area around a thin track, so the handles are easy to grab. -->
    <div
      ref="track"
      :class="cn('relative mx-2.5 h-8 touch-none select-none', disabled ? 'cursor-not-allowed' : 'cursor-pointer')"
      @pointerdown="onPointerDown($event)"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    >
      <div class="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-muted" />
      <div
        class="absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-primary"
        :style="{ left: percent(start), width: percent(spanDuration) }"
      />
      <button
        v-for="handle in handles"
        :id="handleId(handle.key)"
        :key="handle.key"
        type="button"
        role="slider"
        :aria-label="handle.label"
        :aria-valuemin="handle.min"
        :aria-valuemax="handle.max"
        :aria-valuenow="handle.value"
        :aria-valuetext="formatTime(handle.value)"
        :disabled="disabled"
        :class="
          cn(
            'absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary bg-background shadow transition-shadow',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
            dragging === handle.key ? 'z-20 cursor-grabbing ring-4 ring-primary/20' : 'z-10 cursor-grab',
          )
        "
        :style="{ left: percent(handle.value) }"
        @pointerdown.stop="onPointerDown($event, handle.key)"
        @keydown="onKeydown($event, handle.key)"
      >
        <span
          v-if="dragging === handle.key"
          class="pointer-events-none absolute bottom-full left-1/2 mb-2 -translate-x-1/2 whitespace-nowrap rounded bg-foreground px-1.5 py-0.5 font-mono text-xs text-background"
        >
          {{ formatTime(handle.value) }}
        </span>
      </button>
    </div>

    <div class="flex flex-wrap items-end justify-between gap-3">
      <label class="space-y-1">
        <span class="field-label block">Start</span>
        <TimeInput
          :model-value="start"
          :max="max"
          :disabled="disabled"
          label="Start"
          @update:model-value="setHandle('start', $event)"
        />
      </label>

      <div class="text-center">
        <p class="text-xs text-muted-foreground">Resulting duration</p>
        <p class="font-mono text-lg font-semibold tabular-nums">{{ formatTime(spanDuration) }}</p>
      </div>

      <label class="space-y-1 text-right">
        <span class="field-label block">End</span>
        <TimeInput
          :model-value="end"
          :max="max"
          :disabled="disabled"
          label="End"
          @update:model-value="setHandle('end', $event)"
        />
      </label>
    </div>
  </div>
</template>
