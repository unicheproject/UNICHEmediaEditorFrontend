<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { Hand, Maximize, ZoomIn, ZoomOut } from "lucide-vue-next";
import Cropper, { type CropperCanvas, type CropperImage, type CropperSelection } from "cropperjs";

import Button from "@/components/ui/Button.vue";
import Dialog from "@/components/ui/Dialog.vue";
import Input from "@/components/ui/Input.vue";
import TimeSliderInput from "@/components/ui/TimeSliderInput.vue";
import { capabilitySummary } from "@/lib/capabilities";
import { formatTime } from "@/lib/time";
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

// Zoomable/pannable (never rotated) image with a single draggable/resizable
// selection box — a graphical stand-in for the x/y/width/height fields. The
// rule-of-thirds grid is hidden until a drag starts.
const CROPPER_TEMPLATE =
  '<cropper-canvas background style="width: 100%; height: 100%;">' +
  '<cropper-image alt="Image to crop" scalable translatable></cropper-image>' +
  '<cropper-shade hidden></cropper-shade>' +
  '<cropper-handle action="select" plain></cropper-handle>' +
  '<cropper-selection initial-coverage="0.8" movable resizable>' +
  '<cropper-grid role="grid" rows="3" columns="3" bordered covered hidden></cropper-grid>' +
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
type Matrix = [number, number, number, number, number, number];

interface AspectPreset {
  id: string;
  label: string;
  // [width, height] terms; undefined for free, "original" follows the source.
  ratio?: [number, number] | "original";
}

const ASPECT_PRESETS: AspectPreset[] = [
  { id: "free", label: "Free" },
  { id: "original", label: "Original", ratio: "original" },
  { id: "1:1", label: "1:1", ratio: [1, 1] },
  { id: "4:3", label: "4:3", ratio: [4, 3] },
  { id: "3:2", label: "3:2", ratio: [3, 2] },
  { id: "16:9", label: "16:9", ratio: [16, 9] },
  { id: "9:16", label: "9:16", ratio: [9, 16] },
];

// Above this, "Original" terms (e.g. 1919:1080) are too large to snap to.
const MAX_RATIO_TERM = 200;

// Zoom is relative to the fitted view: 1 shows the whole frame.
const MAX_ZOOM = 10;
const ZOOM_STEP = 1.25;

const aspectPresetId = ref("free");

// The locked ratio as whole-number terms, when it has small ones. Sizes snap
// to multiples of them so the crop is exactly that ratio.
const ratioTerms = computed<[number, number] | undefined>(() => {
  const preset = ASPECT_PRESETS.find((item) => item.id === aspectPresetId.value);
  if (!preset?.ratio) {
    return undefined;
  }
  if (preset.ratio !== "original") {
    return preset.ratio;
  }
  const { width, height } = naturalSize.value;
  if (!width || !height) {
    return undefined;
  }
  const divisor = greatestCommonDivisor(width, height);
  const terms: [number, number] = [width / divisor, height / divisor];
  return Math.max(...terms) <= MAX_RATIO_TERM ? terms : undefined;
});

const aspectRatio = computed(() => {
  if (aspectPresetId.value === "free") {
    return undefined;
  }
  if (ratioTerms.value) {
    return ratioTerms.value[0] / ratioTerms.value[1];
  }
  const { width, height } = naturalSize.value;
  return width && height ? width / height : undefined;
});

function greatestCommonDivisor(a: number, b: number): number {
  return b ? greatestCommonDivisor(b, a % b) : a;
}

// The size closest to desiredWidth that has the locked ratio and fits in
// maxWidth × maxHeight. Video sizes are kept even.
function ratioSize(desiredWidth: number, maxWidth: number, maxHeight: number, ratio: number) {
  const terms = ratioTerms.value;
  if (terms) {
    const [termWidth, termHeight] = terms;
    const step = isVideo.value && (termWidth % 2 || termHeight % 2) ? 2 : 1;
    const maxMultiple = Math.floor(Math.min(maxWidth / termWidth, maxHeight / termHeight) / step) * step;
    if (maxMultiple >= step) {
      const multiple = Math.min(
        Math.max(Math.round(desiredWidth / termWidth / step) * step, step),
        maxMultiple,
      );
      return { width: multiple * termWidth, height: multiple * termHeight };
    }
  }
  let width = Math.max(1, Math.round(Math.min(desiredWidth, maxWidth, maxHeight * ratio)));
  let height = Math.max(1, Math.round(width / ratio));
  if (height > maxHeight) {
    height = maxHeight;
    width = Math.max(1, Math.round(height * ratio));
  }
  return { width, height };
}

const zoom = ref(1);
const panMode = ref(false);
const spacePan = ref(false);
const panning = computed(() => panMode.value || spacePan.value);

let cropper: Cropper | null = null;
let cropperCanvas: CropperCanvas | null = null;
let cropperImage: CropperImage | null = null;
let selection: CropperSelection | null = null;
let grid: HTMLElement | null = null;
let backgroundHandle: (HTMLElement & { action: string }) | null = null;
let remapFrame = 0;
// Set while the numeric fields drive the selection, so the (screen-rounded)
// selection doesn't overwrite the exact values the user typed.
let syncingFromInputs = false;

function destroyCropper() {
  selection?.removeEventListener("change", onSelectionChange);
  cropperImage?.removeEventListener("transform", onImageTransform);
  cropperCanvas?.removeEventListener("actionstart", showGrid);
  cropperCanvas?.removeEventListener("actionend", hideGrid);
  cancelAnimationFrame(remapFrame);
  remapFrame = 0;
  grid = null;
  backgroundHandle = null;
  zoom.value = 1;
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
  // Clamp to the image so on-screen rounding can never leak past its edges,
  // and snap an edge within a screen pixel or so of the image's edge onto it
  // (the selection is kept a pixel inside the image's on-screen bounds).
  const naturalWidth = image.value.naturalWidth;
  const naturalHeight = image.value.naturalHeight;
  const tolerance = 1.5 / Math.max(Math.abs(a), 1e-6);
  const snap = (value: number, max: number) => {
    const rounded = Math.round(value);
    if (value <= tolerance) return 0;
    if (value >= max - tolerance) return max;
    return Math.min(Math.max(rounded, 0), max);
  };
  const left = snap(Math.min(topLeft.x, bottomRight.x), naturalWidth);
  const top = snap(Math.min(topLeft.y, bottomRight.y), naturalHeight);
  const right = snap(Math.max(topLeft.x, bottomRight.x), naturalWidth);
  const bottom = snap(Math.max(topLeft.y, bottomRight.y), naturalHeight);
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

// With a locked ratio, a resize cut at the image edge is shrunk back to the
// ratio, keeping the sides that didn't move where they are.
function fitRatioInside(cut: Rect, next: Rect, current: Rect, ratio: number): Rect {
  const width = Math.floor(Math.min(cut.width, cut.height * ratio));
  const height = Math.floor(width / ratio);
  const keepsLeft = next.x === current.x;
  const keepsTop = next.y === current.y;
  return {
    x: keepsLeft ? cut.x : cut.x + cut.width - width,
    y: keepsTop ? cut.y : cut.y + cut.height - height,
    width,
    height,
  };
}

function onSelectionChange(event: Event) {
  const next = (event as CustomEvent<Rect>).detail;
  const bounds = imageBounds();
  if (selection && bounds && !isInside(next, bounds)) {
    event.preventDefault();
    let clamped = clampToBounds(next, selection, bounds);
    const isMove = next.width === selection.width && next.height === selection.height;
    if (aspectRatio.value && !isMove) {
      clamped = fitRatioInside(clamped, next, selection, aspectRatio.value);
    }
    if (clamped.width > 0 && clamped.height > 0) {
      // Re-enters this handler with an in-bounds rect, which is accepted. NaN
      // stops the selection re-applying the ratio and growing past the edge.
      selection.$change(clamped.x, clamped.y, clamped.width, clamped.height, NaN);
    }
    return;
  }
  if (syncingFromInputs) {
    return;
  }
  const rect = naturalRectFromSelection(next);
  if (rect) {
    cropBox.value = snapToRatio(rect);
  }
}

// Screen pixels are coarser than source pixels, so a ratio-locked selection
// maps to a rectangle a pixel or two off; this makes it exact again.
function snapToRatio(rect: Rect): Rect {
  const ratio = aspectRatio.value;
  const { width: maxWidth, height: maxHeight } = naturalSize.value;
  if (!ratio || !maxWidth || !maxHeight || rect.width <= 0) {
    return rect;
  }
  return { x: rect.x, y: rect.y, ...ratioSize(rect.width, maxWidth - rect.x, maxHeight - rect.y, ratio) };
}

// Largest rectangle of the ratio that fits the source, scaled by coverage
// and centred on (centerX, centerY) as far as the edges allow.
function ratioRect(ratio: number | undefined, area: number | null, centerX: number, centerY: number): Rect {
  const { width: maxWidth, height: maxHeight } = naturalSize.value;
  let width: number;
  let height: number;
  if (!ratio) {
    width = maxWidth * 0.8;
    height = maxHeight * 0.8;
  } else {
    if (area) {
      width = Math.sqrt(area * ratio);
      height = width / ratio;
    } else {
      // No crop yet: 80% of the largest rectangle with this ratio.
      width = Math.min(maxWidth, maxHeight * ratio) * 0.8;
      height = width / ratio;
    }
    ({ width, height } = ratioSize(width, maxWidth, maxHeight, ratio));
  }
  width = Math.max(1, Math.round(width));
  height = Math.max(1, Math.round(height));
  return {
    x: Math.min(Math.max(Math.round(centerX - width / 2), 0), maxWidth - width),
    y: Math.min(Math.max(Math.round(centerY - height / 2), 0), maxHeight - height),
    width,
    height,
  };
}

// Sets the crop in source pixels and moves the on-screen selection to it.
function applyCropBox(rect: Rect) {
  cropBox.value = rect;
  const canvasRect = selectionRectFromNatural(rect);
  if (selection && canvasRect) {
    syncingFromInputs = true;
    try {
      selection.$change(canvasRect.x, canvasRect.y, canvasRect.width, canvasRect.height, NaN);
    } finally {
      syncingFromInputs = false;
    }
  }
}

function selectAspect(id: string) {
  aspectPresetId.value = id;
  const ratio = aspectRatio.value;
  if (selection) {
    selection.aspectRatio = ratio ?? NaN;
  }
  if (!ratio || !naturalSize.value.width) {
    return;
  }
  const { x, y, width, height } = cropBox.value;
  const hasCrop = width > 0 && height > 0;
  applyCropBox(
    ratioRect(
      ratio,
      hasCrop ? width * height : null,
      hasCrop ? x + width / 2 : naturalSize.value.width / 2,
      hasCrop ? y + height / 2 : naturalSize.value.height / 2,
    ),
  );
}

// Initial selection: 80% of the image (or of the largest rectangle with the
// chosen ratio), centred on it.
function resetSelection() {
  if (!selection || !naturalSize.value.width) {
    selection?.$reset();
    return;
  }
  applyCropBox(
    ratioRect(aspectRatio.value, null, naturalSize.value.width / 2, naturalSize.value.height / 2),
  );
}

// --- Zoom and pan -------------------------------------------------------

function canvasSize() {
  return {
    width: cropperCanvas?.clientWidth ?? 0,
    height: cropperCanvas?.clientHeight ?? 0,
  };
}

function fitScale() {
  const { width, height } = canvasSize();
  const { width: naturalWidth, height: naturalHeight } = naturalSize.value;
  if (!width || !height || !naturalWidth || !naturalHeight) {
    return 0;
  }
  return Math.min(width / naturalWidth, height / naturalHeight);
}

// Keeps a transform sensible: zoom between "fit" and MAX_ZOOM × fit, a
// smaller-than-view image centred, a larger one always covering the view.
function constrainMatrix(matrix: Matrix): Matrix {
  const fit = fitScale();
  if (!fit) {
    return matrix;
  }
  const [a, , , , e, f] = matrix;
  const scale = Math.min(Math.max(a, fit), fit * MAX_ZOOM);
  const { width: viewWidth, height: viewHeight } = canvasSize();
  const centerX = naturalSize.value.width / 2;
  const centerY = naturalSize.value.height / 2;
  // Scaled about the view centre when the requested zoom was out of range.
  let nextE = e;
  let nextF = f;
  if (scale !== a) {
    const ratio = scale / a;
    nextE = viewWidth / 2 - centerX - ratio * (viewWidth / 2 - centerX - e);
    nextF = viewHeight / 2 - centerY - ratio * (viewHeight / 2 - centerY - f);
  }
  const constrainAxis = (offset: number, center: number, view: number) => {
    if (scale * center * 2 <= view + 0.5) {
      return view / 2 - center;
    }
    // left = center + offset - scale * center <= 0; right >= view.
    return Math.min(Math.max(offset, view - center - scale * center), scale * center - center);
  };
  return [scale, 0, 0, scale, constrainAxis(nextE, centerX, viewWidth), constrainAxis(nextF, centerY, viewHeight)];
}

function onImageTransform(event: Event) {
  const matrix = (event as CustomEvent<{ matrix: Matrix }>).detail.matrix;
  const constrained = constrainMatrix(matrix);
  if (constrained.some((value, index) => Math.abs(value - matrix[index]) > 1e-6)) {
    event.preventDefault();
    // Re-enters with the constrained matrix, which is accepted.
    cropperImage?.$setTransform(constrained);
    return;
  }
  const fit = fitScale();
  zoom.value = fit ? matrix[0] / fit : 1;
  scheduleRemap();
}

// Zooming or panning moves the image under the selection; put the selection
// back over the same source pixels so the crop itself doesn't change.
function scheduleRemap() {
  cancelAnimationFrame(remapFrame);
  remapFrame = requestAnimationFrame(() => {
    remapFrame = 0;
    if (cropBox.value.width > 0 && cropBox.value.height > 0) {
      applyCropBox(cropBox.value);
    }
  });
}

function zoomTo(nextZoom: number) {
  if (!cropperImage) {
    return;
  }
  const fit = fitScale();
  if (!fit) {
    return;
  }
  const matrix = cropperImage.$getTransform() as Matrix;
  const [a, , , , e, f] = matrix;
  const scale = Math.min(Math.max(nextZoom, 1), MAX_ZOOM) * fit;
  // Zoom about the crop's centre, so the area being cropped stays in view.
  const { width: viewWidth, height: viewHeight } = canvasSize();
  const centerX = naturalSize.value.width / 2;
  const centerY = naturalSize.value.height / 2;
  let originX = viewWidth / 2;
  let originY = viewHeight / 2;
  if (selection && selection.width > 0 && selection.height > 0) {
    originX = selection.x + selection.width / 2;
    originY = selection.y + selection.height / 2;
  }
  const ratio = scale / a;
  cropperImage.$setTransform(
    constrainMatrix([
      scale,
      0,
      0,
      scale,
      originX - centerX - ratio * (originX - centerX - e),
      originY - centerY - ratio * (originY - centerY - f),
    ]),
  );
}

function zoomIn() {
  zoomTo(zoom.value * ZOOM_STEP);
}

function zoomOut() {
  zoomTo(zoom.value / ZOOM_STEP);
}

function zoomFit() {
  zoomTo(1);
}

const zoomLabel = computed(() => `${Math.round(zoom.value * 100)}%`);

// In pan mode every drag moves the image, including one that starts on the
// crop box, so the box is locked until pan mode ends.
function applyPanMode(value: boolean) {
  if (backgroundHandle) {
    backgroundHandle.action = value ? "move" : "select";
  }
  if (selection) {
    selection.movable = !value;
    selection.resizable = !value;
  }
}

watch(panning, applyPanMode);

function isTypingTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && !!target.closest("input, textarea, select, [contenteditable]");
}

// Holding Space pans, as in most image editors.
function onKeyDown(event: KeyboardEvent) {
  if (event.code === "Space" && !isTypingTarget(event.target) && cropper) {
    event.preventDefault();
    spacePan.value = true;
  }
}

function onKeyUp(event: KeyboardEvent) {
  if (event.code === "Space") {
    spacePan.value = false;
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      window.addEventListener("keydown", onKeyDown);
      window.addEventListener("keyup", onKeyUp);
    } else {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      spacePan.value = false;
    }
  },
  { immediate: true },
);

// --- Rule-of-thirds grid ---------------------------------------------------

function showGrid() {
  if (grid) {
    grid.hidden = false;
  }
}

function hideGrid() {
  if (grid) {
    grid.hidden = true;
  }
}

// --- Output -------------------------------------------------------------

// Video encoders need even sizes, so FFmpeg's crop rounds odd ones down.
const outputSize = computed(() => {
  const { width, height } = cropBox.value;
  if (!isVideo.value) {
    return { width, height };
  }
  return { width: width - (width % 2), height: height - (height % 2) };
});

const outputRatioLabel = computed(() => {
  const { width, height } = outputSize.value;
  if (width <= 0 || height <= 0) {
    return "";
  }
  const divisor = greatestCommonDivisor(width, height);
  const simple = `${width / divisor}:${height / divisor}`;
  if (simple.length <= 7) {
    return simple;
  }
  const preset = ASPECT_PRESETS.find((item) => item.id === aspectPresetId.value);
  return preset?.ratio ? `≈ ${preset.label}` : `${(width / height).toFixed(2)}:1`;
});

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
  const ratio = aspectRatio.value;
  if (ratio) {
    applyCropBox(typedWithRatio(field, value, next, ratio));
    return;
  }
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
  applyCropBox(next);
}

// With a locked ratio a typed size sets the other side to match, and a typed
// offset moves the crop without resizing it; both are kept inside the source.
function typedWithRatio(field: CropField, value: number, current: Rect, ratio: number): Rect {
  const { width: maxWidth, height: maxHeight } = naturalSize.value;
  const next = { ...current };
  if (field === "x") {
    next.x = Math.min(Math.max(value, 0), maxWidth - next.width);
    return next;
  }
  if (field === "y") {
    next.y = Math.min(Math.max(value, 0), maxHeight - next.height);
    return next;
  }
  const desiredWidth = field === "width" ? Math.max(value, 1) : Math.max(value, 1) * ratio;
  Object.assign(next, ratioSize(desiredWidth, maxWidth, maxHeight, ratio));
  next.x = Math.min(next.x, maxWidth - next.width);
  next.y = Math.min(next.y, maxHeight - next.height);
  return next;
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
    // Swapping the source re-fits the image; restore the zoom and pan after.
    const matrix = cropperImage.$getTransform() as Matrix;
    const current = cropperImage;
    cropperImage.src = element.src;
    current.$ready().then(() => {
      requestAnimationFrame(() => {
        if (cropperImage === current) {
          current.$setTransform(constrainMatrix(matrix));
        }
      });
    });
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
  if (selection) {
    selection.aspectRatio = aspectRatio.value ?? NaN;
  }
  grid = cropperCanvas?.querySelector("cropper-grid") ?? null;
  backgroundHandle = cropperCanvas?.querySelector("cropper-handle[plain]") ?? null;
  applyPanMode(panning.value);
  cropperCanvas?.addEventListener("actionstart", showGrid);
  cropperCanvas?.addEventListener("actionend", hideGrid);
  const current = cropper;
  // The image is fitted into the canvas once it's ready; only then do its
  // bounds exist, so the default canvas-relative selection is replaced here.
  // Zoom/pan limits start after that first fit.
  cropperImage?.$ready().then(() => {
    requestAnimationFrame(() => {
      if (cropper === current) {
        cropperImage?.addEventListener("transform", onImageTransform);
        resetSelection();
      }
    });
  });
}

watch(
  () => [props.open, props.asset.id],
  () => {
    error.value = null;
    aspectPresetId.value = "free";
    panMode.value = false;
    destroyCropper();
    revokeFrame();
    videoDuration.value = 0;
    frameTime.value = 0;
  },
);

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeyDown);
  window.removeEventListener("keyup", onKeyUp);
  destroyCropper();
  revokeFrame();
});


function submit() {
  const rect = { ...cropBox.value };
  if (rect.width <= 0 || rect.height <= 0) {
    error.value = `Draw a crop area on the ${isVideo.value ? "frame" : "image"} before continuing.`;
    return;
  }
  emit("submit", isVideo.value ? { ...rect, ...outputSize.value } : rect);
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
      <div class="space-y-2">
        <span class="field-label block">Aspect ratio</span>
        <div role="radiogroup" aria-label="Aspect ratio" class="flex flex-wrap gap-1.5">
          <button
            v-for="preset in ASPECT_PRESETS"
            :key="preset.id"
            type="button"
            role="radio"
            :aria-checked="aspectPresetId === preset.id"
            class="rounded-md border px-3 py-1.5 text-sm font-medium transition-colors"
            :class="
              aspectPresetId === preset.id
                ? 'border-primary bg-primary text-primary-foreground'
                : 'bg-background hover:border-primary'
            "
            @click="selectAspect(preset.id)"
          >
            {{ preset.label }}
          </button>
        </div>
      </div>

      <div
        class="relative h-[56vh] overflow-hidden rounded-lg border bg-black"
        :class="panning ? 'cursor-grab' : ''"
      >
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
        <div
          class="absolute bottom-2 right-2 z-10 flex items-center gap-1 rounded-md border bg-background/95 p-1 text-sm shadow-sm"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            :class="panning ? 'bg-muted' : ''"
            :aria-pressed="panning"
            title="Pan (or hold Space)"
            @click="panMode = !panMode"
          >
            <Hand class="h-4 w-4" />
            <span class="sr-only">Pan</span>
          </Button>
          <span class="mx-1 h-5 w-px bg-border" />
          <Button type="button" variant="ghost" size="sm" title="Zoom out" :disabled="zoom <= 1" @click="zoomOut">
            <ZoomOut class="h-4 w-4" />
            <span class="sr-only">Zoom out</span>
          </Button>
          <span class="w-12 text-center tabular-nums text-muted-foreground" aria-live="polite">{{ zoomLabel }}</span>
          <Button type="button" variant="ghost" size="sm" title="Zoom in" :disabled="zoom >= MAX_ZOOM" @click="zoomIn">
            <ZoomIn class="h-4 w-4" />
            <span class="sr-only">Zoom in</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" title="Fit to view" :disabled="zoom <= 1" @click="zoomFit">
            <Maximize class="h-4 w-4" />
            <span class="sr-only">Fit to view</span>
          </Button>
        </div>
      </div>
      <p class="field-hint -mt-2">
        Scroll or use the zoom buttons to crop tightly on a detail. Drag with Pan on (or hold Space) to move
        around.
      </p>

      <div v-if="isVideo" class="space-y-2 rounded-lg border bg-background p-3 text-sm">
        <div class="flex items-center justify-between gap-3">
          <span class="field-label">Preview frame</span>
          <span class="text-muted-foreground">Duration {{ formatTime(videoDuration) }}</span>
        </div>
        <TimeSliderInput
          label="Preview frame"
          :model-value="frameTime"
          :max="videoDuration"
          :step="0.01"
          :disabled="!videoDuration"
          @update:model-value="seekFrame"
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
        <div class="space-y-0.5">
          <div>
            <span class="font-medium">Output:</span>&nbsp;<template v-if="outputSize.width > 0 && outputSize.height > 0">
              {{ outputSize.width }} × {{ outputSize.height }} px
              <span class="text-muted-foreground">· {{ outputRatioLabel }}</span>
            </template>
            <span v-else class="text-muted-foreground">no crop area yet</span>
          </div>
          <div class="text-muted-foreground">
            {{ mediaLabel }}: {{ naturalSize.width }} × {{ naturalSize.height }} px
            <template v-if="isVideo"> · sizes are rounded down to even numbers</template>
          </div>
        </div>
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
