<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { useAssetObjectUrl } from "@/composables/useAssetObjectUrl";
import type { Asset } from "@/types/api";

// Live preview for image.colour.adjust. It mirrors what the backend runs:
// ImageMagick `-modulate brightness,saturation,100` (HSL lightness and
// saturation scaled by the percentages), then `-brightness-contrast 0xC`
// (a linear curve around mid-grey). It renders a downscaled copy, so very
// fine detail can differ slightly from the final image.
const props = defineProps<{
  asset: Asset;
  brightness: number;
  contrast: number;
  saturation: number;
}>();

const MAX_PREVIEW_SIDE = 1200;

const { url, error: loadError } = useAssetObjectUrl(() => props.asset.id);

const canvas = ref<HTMLCanvasElement | null>(null);
const loading = ref(true);
const showOriginal = ref(false);
let source: ImageData | null = null;
let frame = 0;

watch(url, (value) => {
  source = null;
  loading.value = true;
  if (!value) {
    return;
  }
  const image = new Image();
  image.onload = () => {
    if (url.value !== value) {
      return;
    }
    const factor = Math.min(1, MAX_PREVIEW_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * factor));
    const height = Math.max(1, Math.round(image.naturalHeight * factor));
    const scratch = document.createElement("canvas");
    scratch.width = width;
    scratch.height = height;
    const context = scratch.getContext("2d", { willReadFrequently: true });
    if (!context) {
      return;
    }
    context.drawImage(image, 0, 0, width, height);
    source = context.getImageData(0, 0, width, height);
    loading.value = false;
    schedule();
  };
  image.src = value;
}, { immediate: true });

const settings = computed(() => ({
  brightness: props.brightness,
  contrast: props.contrast,
  saturation: props.saturation,
  original: showOriginal.value,
}));

watch(settings, schedule);
watch(canvas, schedule);

// Coalesce slider moves into one render per animation frame.
function schedule() {
  if (frame) {
    return;
  }
  frame = requestAnimationFrame(() => {
    frame = 0;
    render();
  });
}

function hueToChannel(m1: number, m2: number, hue: number) {
  let h = hue;
  if (h < 0) h += 1;
  if (h > 1) h -= 1;
  if (6 * h < 1) return m1 + (m2 - m1) * 6 * h;
  if (2 * h < 1) return m2;
  if (3 * h < 2) return m1 + (m2 - m1) * (2 / 3 - h) * 6;
  return m1;
}

function render() {
  const element = canvas.value;
  if (!element || !source) {
    return;
  }
  if (element.width !== source.width || element.height !== source.height) {
    element.width = source.width;
    element.height = source.height;
  }
  const context = element.getContext("2d");
  if (!context) {
    return;
  }
  if (showOriginal.value) {
    context.putImageData(source, 0, 0);
    return;
  }

  const lightnessFactor = props.brightness / 100;
  const saturationFactor = props.saturation / 100;
  const modulate = lightnessFactor !== 1 || saturationFactor !== 1;

  // ImageMagick's brightness-contrast with brightness 0:
  // slope = tan(pi * (contrast / 100 + 1) / 4), around mid-grey.
  const slope = Math.max(0, Math.tan((Math.PI * (props.contrast / 100 + 1)) / 4));
  const intercept = 0.5 * (1 - slope);
  const curve = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    curve[i] = Math.round((slope * (i / 255) + intercept) * 255);
  }

  const input = source.data;
  const output = new ImageData(source.width, source.height);
  const data = output.data;

  for (let i = 0; i < input.length; i += 4) {
    let r = input[i] / 255;
    let g = input[i + 1] / 255;
    let b = input[i + 2] / 255;

    if (modulate) {
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      let lightness = (max + min) / 2;
      let saturation = 0;
      let hue = 0;
      const delta = max - min;
      if (delta !== 0) {
        saturation = lightness <= 0.5 ? delta / (max + min) : delta / (2 - max - min);
        if (max === r) hue = ((g - b) / delta) / 6;
        else if (max === g) hue = (2 + (b - r) / delta) / 6;
        else hue = (4 + (r - g) / delta) / 6;
        if (hue < 0) hue += 1;
      }
      lightness *= lightnessFactor;
      saturation *= saturationFactor;
      if (saturation === 0) {
        r = g = b = lightness;
      } else {
        const m2 = lightness <= 0.5 ? lightness * (1 + saturation) : lightness + saturation - lightness * saturation;
        const m1 = 2 * lightness - m2;
        r = hueToChannel(m1, m2, hue + 1 / 3);
        g = hueToChannel(m1, m2, hue);
        b = hueToChannel(m1, m2, hue - 1 / 3);
      }
    }

    data[i] = curve[Math.min(255, Math.max(0, Math.round(r * 255)))];
    data[i + 1] = curve[Math.min(255, Math.max(0, Math.round(g * 255)))];
    data[i + 2] = curve[Math.min(255, Math.max(0, Math.round(b * 255)))];
    data[i + 3] = input[i + 3];
  }

  context.putImageData(output, 0, 0);
}
</script>

<template>
  <div class="space-y-2">
    <div class="relative flex h-[40vh] items-center justify-center overflow-hidden rounded-lg border bg-muted">
      <canvas
        v-show="!loading"
        ref="canvas"
        class="max-h-full max-w-full object-contain"
        :aria-label="`Preview of ${asset.original_filename}`"
        role="img"
      />
      <p v-if="loadError" class="text-sm text-muted-foreground">Preview unavailable.</p>
      <p v-else-if="loading" class="text-sm text-muted-foreground">Loading preview…</p>
      <button
        v-if="!loading"
        type="button"
        class="absolute right-2 top-2 select-none rounded-md border bg-background/90 px-2 py-1 text-xs font-medium shadow-sm"
        @pointerdown="showOriginal = true"
        @pointerup="showOriginal = false"
        @pointerleave="showOriginal = false"
        @pointercancel="showOriginal = false"
        @keydown.space.prevent="showOriginal = true"
        @keyup.space.prevent="showOriginal = false"
      >
        {{ showOriginal ? "Original" : "Hold to compare" }}
      </button>
    </div>
  </div>
</template>
