<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";

import Button from "@/components/ui/Button.vue";
import Dialog from "@/components/ui/Dialog.vue";
import Input from "@/components/ui/Input.vue";
import { capabilitySummary } from "@/lib/capabilities";
import { useAssetObjectUrl } from "@/composables/useAssetObjectUrl";
import type { Asset, Capability } from "@/types/api";

const props = defineProps<{
  action: Capability;
  asset: Asset;
  open: boolean;
}>();

const emit = defineEmits<{
  close: [];
  submit: [params: Record<string, unknown>];
}>();

type Handle = "e" | "s" | "se";

const STAGE_PADDING = 24;
const MAX_DIMENSION = 20000;

const { url: imageUrl } = useAssetObjectUrl(() => props.asset.id);

const stage = ref<HTMLDivElement | null>(null);
const stageSize = ref({ width: 0, height: 0 });
const natural = ref({ width: props.asset.width ?? 0, height: props.asset.height ?? 0 });
const width = ref(props.asset.width ?? 0);
const height = ref(props.asset.height ?? 0);
const aspectLock = ref(true);
const error = ref<string | null>(null);

// While dragging, the display scale is frozen so the box tracks the pointer;
// it refits to the stage once the drag ends.
const frozenScale = ref<number | null>(null);
let drag: { handle: Handle; startX: number; startY: number; startWidth: number; startHeight: number } | null = null;

const aspectRatio = computed(() =>
  natural.value.width && natural.value.height ? natural.value.width / natural.value.height : 1,
);

// Fit whichever is larger — the original or the target size — into the stage,
// so both the reference outline and the resized box stay visible.
const fitScale = computed(() => {
  const availableWidth = stageSize.value.width - STAGE_PADDING * 2;
  const availableHeight = stageSize.value.height - STAGE_PADDING * 2;
  const contentWidth = Math.max(natural.value.width, width.value, 1);
  const contentHeight = Math.max(natural.value.height, height.value, 1);
  if (availableWidth <= 0 || availableHeight <= 0) {
    return 0;
  }
  return Math.min(availableWidth / contentWidth, availableHeight / contentHeight, 1);
});

const scale = computed(() => frozenScale.value ?? fitScale.value);

const boxStyle = computed(() => ({
  left: `${STAGE_PADDING}px`,
  top: `${STAGE_PADDING}px`,
  width: `${Math.max(width.value, 1) * scale.value}px`,
  height: `${Math.max(height.value, 1) * scale.value}px`,
}));

const originalStyle = computed(() => ({
  left: `${STAGE_PADDING}px`,
  top: `${STAGE_PADDING}px`,
  width: `${natural.value.width * scale.value}px`,
  height: `${natural.value.height * scale.value}px`,
}));

const percentLabel = computed(() => {
  if (!natural.value.width || !natural.value.height) {
    return "";
  }
  const pw = Math.round((width.value / natural.value.width) * 100);
  const ph = Math.round((height.value / natural.value.height) * 100);
  return pw === ph ? `${pw}%` : `${pw}% × ${ph}%`;
});

function clamp(value: number) {
  return Math.min(Math.max(Math.round(value), 1), MAX_DIMENSION);
}

const widthInput = computed({
  get: () => (width.value ? String(width.value) : ""),
  set: (raw: string | number) => {
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) {
      return;
    }
    width.value = clamp(value);
    if (aspectLock.value) {
      height.value = clamp(width.value / aspectRatio.value);
    }
  },
});

const heightInput = computed({
  get: () => (height.value ? String(height.value) : ""),
  set: (raw: string | number) => {
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) {
      return;
    }
    height.value = clamp(value);
    if (aspectLock.value) {
      width.value = clamp(height.value * aspectRatio.value);
    }
  },
});

watch(aspectLock, (locked) => {
  if (locked && width.value) {
    height.value = clamp(width.value / aspectRatio.value);
  }
});

function onImageLoad(event: Event) {
  const img = event.target as HTMLImageElement;
  natural.value = { width: img.naturalWidth, height: img.naturalHeight };
  if (!props.asset.width || !props.asset.height) {
    width.value = img.naturalWidth;
    height.value = img.naturalHeight;
  }
}

function reset() {
  width.value = natural.value.width;
  height.value = natural.value.height;
}

function startDrag(handle: Handle, event: PointerEvent) {
  if (!scale.value) {
    return;
  }
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  frozenScale.value = scale.value;
  drag = {
    handle,
    startX: event.clientX,
    startY: event.clientY,
    startWidth: width.value,
    startHeight: height.value,
  };
}

function onDrag(event: PointerEvent) {
  if (!drag || !frozenScale.value) {
    return;
  }
  const dx = (event.clientX - drag.startX) / frozenScale.value;
  const dy = (event.clientY - drag.startY) / frozenScale.value;
  let nextWidth = drag.handle === "s" ? drag.startWidth : drag.startWidth + dx;
  let nextHeight = drag.handle === "e" ? drag.startHeight : drag.startHeight + dy;

  if (aspectLock.value) {
    if (drag.handle === "e") {
      nextHeight = nextWidth / aspectRatio.value;
    } else if (drag.handle === "s") {
      nextWidth = nextHeight * aspectRatio.value;
    } else if (Math.abs(dx) >= Math.abs(dy * aspectRatio.value)) {
      // Corner: follow whichever axis moved further, relative to the ratio.
      nextHeight = nextWidth / aspectRatio.value;
    } else {
      nextWidth = nextHeight * aspectRatio.value;
    }
  }

  width.value = clamp(nextWidth);
  height.value = clamp(nextHeight);
}

function endDrag() {
  drag = null;
  frozenScale.value = null;
}

let observer: ResizeObserver | null = null;

watch(stage, (element) => {
  observer?.disconnect();
  observer = null;
  if (!element) {
    return;
  }
  observer = new ResizeObserver(([entry]) => {
    stageSize.value = { width: entry.contentRect.width, height: entry.contentRect.height };
  });
  observer.observe(element);
});

watch(
  () => [props.open, props.asset.id],
  () => {
    error.value = null;
    aspectLock.value = true;
    natural.value = { width: props.asset.width ?? 0, height: props.asset.height ?? 0 };
    reset();
    endDrag();
  },
);

onBeforeUnmount(() => observer?.disconnect());

function submit() {
  if (width.value <= 0 || height.value <= 0) {
    error.value = "Set a width and height before continuing.";
    return;
  }
  emit("submit", { width: width.value, height: height.value });
}
</script>

<template>
  <Dialog
    :open="open"
    :title="action.title"
    :description="capabilitySummary(action)"
    class="max-h-[92vh] max-w-4xl overflow-auto"
    @close="emit('close')"
  >
    <form class="space-y-4" @submit.prevent="submit">
      <div
        ref="stage"
        class="relative h-[60vh] touch-none select-none overflow-hidden rounded-lg border bg-muted"
      >
        <div
          v-if="natural.width && natural.height"
          class="pointer-events-none absolute border border-dashed border-muted-foreground/60"
          :style="originalStyle"
          title="Original size"
        />
        <div class="absolute shadow-lg ring-2 ring-primary" :style="boxStyle">
          <img
            v-if="imageUrl"
            :src="imageUrl"
            :alt="asset.original_filename"
            class="pointer-events-none block h-full w-full"
            draggable="false"
            @load="onImageLoad"
          />
          <div
            class="absolute -right-1.5 top-1/2 h-8 w-3 -translate-y-1/2 cursor-ew-resize rounded-sm border-2 border-primary bg-background"
            title="Drag to resize width"
            @pointerdown.prevent="startDrag('e', $event)"
            @pointermove="onDrag"
            @pointerup="endDrag"
            @pointercancel="endDrag"
          />
          <div
            class="absolute -bottom-1.5 left-1/2 h-3 w-8 -translate-x-1/2 cursor-ns-resize rounded-sm border-2 border-primary bg-background"
            title="Drag to resize height"
            @pointerdown.prevent="startDrag('s', $event)"
            @pointermove="onDrag"
            @pointerup="endDrag"
            @pointercancel="endDrag"
          />
          <div
            class="absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize rounded-sm border-2 border-primary bg-background"
            title="Drag to resize"
            @pointerdown.prevent="startDrag('se', $event)"
            @pointermove="onDrag"
            @pointerup="endDrag"
            @pointercancel="endDrag"
          />
        </div>
      </div>

      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label class="block space-y-2">
          <span class="field-label">Width <span class="text-destructive">*</span></span>
          <Input v-model="widthInput" type="number" step="1" min="1" :max="MAX_DIMENSION" required suffix="px" />
        </label>
        <label class="block space-y-2">
          <span class="field-label">Height <span class="text-destructive">*</span></span>
          <Input v-model="heightInput" type="number" step="1" min="1" :max="MAX_DIMENSION" required suffix="px" />
        </label>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background p-3 text-sm">
        <label class="flex cursor-pointer items-center gap-2">
          <input v-model="aspectLock" type="checkbox" class="h-4 w-4 accent-primary" />
          Aspect lock
        </label>
        <span class="text-muted-foreground">
          Original: {{ natural.width }} × {{ natural.height }} px
          <template v-if="percentLabel"> · {{ percentLabel }}</template>
        </span>
        <Button type="button" variant="outline" size="sm" @click="reset">Reset size</Button>
      </div>

      <p v-if="error" class="rounded-md border border-destructive/30 bg-destructive/10 p-3">
        {{ error }}
      </p>

      <div class="flex justify-end gap-2 border-t pt-4">
        <Button variant="outline" @click="emit('close')">Cancel</Button>
        <Button type="submit">Create job</Button>
      </div>
    </form>
  </Dialog>
</template>
