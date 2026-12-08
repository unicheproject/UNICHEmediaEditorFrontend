<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import Cropper, { type CropperCanvas, type CropperImage, type CropperSelection } from "cropperjs";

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

const { url: assetUrl } = useAssetObjectUrl(() => props.asset.id);

const isVideo = computed(() => props.asset.media_type === "video");
const mediaLabel = computed(() => (isVideo.value ? "Video" : "Image"));

// Cropper.js only works on images, so for a video a single frame is captured
// into an image and cropped instead; the slider picks which frame is shown.
const video = ref<HTMLVideoElement | null>(null);
const frameUrl = ref<string | undefined>(undefined);
const videoDuration = ref(0);
const frameTime = ref(0);
const sourceUrl = computed(() => (isVideo.value ? frameUrl.value : assetUrl.value));

const image = ref<HTMLImageElement | null>(null);
// The crop rectangle in original-image pixels. Source of truth for submit:
// the visual selection writes it, and so do the numeric fields.
const cropBox = ref({ x: 0, y: 0, width: 0, height: 0 });
const naturalSize = ref({ width: 0, height: 0 });
const error = ref<string | null>(null);

// Static (non-zoomable, non-rotatable) image with a single draggable/resizable
// selection box — a graphical stand-in for the x/y/width/height fields.
const CROPPER_TEMPLATE =
  '<cropper-canvas background style="width: 100%; height: 100%;">' +
  '<cropper-image alt="Image to crop"></cropper-image>' +
  '<cropper-shade hidden></cropper-shade>' +
  '<cropper-handle action="select" plain></cropper-handle>' +
  '<cropper-selection initial-coverage="0.8" movable resizable>' +
  '<cropper-grid role="grid" bordered covered></cropper-grid>' +
  '<cropper-crosshair centered></cropper-crosshair>' +
  '<cropper-handle action="move" theme-color="rgba(255, 255, 255, 0.35)"></cropper-handle>' +
  '<cropper-handle action="n-resize"></cropper-handle>' +
  '<cropper-handle action="e-resize"></cropper-handle>' +
  '<cropper-handle action="s-resize"></cropper-handle>' +
  '<cropper-handle action="w-resize"></cropper-handle>' +
  '<cropper-handle action="ne-resize"></cropper-handle>' +
  '<cropper-handle action="nw-resize"></cropper-handle>' +
  '<cropper-handle action="se-resize"></cropper-handle>' +
  '<cropper-handle action="sw-resize"></cropper-handle>' +
  "</cropper-selection>" +
  "</cropper-canvas>";

type Rect = { x: number; y: number; width: number; height: number };

let cropper: Cropper | null = null;
let cropperCanvas: CropperCanvas | null = null;
let cropperImage: CropperImage | null = null;
let selection: CropperSelection | null = null;
// Set while the numeric fields drive the selection, so the (screen-rounded)
// selection doesn't overwrite the exact values the user typed.
let syncingFromInputs = false;

function destroyCropper() {
  selection?.removeEventListener("change", onSelectionChange);
  cropper?.destroy();
  cropper = null;
  cropperCanvas = null;
  cropperImage = null;
  selection = null;
  cropBox.value = { x: 0, y: 0, width: 0, height: 0 };
  naturalSize.value = { width: 0, height: 0 };
}

// Maps the selection's on-screen rectangle back to pixel coordinates in the
// original image, using the image's affine transform (works regardless of
// how the image was scaled/centered to fit the canvas).
function naturalRectFromSelection(rect: Rect | null = selection) {
  if (!rect || !cropperImage || !image.value) {
    return null;
  }
  const [a, b, c, d, e, f] = cropperImage.$getTransform();
  const determinant = a * d - b * c;
  if (!determinant) {
    return null;
  }
  const centerX = image.value.naturalWidth / 2;
  const centerY = image.value.naturalHeight / 2;
  const toNatural = (x: number, y: number) => {
    const u = x - centerX - e;
    const v = y - centerY - f;
    return {
      x: centerX + (d * u - c * v) / determinant,
      y: centerY + (-b * u + a * v) / determinant,
    };
  };
  const topLeft = toNatural(rect.x, rect.y);
  const bottomRight = toNatural(rect.x + rect.width, rect.y + rect.height);
  // Clamp to the image so on-screen rounding can never leak past its edges.
  const naturalWidth = image.value.naturalWidth;
  const naturalHeight = image.value.naturalHeight;
  const left = Math.min(Math.max(Math.round(Math.min(topLeft.x, bottomRight.x)), 0), naturalWidth);
  const top = Math.min(Math.max(Math.round(Math.min(topLeft.y, bottomRight.y)), 0), naturalHeight);
  const right = Math.min(Math.max(Math.round(Math.max(topLeft.x, bottomRight.x)), 0), naturalWidth);
  const bottom = Math.min(Math.max(Math.round(Math.max(topLeft.y, bottomRight.y)), 0), naturalHeight);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// Inverse of naturalRectFromSelection: maps an original-image rectangle to
// the selection's canvas coordinates.
function selectionRectFromNatural(rect: Rect): Rect | null {
  if (!cropperImage || !image.value) {
    return null;
  }
  const [a, b, c, d, e, f] = cropperImage.$getTransform();
  const centerX = image.value.naturalWidth / 2;
  const centerY = image.value.naturalHeight / 2;
  const toCanvas = (x: number, y: number) => {
    const u = x - centerX;
    const v = y - centerY;
    return { x: centerX + e + a * u + c * v, y: centerY + f + b * u + d * v };
  };
  const p1 = toCanvas(rect.x, rect.y);
  const p2 = toCanvas(rect.x + rect.width, rect.y + rect.height);
  const left = Math.min(p1.x, p2.x);
  const top = Math.min(p1.y, p2.y);
  return { x: left, y: top, width: Math.abs(p2.x - p1.x), height: Math.abs(p2.y - p1.y) };
}

// The image's on-screen rectangle in canvas coordinates (the space the
// selection lives in), shrunk to whole pixels since the selection is rounded.
function imageBounds(): Rect | null {
  if (!cropperCanvas || !cropperImage) {
    return null;
  }
  const canvasRect = cropperCanvas.getBoundingClientRect();
  const imageRect = cropperImage.getBoundingClientRect();
  const left = Math.ceil(imageRect.left - canvasRect.left);
  const top = Math.ceil(imageRect.top - canvasRect.top);
  const right = Math.floor(imageRect.right - canvasRect.left);
  const bottom = Math.floor(imageRect.bottom - canvasRect.top);
  if (right <= left || bottom <= top) {
    return null;
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function isInside(rect: Rect, bounds: Rect) {
  return (
    rect.x >= bounds.x &&
    rect.y >= bounds.y &&
    rect.x + rect.width <= bounds.x + bounds.width &&
    rect.y + rect.height <= bounds.y + bounds.height
  );
}

// Keeps the selection inside the image: moves are pushed back to the edge
// (keeping their size), resizes and new selections are cut at the edge.
function clampToBounds(next: Rect, current: Rect, bounds: Rect): Rect {
  const isMove = next.width === current.width && next.height === current.height;
  if (isMove) {
    const width = Math.min(next.width, bounds.width);
    const height = Math.min(next.height, bounds.height);
    return {
      x: Math.min(Math.max(next.x, bounds.x), bounds.x + bounds.width - width),
      y: Math.min(Math.max(next.y, bounds.y), bounds.y + bounds.height - height),
      width,
      height,
    };
  }
  const left = Math.max(next.x, bounds.x);
  const top = Math.max(next.y, bounds.y);
  const right = Math.min(next.x + next.width, bounds.x + bounds.width);
  const bottom = Math.min(next.y + next.height, bounds.y + bounds.height);
  return { x: left, y: top, width: Math.max(right - left, 0), height: Math.max(bottom - top, 0) };
}

function onSelectionChange(event: Event) {
  const next = (event as CustomEvent<Rect>).detail;
  const bounds = imageBounds();
  if (selection && bounds && !isInside(next, bounds)) {
    event.preventDefault();
    const clamped = clampToBounds(next, selection, bounds);
    if (clamped.width > 0 && clamped.height > 0) {
      // Re-enters this handler with an in-bounds rect, which is accepted.
      selection.$change(clamped.x, clamped.y, clamped.width, clamped.height);
    }
    return;
  }
  if (syncingFromInputs) {
    return;
  }
  const rect = naturalRectFromSelection(next);
  if (rect) {
    cropBox.value = rect;
  }
}

// Initial selection: 80% of the image, centred on it.
function resetSelection() {
  const bounds = imageBounds();
  if (!selection || !bounds) {
    selection?.$reset();
    return;
  }
  const width = Math.round(bounds.width * 0.8);
  const height = Math.round(bounds.height * 0.8);
  selection.$change(
    bounds.x + Math.round((bounds.width - width) / 2),
    bounds.y + Math.round((bounds.height - height) / 2),
    width,
    height,
  );
}

type CropField = keyof Rect;

// Applies a typed value, keeping the rectangle inside the image: the typed
// field wins and the paired size/offset is reduced to fit.
function setCropField(field: CropField, raw: string | number) {
  const value = Math.round(Number(raw));
  const { width: maxWidth, height: maxHeight } = naturalSize.value;
  if (raw === "" || !Number.isFinite(value) || !maxWidth || !maxHeight) {
    return;
  }
  const next = { ...cropBox.value };
  if (field === "x") {
    next.x = Math.min(Math.max(value, 0), maxWidth - 1);
    next.width = Math.min(next.width, maxWidth - next.x);
  } else if (field === "y") {
    next.y = Math.min(Math.max(value, 0), maxHeight - 1);
    next.height = Math.min(next.height, maxHeight - next.y);
  } else if (field === "width") {
    next.width = Math.min(Math.max(value, 1), maxWidth);
    next.x = Math.min(next.x, maxWidth - next.width);
  } else {
    next.height = Math.min(Math.max(value, 1), maxHeight);
    next.y = Math.min(next.y, maxHeight - next.height);
  }
  cropBox.value = next;
  const canvasRect = selectionRectFromNatural(next);
  if (selection && canvasRect) {
    syncingFromInputs = true;
    try {
      selection.$change(canvasRect.x, canvasRect.y, canvasRect.width, canvasRect.height);
    } finally {
      syncingFromInputs = false;
    }
  }
}

function cropField(field: CropField) {
  return computed({
    get: () => (naturalSize.value.width ? String(cropBox.value[field]) : ""),
    set: (raw: string | number) => setCropField(field, raw),
  });
}

const xInput = cropField("x");
const yInput = cropField("y");
const widthInput = cropField("width");
const heightInput = cropField("height");

function revokeFrame() {
  if (frameUrl.value) {
    URL.revokeObjectURL(frameUrl.value);
    frameUrl.value = undefined;
  }
}

function onVideoMetadata() {
  if (!video.value) {
    return;
  }
  videoDuration.value = Number.isFinite(video.value.duration) ? video.value.duration : 0;
  // Skip the very start, which is often a black or fade-in frame.
  seekFrame(Math.min(1, videoDuration.value / 2));
}

function seekFrame(raw: string | number) {
  const time = Math.min(Math.max(Number(raw) || 0, 0), videoDuration.value);
  frameTime.value = time;
  if (video.value) {
    video.value.currentTime = time;
  }
}

// Draws the frame the video is showing into an image, which becomes the
// cropper's source. Same-origin blob URL, so the canvas is never tainted.
function captureFrame() {
  const element = video.value;
  if (!element || !element.videoWidth || !element.videoHeight) {
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = element.videoWidth;
  canvas.height = element.videoHeight;
  canvas.getContext("2d")?.drawImage(element, 0, 0, canvas.width, canvas.height);
  const assetId = props.asset.id;
  canvas.toBlob(
    (blob) => {
      // Drop frames that arrive after the dialog moved on to another asset.
      if (!blob || props.asset.id !== assetId) {
        return;
      }
      revokeFrame();
      frameUrl.value = URL.createObjectURL(blob);
    },
    "image/jpeg",
    0.92,
  );
}

// Called whenever the source image loads. A new video frame of the same size
// is swapped into the existing cropper so the selection stays where it is;
// anything else (first load, another asset) sets the cropper up afresh.
function onSourceLoad() {
  const element = image.value;
  if (
    element &&
    cropper &&
    cropperImage &&
    naturalSize.value.width === element.naturalWidth &&
    naturalSize.value.height === element.naturalHeight
  ) {
    cropperImage.src = element.src;
    return;
  }
  initCropper();
}

function initCropper() {
  destroyCropper();
  if (!image.value) {
    return;
  }
  naturalSize.value = { width: image.value.naturalWidth, height: image.value.naturalHeight };
  cropper = new Cropper(image.value, { template: CROPPER_TEMPLATE });
  cropperCanvas = cropper.getCropperCanvas();
  cropperImage = cropper.getCropperImage();
  selection = cropper.getCropperSelection();
  selection?.addEventListener("change", onSelectionChange);
  const current = cropper;
  // The image is fitted into the canvas once it's ready; only then do its
  // bounds exist, so the default canvas-relative selection is replaced here.
  cropperImage?.$ready().then(() => {
    requestAnimationFrame(() => {
      if (cropper === current) {
        resetSelection();
      }
    });
  });
}

watch(
  () => [props.open, props.asset.id],
  () => {
    error.value = null;
    destroyCropper();
    revokeFrame();
    videoDuration.value = 0;
    frameTime.value = 0;
  },
);

onBeforeUnmount(() => {
  destroyCropper();
  revokeFrame();
});

function formatTime(value: number) {
  const minutes = Math.floor(value / 60);
  const seconds = (value % 60).toFixed(2).padStart(5, "0");
  return `${String(minutes).padStart(2, "0")}:${seconds}`;
}

function submit() {
  const rect = { ...cropBox.value };
  if (rect.width <= 0 || rect.height <= 0) {
    error.value = `Draw a crop area on the ${isVideo.value ? "frame" : "image"} before continuing.`;
    return;
  }
  emit("submit", rect);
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
      <div class="relative h-[60vh] overflow-hidden rounded-lg border bg-black">
        <img ref="image" :src="sourceUrl" alt="" class="hidden" @load="onSourceLoad" />
        <video
          v-if="isVideo"
          ref="video"
          :src="assetUrl"
          class="hidden"
          muted
          playsinline
          preload="auto"
          @loadedmetadata="onVideoMetadata"
          @seeked="captureFrame"
        />
      </div>

      <div v-if="isVideo" class="space-y-2 rounded-lg border bg-background p-3 text-sm">
        <div class="flex items-center justify-between gap-3">
          <span class="field-label">Preview frame</span>
          <span class="text-muted-foreground">
            {{ formatTime(frameTime) }} / {{ formatTime(videoDuration) }}
          </span>
        </div>
        <input
          class="w-full accent-primary"
          type="range"
          min="0"
          :max="videoDuration || 0"
          step="0.01"
          :value="frameTime"
          :disabled="!videoDuration"
          @input="seekFrame(($event.target as HTMLInputElement).value)"
        />
        <span class="field-hint">Only changes the preview; the crop applies to the whole video.</span>
      </div>

      <div class="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <label class="block space-y-2">
          <span class="field-label">X</span>
          <Input v-model="xInput" type="number" step="1" min="0" :max="Math.max(naturalSize.width - 1, 0)" suffix="px" />
        </label>
        <label class="block space-y-2">
          <span class="field-label">Y</span>
          <Input v-model="yInput" type="number" step="1" min="0" :max="Math.max(naturalSize.height - 1, 0)" suffix="px" />
        </label>
        <label class="block space-y-2">
          <span class="field-label">Width</span>
          <Input v-model="widthInput" type="number" step="1" min="1" :max="naturalSize.width" suffix="px" />
        </label>
        <label class="block space-y-2">
          <span class="field-label">Height</span>
          <Input v-model="heightInput" type="number" step="1" min="1" :max="naturalSize.height" suffix="px" />
        </label>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background p-3 text-sm">
        <span class="text-muted-foreground">
          {{ mediaLabel }}: {{ naturalSize.width }} × {{ naturalSize.height }} px
        </span>
        <Button type="button" variant="outline" size="sm" @click="resetSelection">
          Reset selection
        </Button>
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
