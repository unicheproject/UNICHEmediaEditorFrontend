<script setup lang="ts">
import { ChevronDown, ChevronUp } from "lucide-vue-next";
import { computed, nextTick, onMounted, ref, watch } from "vue";

import { cn } from "@/lib/utils";

defineOptions({ inheritAttrs: false });

const props = defineProps<{
  modelValue?: string | number;
  type?: string;
  placeholder?: string;
  class?: string;
  required?: boolean;
  min?: string | number;
  max?: string | number;
  step?: string | number;
  // Unit shown inside the field, right-aligned (e.g. "px", "seconds", "%").
  suffix?: string;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: string | number];
}>();

const inputEl = ref<HTMLInputElement>();

// Native number spinners sit wherever the browser puts them and would
// overlap the unit, so number fields with a unit get our own stepper.
const showStepper = computed(() => Boolean(props.suffix) && props.type === "number");

// A native placeholder is stuck on one line at the field's font size, so long
// ones (e.g. a job field's description) get cut off. Instead the placeholder
// is drawn by an overlay in smaller text that wraps, and the field grows to
// fit it. The native one stays (transparent) so assistive tech still reads it.
const showPlaceholder = computed(
  () => Boolean(props.placeholder) && (props.modelValue === undefined || props.modelValue === null || props.modelValue === ""),
);

const inputClass = computed(() =>
  cn(
    "flex form-input file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50",
    showStepper.value &&
      "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
    props.placeholder && "[grid-area:1/1] self-stretch",
    showPlaceholder.value && "placeholder:text-transparent",
    props.class,
  ),
);

// The overlay lines up with the typed text, so it copies the field's
// horizontal padding and borders (callers may change the padding, e.g. to
// make room for an icon).
const overlayStyle = ref<Record<string, string>>({});

function measureOverlay() {
  const input = inputEl.value;
  if (!input || !props.placeholder) {
    return;
  }
  const style = getComputedStyle(input);
  overlayStyle.value = {
    paddingLeft: `calc(${style.paddingLeft} + ${style.borderLeftWidth})`,
    paddingRight: `calc(${style.paddingRight} + ${style.borderRightWidth})`,
  };
}

onMounted(measureOverlay);
watch(
  () => [props.class, props.suffix, props.placeholder],
  () => nextTick(measureOverlay),
);

// Reserve room on the right so typed values never run under the unit (and
// the stepper, when shown).
const inputStyle = computed(() =>
  props.suffix
    ? { paddingRight: `calc(${props.suffix.length}ch + ${showStepper.value ? 44 : 24}px)` }
    : undefined,
);

function onInput(event: Event) {
  emit("update:modelValue", (event.target as HTMLInputElement).value);
}

// stepUp/stepDown honour the input's min, max and step like the native arrows.
function stepBy(direction: 1 | -1) {
  const input = inputEl.value;
  if (!input || input.disabled) {
    return;
  }
  if (direction === 1) {
    input.stepUp();
  } else {
    input.stepDown();
  }
  emit("update:modelValue", input.value);
}
</script>

<template>
  <!-- Wrap only when a unit or placeholder is shown, so callers positioning
       siblings relative to the input (e.g. icons) are unaffected otherwise.
       The grid stacks the input and the placeholder overlay in one cell, so a
       wrapping placeholder makes the field taller. -->
  <div v-if="suffix || placeholder" class="relative grid">
    <input
      ref="inputEl"
      v-bind="$attrs"
      :value="modelValue"
      :type="type ?? 'text'"
      :placeholder="placeholder"
      :required="required"
      :min="min"
      :max="max"
      :step="step"
      :style="inputStyle"
      :class="inputClass"
      @input="onInput"
    />
    <span
      v-if="showPlaceholder"
      aria-hidden="true"
      class="pointer-events-none w-0 min-w-full self-center py-2 text-xs leading-snug text-muted-foreground [grid-area:1/1] [overflow-wrap:anywhere]"
      :style="overlayStyle"
    >
      {{ placeholder }}
    </span>
    <div
      v-if="suffix"
      :class="
        cn(
          'pointer-events-none absolute inset-y-0 flex items-center gap-1.5 text-sm text-muted-foreground',
          showStepper ? 'right-1.5' : 'right-3.5',
        )
      "
    >
      <span>{{ suffix }}</span>
      <div v-if="showStepper" class="pointer-events-auto flex flex-col">
        <button
          type="button"
          tabindex="-1"
          aria-label="Increase"
          class="flex h-4 w-5 items-center justify-center rounded-sm hover:bg-muted hover:text-foreground"
          @mousedown.prevent
          @click="stepBy(1)"
        >
          <ChevronUp class="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          tabindex="-1"
          aria-label="Decrease"
          class="flex h-4 w-5 items-center justify-center rounded-sm hover:bg-muted hover:text-foreground"
          @mousedown.prevent
          @click="stepBy(-1)"
        >
          <ChevronDown class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  </div>
  <input
    v-else
    ref="inputEl"
    v-bind="$attrs"
    :value="modelValue"
    :type="type ?? 'text'"
    :required="required"
    :min="min"
    :max="max"
    :step="step"
    :class="inputClass"
    @input="onInput"
  />
</template>
