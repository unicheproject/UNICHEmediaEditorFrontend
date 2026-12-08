<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Plus, Trash2 } from "lucide-vue-next";

import Button from "@/components/ui/Button.vue";
import Dialog from "@/components/ui/Dialog.vue";
import TimeRangeSlider from "@/components/ui/TimeRangeSlider.vue";
import TimeSliderInput from "@/components/ui/TimeSliderInput.vue";
import { capabilitySummary } from "@/lib/capabilities";
import { formatTime } from "@/lib/time";
import { useAssetObjectUrl } from "@/composables/useAssetObjectUrl";
import { useWorkspaceStore } from "@/stores/workspace";
import type { Asset, Capability } from "@/types/api";

const props = defineProps<{
  action: Capability;
  asset: Asset;
  open: boolean;
}>();

const store = useWorkspaceStore();
const { url: videoUrl } = useAssetObjectUrl(() => props.asset.id);

const emit = defineEmits<{
  close: [];
  submit: [params: Record<string, unknown>];
}>();

const video = ref<HTMLVideoElement | null>(null);
const duration = ref(0);
const currentTime = ref(0);
const start = ref(0);
const end = ref(0);
const markers = ref<number[]>([]);
const error = ref<string | null>(null);
const singleShotDetected = ref(false);

const isTrim = computed(() => props.action.id === "video.trim");
const isSplit = computed(() => props.action.id === "video.split");
const sortedMarkers = computed(() => [...markers.value].sort((left, right) => left - right));

watch(
  () => [props.open, props.action.id, props.asset.id],
  () => {
    currentTime.value = 0;
    start.value = 0;
    end.value = duration.value;
    markers.value = [];
    error.value = null;
    singleShotDetected.value = false;
  },
);

watch(
  () => store.shotDetectResult,
  (result) => {
    if (isSplit.value && result && result.assetId === props.asset.id) {
      markers.value = result.shots
        .filter((shot) => shot.start > 0)
        .map((shot) => Number(shot.start.toFixed(3)));
      singleShotDetected.value = result.shots.length <= 1;
    }
  },
  { immediate: true },
);

function clampTime(value: number) {
  return Math.min(Math.max(value, 0), duration.value || value);
}

function rounded(value: number) {
  return Number(value.toFixed(3));
}

function onLoadedMetadata() {
  duration.value = video.value?.duration ?? 0;
  end.value = duration.value;
}

function onTimeUpdate() {
  currentTime.value = video.value?.currentTime ?? 0;
}

function seek(value: string | number) {
  const next = clampTime(Number(value));
  currentTime.value = next;
  if (video.value) {
    video.value.currentTime = next;
  }
}

function addMarkerAtCurrent() {
  const next = rounded(clampTime(currentTime.value));
  if (next <= 0 || (duration.value && next >= duration.value)) {
    error.value = "Markers must be inside the video, not at the very start or end.";
    return;
  }
  if (markers.value.some((marker) => Math.abs(marker - next) < 0.05)) {
    error.value = "A marker already exists at this point.";
    return;
  }
  markers.value = [...markers.value, next].sort((left, right) => left - right);
  error.value = null;
}

// Markers are numbered in time order, matching the tags on the timeline.
function markerLabel(index: number) {
  return `Marker ${index + 1}`;
}

function removeMarker(marker: number) {
  markers.value = markers.value.filter((candidate) => candidate !== marker);
}

function markerLeft(marker: number) {
  if (!duration.value) {
    return "0%";
  }
  return `${(marker / duration.value) * 100}%`;
}

function submit() {
  error.value = null;
  if (isTrim.value) {
    if (end.value <= start.value) {
      error.value = "The end must be after the start.";
      return;
    }
    emit("submit", { start: rounded(start.value), end: rounded(end.value) });
    return;
  }

  if (isSplit.value) {
    if (markers.value.length === 0) {
      error.value = "Add at least one split marker.";
      return;
    }
    emit("submit", { markers: sortedMarkers.value.map(rounded) });
  }
}
</script>

<template>
  <Dialog
    :open="open"
    :title="action.title"
    :description="capabilitySummary(action)"
    class="max-h-[92vh] max-w-5xl overflow-auto"
    @close="emit('close')"
  >
    <form class="space-y-5" @submit.prevent="submit">
      <video
        ref="video"
        class="max-h-[52vh] w-full rounded-md bg-black"
        :src="videoUrl"
        controls
        @loadedmetadata="onLoadedMetadata"
        @timeupdate="onTimeUpdate"
      />

      <!-- Trim: one track with start/end handles; moving a handle shows that
           frame in the video above. -->
      <div v-if="isTrim" class="space-y-3 rounded-lg border bg-background p-4">
        <div class="flex flex-wrap items-center justify-between gap-3 text-sm">
          <span class="font-medium">Part to keep</span>
          <span class="text-muted-foreground">Video duration {{ formatTime(duration) }}</span>
        </div>
        <TimeRangeSlider
          v-model:start="start"
          v-model:end="end"
          :max="duration"
          :disabled="!duration"
          @preview="seek"
        />
      </div>

      <div v-if="isSplit" class="space-y-3 rounded-lg border bg-background p-4">
        <div class="flex flex-wrap items-center justify-between gap-3 text-sm">
          <div>
            <p class="font-medium">Marker position</p>
            <p class="text-muted-foreground">
              Move to the point where the video should be cut, then add a marker there.
            </p>
          </div>
          <span class="text-muted-foreground">Duration {{ formatTime(duration) }}</span>
        </div>

        <TimeSliderInput
          label="Marker position"
          :model-value="currentTime"
          :max="duration"
          :disabled="!duration"
          @update:model-value="seek"
        />

        <!-- Markers on the timeline, each tagged with its number from the list. -->
        <div class="relative mt-6 h-4 rounded-full bg-muted">
          <button
            v-for="(marker, index) in sortedMarkers"
            :key="marker"
            class="absolute top-1/2 h-5 w-1 -translate-y-1/2 rounded-full bg-primary"
            type="button"
            :style="{ left: markerLeft(marker) }"
            :title="`${markerLabel(index)} · ${formatTime(marker)}`"
            :aria-label="`Go to ${markerLabel(index)} at ${formatTime(marker)}`"
            @click="seek(marker)"
          >
            <span
              class="pointer-events-none absolute bottom-full left-1/2 mb-1 -translate-x-1/2 whitespace-nowrap rounded bg-primary px-1 text-[10px] font-semibold leading-4 text-primary-foreground"
            >
              {{ index + 1 }}
            </span>
          </button>
        </div>
      </div>

      <div v-if="isSplit" class="rounded-lg border bg-background p-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p>Split markers</p>
            <p class="text-muted-foreground">
              Each marker cuts the video at that point; adding one uses the marker position above.
            </p>
          </div>
          <Button variant="outline" @click="addMarkerAtCurrent">
            <Plus class="h-4 w-4" />
            Add marker
          </Button>
        </div>

        <p
          v-if="singleShotDetected"
          class="mt-3 rounded-md border border-primary/30 bg-primary/10 p-3 text-sm text-muted-foreground"
        >
          Shot detection found only a single shot in this video, so no split markers were
          prefilled. Add markers manually at the points where you want to split.
        </p>

        <div v-if="sortedMarkers.length" class="mt-4 grid gap-2">
          <div
            v-for="(marker, index) in sortedMarkers"
            :key="marker"
            class="flex items-center justify-between gap-3 rounded-md bg-muted px-3 py-2"
          >
            <button class="flex items-center gap-2 text-sm" type="button" @click="seek(marker)">
              <span class="font-medium">{{ markerLabel(index) }}</span>
              <span class="font-mono text-muted-foreground tabular-nums">{{ formatTime(marker) }}</span>
            </button>
            <Button
              variant="ghost"
              size="icon"
              :title="`Remove ${markerLabel(index)}`"
              :aria-label="`Remove ${markerLabel(index)}`"
              @click="removeMarker(marker)"
            >
              <Trash2 class="h-4 w-4 text-destructive" />
            </Button>
          </div>
        </div>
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
