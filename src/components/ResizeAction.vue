<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { TriangleAlert } from "lucide-vue-next";

import Button from "@/components/ui/Button.vue";
import Dialog from "@/components/ui/Dialog.vue";
import Input from "@/components/ui/Input.vue";
import Select from "@/components/ui/Select.vue";
import { capabilitySummary } from "@/lib/capabilities";
import { formatBytes } from "@/lib/utils";
import { useAssetObjectUrl } from "@/composables/useAssetObjectUrl";
import { useAssetThumbnail } from "@/composables/useAssetThumbnail";
import type { Asset, Capability } from "@/types/api";

// Shared by image.resize and video.resize.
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
type ScaleOption = "" | "50" | "25" | "custom";
type Fit = "contain" | "cover" | "stretch";

const FIT_OPTIONS: { value: Fit; label: string; description: string }[] = [
  { value: "contain", label: "Contain", description: "Fits inside the size and keeps the proportions; one side may come out smaller." },
  { value: "cover", label: "Cover", description: "Fills the size and keeps the proportions; the edges that don't fit are trimmed." },
  { value: "stretch", label: "Stretch", description: "Exactly this size; the picture is squashed or stretched to fit." },
];

interface Preset {
  id: string;
  label: string;
  hint: string;
  // Bounding box the source is fitted into, keeping its aspect ratio. A
  // landscape box is turned for portrait sources. Undefined means original.
  box?: { width: number; height: number };
}

const PRESETS: Preset[] = [
  { id: "thumbnail", label: "Thumbnail", hint: "Fits 320 px", box: { width: 320, height: 320 } },
  { id: "web", label: "Web", hint: "Fits 1280 px", box: { width: 1280, height: 1280 } },
  { id: "fullhd", label: "Full HD", hint: "1920 × 1080", box: { width: 1920, height: 1080 } },
  { id: "4k", label: "4K", hint: "3840 × 2160", box: { width: 3840, height: 2160 } },
  { id: "original", label: "Original", hint: "No resize" },
];

const SCALE_PERCENTS = [50, 25];
const STAGE_PADDING = 24;
const MAX_DIMENSION = 20000;
const MAX_PERCENT = 400;

const isVideo = computed(() => props.asset.media_type === "video");
// Video formats need even sizes of at least 2 px.
const minDimension = computed(() => (isVideo.value ? 2 : 1));

// Images preview the full file; videos only their thumbnail frame, so the
// whole video isn't downloaded just to show the box.
const { url: imageObjectUrl } = useAssetObjectUrl(() => (isVideo.value ? null : props.asset.id));
const { thumbnailUrl } = useAssetThumbnail(() => (isVideo.value ? props.asset.id : null));
const previewUrl = computed(() => (isVideo.value ? thumbnailUrl.value : imageObjectUrl.value));

const stage = ref<HTMLDivElement | null>(null);
const stageSize = ref({ width: 0, height: 0 });
const natural = ref({ width: props.asset.width ?? 0, height: props.asset.height ?? 0 });
const width = ref(props.asset.width ?? 0);
const height = ref(props.asset.height ?? 0);
const aspectLock = ref(true);
const fit = ref<Fit>(defaultFit());
const customScaleOpen = ref(false);
const customPercentDraft = ref("");
const error = ref<string | null>(null);

// While dragging, the display scale is frozen so the box tracks the pointer;
// it refits to the stage once the drag ends.
const frozenScale = ref<number | null>(null);
let drag: { handle: Handle; startX: number; startY: number; startWidth: number; startHeight: number } | null = null;

function defaultFit(): Fit {
  const value = props.action.input_schema.properties?.fit?.default;
  return FIT_OPTIONS.some((option) => option.value === value) ? (value as Fit) : "stretch";
}

const fitDescription = computed(
  () => FIT_OPTIONS.find((option) => option.value === fit.value)?.description ?? "",
);

// Fit only matters when the proportions are unlocked; locked sizes already
// follow the source's aspect ratio.
const effectiveFit = computed<Fit>(() => (aspectLock.value ? "stretch" : fit.value));

const hasNatural = computed(() => natural.value.width > 0 && natural.value.height > 0);

const aspectRatio = computed(() =>
  hasNatural.value ? natural.value.width / natural.value.height : 1,
);

function clamp(value: number) {
  const max = MAX_DIMENSION;
  if (isVideo.value) {
    return Math.min(Math.max(Math.round(value / 2) * 2, 2), max);
  }
  return Math.min(Math.max(Math.round(value), 1), max);
}

function setSize(nextWidth: number, nextHeight: number) {
  width.value = clamp(nextWidth);
  height.value = clamp(nextHeight);
}

// --- Source -----------------------------------------------------------

const FORMAT_NAMES: Record<string, string> = { jpg: "JPEG", jpeg: "JPEG", tif: "TIFF" };

const sourceFormat = computed(() => {
  const extension = props.asset.extension.replace(/^\./, "").toLowerCase();
  if (extension) {
    return FORMAT_NAMES[extension] ?? extension.toUpperCase();
  }
  return props.asset.mime_type.split("/")[1]?.toUpperCase() ?? "";
});

const sourceSummary = computed(() =>
  [
    hasNatural.value ? `${natural.value.width}×${natural.value.height}` : "Unknown size",
    props.asset.size_bytes ? formatBytes(props.asset.size_bytes) : "",
    sourceFormat.value,
  ]
    .filter(Boolean)
    .join(" · "),
);

// --- Presets ----------------------------------------------------------

function presetSize(preset: Preset) {
  if (!hasNatural.value) {
    return null;
  }
  if (!preset.box) {
    return { width: natural.value.width, height: natural.value.height };
  }
  const portrait = natural.value.height > natural.value.width;
  const boxWidth = portrait ? Math.min(preset.box.width, preset.box.height) : Math.max(preset.box.width, preset.box.height);
  const boxHeight = portrait ? Math.max(preset.box.width, preset.box.height) : Math.min(preset.box.width, preset.box.height);
  const factor = Math.min(boxWidth / natural.value.width, boxHeight / natural.value.height);
  return {
    width: clamp(natural.value.width * factor),
    height: clamp(natural.value.height * factor),
  };
}

function matchesSize(size: { width: number; height: number } | null) {
  return !!size && size.width === width.value && size.height === height.value;
}

const activePresetId = computed(
  () => PRESETS.find((preset) => matchesSize(presetSize(preset)))?.id ?? null,
);

function applyPreset(preset: Preset) {
  const size = presetSize(preset);
  if (!size) {
    return;
  }
  aspectLock.value = true;
  customScaleOpen.value = false;
  setSize(size.width, size.height);
}

// --- Scale (50% / 25% / custom) ----------------------------------------

function scaledSize(percent: number) {
  return {
    width: clamp((natural.value.width * percent) / 100),
    height: clamp((natural.value.height * percent) / 100),
  };
}

function applyPercent(percent: number) {
  if (!hasNatural.value || !Number.isFinite(percent) || percent <= 0) {
    return;
  }
  const size = scaledSize(Math.min(percent, MAX_PERCENT));
  setSize(size.width, size.height);
}

// Current size as one percentage of the source, when both sides agree.
const uniformPercent = computed(() => {
  if (!hasNatural.value) {
    return null;
  }
  const pw = Math.round((width.value / natural.value.width) * 100);
  const ph = Math.round((height.value / natural.value.height) * 100);
  return pw === ph ? pw : null;
});

const scaleOption = computed<ScaleOption>({
  get: () => {
    if (customScaleOpen.value) {
      return "custom";
    }
    const match = SCALE_PERCENTS.find((percent) => matchesSize(scaledSize(percent)));
    return match ? (String(match) as ScaleOption) : "";
  },
  set: (value) => {
    if (value === "custom") {
      customScaleOpen.value = true;
      customPercentDraft.value = uniformPercent.value ? String(uniformPercent.value) : "";
      return;
    }
    customScaleOpen.value = false;
    if (value) {
      aspectLock.value = true;
      applyPercent(Number(value));
    }
  },
});

const customPercent = computed({
  get: () => customPercentDraft.value,
  set: (raw: string | number) => {
    customPercentDraft.value = String(raw);
    aspectLock.value = true;
    applyPercent(Number(raw));
  },
});

// Keep the custom percentage in step when the size changes another way
// (typing pixels, dragging, a preset).
watch([width, height], () => {
  if (!customScaleOpen.value) {
    return;
  }
  const draft = Number(customPercentDraft.value);
  if (draft > 0 && matchesSize(scaledSize(draft))) {
    return;
  }
  customPercentDraft.value = uniformPercent.value ? String(uniformPercent.value) : "";
});

// --- Output estimate ----------------------------------------------------

// What the job produces: contain keeps the proportions inside the box, so one
// side can come out smaller than requested.
const outputSize = computed(() => {
  if (effectiveFit.value !== "contain" || !hasNatural.value) {
    return { width: width.value, height: height.value };
  }
  const factor = Math.min(width.value / natural.value.width, height.value / natural.value.height);
  return {
    width: Math.min(width.value, clamp(natural.value.width * factor)),
    height: Math.min(height.value, clamp(natural.value.height * factor)),
  };
});

const percentLabel = computed(() => {
  if (!hasNatural.value) {
    return "";
  }
  const pw = Math.round((outputSize.value.width / natural.value.width) * 100);
  const ph = Math.round((outputSize.value.height / natural.value.height) * 100);
  return pw === ph ? `${pw}%` : `${pw}% × ${ph}%`;
});

// Rough: file size scales with the pixel count. Compression makes the real
// result differ, so it is shown as an approximation.
const estimatedBytes = computed(() => {
  const { width: outWidth, height: outHeight } = outputSize.value;
  if (!hasNatural.value || !props.asset.size_bytes || !outWidth || !outHeight) {
    return null;
  }
  const ratio = (outWidth * outHeight) / (natural.value.width * natural.value.height);
  return props.asset.size_bytes * ratio;
});

const isOriginalSize = computed(
  () =>
    outputSize.value.width === natural.value.width &&
    outputSize.value.height === natural.value.height,
);

// Whether any of the source's pixels get blown up. Stretch scales each side
// on its own; contain scales by the smaller factor and cover by the larger.
const enlarges = computed(() => {
  if (!hasNatural.value) {
    return false;
  }
  const scaleX = width.value / natural.value.width;
  const scaleY = height.value / natural.value.height;
  if (effectiveFit.value === "contain") {
    return Math.min(scaleX, scaleY) > 1;
  }
  return Math.max(scaleX, scaleY) > 1;
});

const previewFitClass = computed(
  () => ({ contain: "object-contain", cover: "object-cover", stretch: "object-fill" })[effectiveFit.value],
);

// --- Stage --------------------------------------------------------------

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

function onPreviewLoad(event: Event) {
  // A video's thumbnail is smaller than the video, so only an image's own
  // pixels say what the source size is.
  if (isVideo.value) {
    return;
  }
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

  setSize(nextWidth, nextHeight);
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
    fit.value = defaultFit();
    customScaleOpen.value = false;
    customPercentDraft.value = "";
    natural.value = { width: props.asset.width ?? 0, height: props.asset.height ?? 0 };
    reset();
    endDrag();
  },
);

onBeforeUnmount(() => observer?.disconnect());

function submit() {
  if (width.value < minDimension.value || height.value < minDimension.value) {
    error.value = "Set a width and height before continuing.";
    return;
  }
  const params: Record<string, unknown> = { width: width.value, height: height.value };
  if (!aspectLock.value) {
    params.fit = fit.value;
  }
  emit("submit", params);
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
      <p class="text-sm text-muted-foreground">
        <span class="font-medium text-foreground">Source:</span> {{ sourceSummary }}
      </p>

      <div class="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <button
          v-for="preset in PRESETS"
          :key="preset.id"
          type="button"
          class="rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
          :class="activePresetId === preset.id ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'bg-background'"
          :disabled="!hasNatural"
          @click="applyPreset(preset)"
        >
          <span class="block font-medium">{{ preset.label }}</span>
          <span class="block text-xs text-muted-foreground">{{ preset.hint }}</span>
        </button>
      </div>

      <div
        ref="stage"
        class="relative h-[50vh] touch-none select-none overflow-hidden rounded-lg border bg-muted"
      >
        <div
          v-if="hasNatural"
          class="pointer-events-none absolute border border-dashed border-muted-foreground/60"
          :style="originalStyle"
          title="Original size"
        />
        <div class="absolute shadow-lg ring-2 ring-primary" :style="boxStyle">
          <img
            v-if="previewUrl"
            :src="previewUrl"
            :alt="asset.original_filename"
            class="pointer-events-none block h-full w-full"
            :class="previewFitClass"
            draggable="false"
            @load="onPreviewLoad"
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

      <div class="grid grid-cols-1 items-end gap-4 sm:grid-cols-[1fr_1fr_auto]">
        <label class="block space-y-2">
          <span class="field-label">Width <span class="text-destructive">*</span></span>
          <Input
            v-model="widthInput"
            type="number"
            :step="isVideo ? 2 : 1"
            :min="minDimension"
            :max="MAX_DIMENSION"
            required
            suffix="px"
          />
        </label>
        <label class="block space-y-2">
          <span class="field-label">Height <span class="text-destructive">*</span></span>
          <Input
            v-model="heightInput"
            type="number"
            :step="isVideo ? 2 : 1"
            :min="minDimension"
            :max="MAX_DIMENSION"
            required
            suffix="px"
          />
        </label>
        <div class="space-y-2">
          <span class="field-label block">Scale</span>
          <div class="flex items-center gap-2">
            <Select v-model="scaleOption" class="w-32" :disabled="!hasNatural">
              <option value="" disabled>Choose…</option>
              <option value="50">50%</option>
              <option value="25">25%</option>
              <option value="custom">Custom</option>
            </Select>
            <Input
              v-if="scaleOption === 'custom'"
              v-model="customPercent"
              type="number"
              step="1"
              min="1"
              :max="MAX_PERCENT"
              class="w-28"
              suffix="%"
              aria-label="Custom percentage"
            />
          </div>
        </div>
      </div>

      <label class="flex w-fit cursor-pointer items-center gap-2 text-sm">
        <input v-model="aspectLock" type="checkbox" class="h-4 w-4 accent-primary" />
        Aspect lock
      </label>

      <div v-if="!aspectLock" class="flex flex-wrap items-start gap-4 rounded-lg border bg-background p-3">
        <label class="block space-y-2">
          <span class="field-label block">Fit mode</span>
          <Select v-model="fit" class="w-40">
            <option v-for="option in FIT_OPTIONS" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </Select>
        </label>
        <div class="flex min-w-0 flex-1 items-center gap-3">
          <!-- The dashed frame is the size you enter; the shape is the source. -->
          <svg
            viewBox="0 0 80 72"
            class="h-16 w-[72px] shrink-0 text-primary"
            role="img"
            :aria-label="`${fit} diagram`"
          >
            <defs>
              <clipPath id="resize-fit-frame">
                <rect x="8" y="16" width="64" height="40" />
              </clipPath>
            </defs>
            <g v-if="fit === 'contain'">
              <rect x="20" y="16" width="40" height="40" fill="currentColor" fill-opacity="0.2" />
              <circle cx="40" cy="36" r="11" fill="currentColor" />
            </g>
            <g v-else-if="fit === 'cover'">
              <rect x="8" y="4" width="64" height="64" fill="currentColor" fill-opacity="0.08" />
              <circle cx="40" cy="36" r="18" fill="currentColor" fill-opacity="0.25" />
              <g clip-path="url(#resize-fit-frame)">
                <rect x="8" y="4" width="64" height="64" fill="currentColor" fill-opacity="0.2" />
                <circle cx="40" cy="36" r="18" fill="currentColor" />
              </g>
            </g>
            <g v-else>
              <rect x="8" y="16" width="64" height="40" fill="currentColor" fill-opacity="0.2" />
              <ellipse cx="40" cy="36" rx="18" ry="11" fill="currentColor" />
            </g>
            <rect
              x="8"
              y="16"
              width="64"
              height="40"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-dasharray="4 3"
            />
          </svg>
          <p class="text-sm text-muted-foreground">{{ fitDescription }}</p>
        </div>
      </div>

      <div class="rounded-lg border bg-background p-3 text-sm">
        <span class="font-medium">Output:</span>
        {{ outputSize.width }}×{{ outputSize.height }} px
        <template v-if="percentLabel"> ({{ percentLabel }})</template>
        <template v-if="estimatedBytes !== null">
          · <span title="Estimated from the source file size; the real size depends on compression.">
            ≈ {{ formatBytes(estimatedBytes) }}
          </span>
        </template>
        <span v-if="isOriginalSize" class="text-muted-foreground"> · same as the source</span>
      </div>

      <p
        v-if="enlarges"
        class="flex items-start gap-2 rounded-md border border-[#9a62004d] bg-[#fbf3e6] p-3 text-sm text-warning"
        role="alert"
      >
        <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          This is larger than the original ({{ natural.width }}×{{ natural.height }}). Enlarging
          can't add detail, so the {{ isVideo ? "video" : "image" }} may look blurry and the file
          will be bigger.
        </span>
      </p>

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
