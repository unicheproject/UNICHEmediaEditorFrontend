<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";

import Button from "@/components/ui/Button.vue";
import Dialog from "@/components/ui/Dialog.vue";
import Input from "@/components/ui/Input.vue";
import Select from "@/components/ui/Select.vue";
import SliderInput from "@/components/ui/SliderInput.vue";
import Textarea from "@/components/ui/Textarea.vue";
import AssetOrderAction from "@/components/AssetOrderAction.vue";
import AudioMixAction from "@/components/AudioMixAction.vue";
import ColourAdjustPreview from "@/components/ColourAdjustPreview.vue";
import CropAction from "@/components/CropAction.vue";
import ResizeAction from "@/components/ResizeAction.vue";
import VideoSubtitleEmbedAction from "@/components/VideoSubtitleEmbedAction.vue";
import VideoTimelineAction from "@/components/VideoTimelineAction.vue";
import type { MediaType } from "@/types/api";
import { cn } from "@/lib/utils";

// Capabilities that take an ordered asset_ids list, and how to present the
// reorderable item list for each.
const ASSET_ORDER_CAPABILITIES: Record<string, { mediaType: MediaType; itemsLabel: string; orderHint: string }> = {
  "video.concat": {
    mediaType: "video",
    itemsLabel: "videos",
    orderHint: "Drag to reorder, or use the arrows. Clips are joined in this order.",
  },
  "audio.concat": {
    mediaType: "audio",
    itemsLabel: "audio clips",
    orderHint: "Drag to reorder, or use the arrows. Clips are joined in this order.",
  },
  "image.slideshow": {
    mediaType: "image",
    itemsLabel: "images",
    orderHint: "Drag to reorder, or use the arrows. Images appear in this order.",
  },
};
import {
  assetFieldMediaType,
  capabilitySummary,
  enumOptionLabel,
  fieldHint,
  fieldInputType,
  fieldLabel,
  fieldMax,
  fieldMin,
  fieldPlaceholder,
  fieldStep,
  fieldUnit,
  isAssetReference,
  isSliderField,
  normalizeValue,
  requiredFields,
  sliderUnit,
  visibleInputProperties,
} from "@/lib/capabilities";
import { TRANSCRIPT_EXPORT_FORMATS, transcriptExportFile, type TranscriptExportFormat } from "@/lib/transcriptExport";
import { useWorkspaceStore, type TranscribeResult } from "@/stores/workspace";
import type { Asset, Capability, JsonSchemaProperty } from "@/types/api";

const props = defineProps<{
  action: Capability | null;
  open: boolean;
  transcribing?: boolean;
  transcriptResult?: TranscribeResult | null;
}>();

const emit = defineEmits<{
  close: [];
  submit: [params: Record<string, unknown>];
}>();

const store = useWorkspaceStore();
const values = reactive<Record<string, string>>({});
const transcriptDraft = ref("");
const transcriptFormat = ref<TranscriptExportFormat>("txt");
const savingTranscriptAsset = ref(false);

watch(
  () => props.transcriptResult,
  (result) => {
    transcriptDraft.value = result?.text ?? "";
  },
  { immediate: true },
);

const transcriptSourceAsset = computed(() => {
  const assetId = props.transcriptResult?.assetId;
  return assetId ? store.assets.find((asset) => asset.id === assetId) ?? null : null;
});

async function saveTranscriptAsset() {
  if (!props.transcriptResult) {
    return;
  }
  savingTranscriptAsset.value = true;
  try {
    const base = transcriptSourceAsset.value?.original_filename.replace(/\.[^./]+$/, "") ?? "transcript";
    const file = transcriptExportFile(
      `${base}.transcript`,
      transcriptFormat.value,
      transcriptDraft.value,
      props.transcriptResult.segments,
    );
    await store.uploadAsset(file);
  } catch (err) {
    store.setError(err instanceof Error ? err.message : "Unable to save transcript");
  } finally {
    savingTranscriptAsset.value = false;
  }
}

const fields = computed(() => (props.action ? visibleInputProperties(props.action) : []));
const required = computed(() => (props.action ? requiredFields(props.action) : new Set<string>()));
const assetOrderConfig = computed(() =>
  props.action ? ASSET_ORDER_CAPABILITIES[props.action.id] : undefined,
);
const timelineAsset = computed(() => {
  if (!props.action || !["video.trim", "video.split"].includes(props.action.id)) {
    return null;
  }
  const [asset] = store.selectedAssets;
  return asset?.media_type === "video" ? asset : null;
});
// image.crop and video.crop share the visual crop dialog; each needs a
// selected asset of its own media type.
const CROP_MEDIA_TYPES: Record<string, MediaType> = {
  "image.crop": "image",
  "video.crop": "video",
};
const cropAsset = computed(() => {
  const mediaType = props.action ? CROP_MEDIA_TYPES[props.action.id] : undefined;
  if (!mediaType) {
    return null;
  }
  const [asset] = store.selectedAssets;
  return asset?.media_type === mediaType ? asset : null;
});
// image.resize and video.resize share the visual resize dialog.
const RESIZE_MEDIA_TYPES: Record<string, MediaType> = {
  "image.resize": "image",
  "video.resize": "video",
};
const resizeAsset = computed(() => {
  const mediaType = props.action ? RESIZE_MEDIA_TYPES[props.action.id] : undefined;
  if (!mediaType) {
    return null;
  }
  const [asset] = store.selectedAssets;
  return asset?.media_type === mediaType ? asset : null;
});

// image.colour.adjust shows a live preview of the selected image above its sliders.
const colourAdjustAsset = computed(() => {
  if (props.action?.id !== "image.colour.adjust") {
    return null;
  }
  const [asset] = store.selectedAssets;
  return asset?.media_type === "image" ? asset : null;
});

// A slider value, or the field's default (the "unchanged" value) while unset.
function numericValue(name: string, fallback: number) {
  const raw = values[name]?.trim();
  if (raw) {
    const value = Number(raw);
    if (Number.isFinite(value)) {
      return value;
    }
  }
  const property = fields.value.find(([field]) => field === name)?.[1];
  return typeof property?.default === "number" ? property.default : fallback;
}

watch(
  () => props.action?.id,
  () => {
    Object.keys(values).forEach((key) => delete values[key]);
    fields.value.forEach(([name, property]) => {
      if (typeof property.default === "string" || typeof property.default === "number") {
        values[name] = String(property.default);
      } else if (property.enum?.length) {
        values[name] = property.enum[0];
      } else {
        values[name] = "";
      }
    });
  },
  { immediate: true },
);

function fieldHintText(name: string, property: JsonSchemaProperty) {
  const hint = props.action ? fieldHint(props.action.id, name, property) : undefined;
  if (property.type === "array") {
    return hint ? `${hint} Enter comma-separated values.` : "Enter comma-separated values.";
  }
  return hint;
}

function inputMin(name: string, property: JsonSchemaProperty) {
  return props.action ? fieldMin(props.action.id, name, property) : undefined;
}

function inputMax(name: string, property: JsonSchemaProperty) {
  return props.action ? fieldMax(props.action.id, name, property) : undefined;
}

function assetOptions(name: string): Asset[] {
  const mediaType = assetFieldMediaType(name);
  if (!mediaType) {
    return store.assets;
  }
  return store.assets.filter((asset) => asset.media_type === mediaType);
}

function submit() {
  const params: Record<string, unknown> = {};
  for (const [name, property] of fields.value) {
    const raw = values[name]?.trim() ?? "";
    if (!raw && !required.value.has(name)) {
      continue;
    }
    params[name] = normalizeValue(property, raw);
  }
  emit("submit", params);
}
</script>

<template>
  <VideoTimelineAction
    v-if="action && timelineAsset"
    :open="open"
    :action="action"
    :asset="timelineAsset"
    @close="emit('close')"
    @submit="emit('submit', $event)"
  />

  <CropAction
    v-else-if="action && cropAsset"
    :open="open"
    :action="action"
    :asset="cropAsset"
    @close="emit('close')"
    @submit="emit('submit', $event)"
  />

  <ResizeAction
    v-else-if="action && resizeAsset"
    :open="open"
    :action="action"
    :asset="resizeAsset"
    @close="emit('close')"
    @submit="emit('submit', $event)"
  />

  <VideoSubtitleEmbedAction
    v-else-if="action && action.id === 'video.subtitle.embed'"
    :open="open"
    :action="action"
    @close="emit('close')"
    @submit="emit('submit', $event)"
  />

  <AssetOrderAction
    v-else-if="action && assetOrderConfig"
    :open="open"
    :action="action"
    :media-type="assetOrderConfig.mediaType"
    :items-label="assetOrderConfig.itemsLabel"
    :order-hint="assetOrderConfig.orderHint"
    @close="emit('close')"
    @submit="emit('submit', $event)"
  />

  <AudioMixAction
    v-else-if="action && action.id === 'audio.mix'"
    :open="open"
    :action="action"
    @close="emit('close')"
    @submit="emit('submit', $event)"
  />

  <Dialog
    v-else
    :open="open && !!action"
    :title="action?.title ?? 'Action'"
    :description="action ? capabilitySummary(action) : undefined"
    :class="cn('max-h-[90vh] overflow-auto', colourAdjustAsset && 'max-w-3xl')"
    @close="emit('close')"
  >
    <div
      v-if="action?.id === 'audio.transcribe' && transcriptResult != null"
      class="space-y-4"
    >
      <Textarea v-model="transcriptDraft" :rows="12" class="min-h-[260px]" />
      <div class="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        <div class="flex items-center gap-2">
          <Select v-model="transcriptFormat" class="w-auto">
            <option v-for="option in TRANSCRIPT_EXPORT_FORMATS" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </Select>
          <Button
            variant="muted"
            :disabled="savingTranscriptAsset"
            @click="saveTranscriptAsset"
          >
            {{ savingTranscriptAsset ? "Saving…" : "Save as" }}
          </Button>
        </div>
        <Button @click="emit('close')">Close</Button>
      </div>
    </div>

    <div
      v-else-if="action?.id === 'audio.transcribe' && transcribing"
      class="space-y-4"
    >
      <p class="rounded-md bg-muted p-3 text-muted-foreground">Transcribing audio…</p>
      <div class="flex justify-end gap-2 border-t pt-4">
        <Button variant="muted" @click="emit('close')">Close</Button>
      </div>
    </div>

    <form v-else-if="action" class="space-y-4" @submit.prevent="submit">
      <ColourAdjustPreview
        v-if="colourAdjustAsset"
        :asset="colourAdjustAsset"
        :brightness="numericValue('brightness', 100)"
        :contrast="numericValue('contrast', 0)"
        :saturation="numericValue('saturation', 100)"
      />

      <div v-if="fields.length" class="space-y-4">
        <label v-for="[name, property] in fields" :key="name" class="block space-y-2">
          <span class="field-label">
            {{ fieldLabel(name, property) }}
            <span v-if="required.has(name)" class="text-destructive">*</span>
          </span>

          <Select
            v-if="isAssetReference(name, property)"
            v-model="values[name]"
            :required="required.has(name)"
          >
            <option value="">Select asset</option>
            <option v-for="asset in assetOptions(name)" :key="asset.id" :value="asset.id">
              {{ asset.original_filename }}
            </option>
          </Select>

          <Select v-else-if="property.enum?.length" v-model="values[name]" :suffix="fieldUnit(property)">
            <option v-for="option in property.enum" :key="option" :value="option">
              {{ enumOptionLabel(property, option) }}
            </option>
          </Select>

          <Textarea
            v-else-if="name.includes('text') || name.includes('prompt')"
            v-model="values[name]"
            :placeholder="fieldPlaceholder(property)"
          />

          <SliderInput
            v-else-if="action && isSliderField(action.id, name, property)"
            v-model="values[name]"
            :step="fieldStep(property)"
            :min="inputMin(name, property)"
            :max="inputMax(name, property)"
            :required="required.has(name)"
            :suffix="sliderUnit(property)"
          />

          <Input
            v-else
            v-model="values[name]"
            :type="fieldInputType(property)"
            :step="fieldStep(property)"
            :min="inputMin(name, property)"
            :max="inputMax(name, property)"
            :required="required.has(name)"

            :suffix="fieldUnit(property)"
            :placeholder="fieldPlaceholder(property) ?? (property.type === 'array' ? 'Comma-separated values' : undefined)"
          />

          <span v-if="fieldHintText(name, property)" class="field-hint">
            {{ fieldHintText(name, property) }}
          </span>
        </label>
      </div>

      <p v-else class="rounded-md bg-muted p-3 text-muted-foreground">
        This action does not require extra parameters.
      </p>

      <div class="flex justify-end gap-2 border-t pt-4">
        <Button variant="muted" @click="emit('close')">Cancel</Button>
        <Button type="submit">Create job</Button>
      </div>
    </form>
  </Dialog>
</template>
