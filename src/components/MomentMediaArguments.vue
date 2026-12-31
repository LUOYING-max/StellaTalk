<script setup lang="ts">
import { computed } from "vue";
import AppSelect from "./AppSelect.vue";
const props = defineProps<{
  modelValue: string;
  schema: Record<string, unknown>;
  disabled?: boolean;
}>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();
const queryToken = "{{query}}";
interface Field {
  name: string;
  label: string;
  description: string;
  type: string;
  required: boolean;
  values: unknown[];
}
const argumentsObject = computed<Record<string, unknown>>(() => {
  try {
    const value: unknown = JSON.parse(props.modelValue || "{}");
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
});
const fields = computed<Field[]>(() => {
  const properties = props.schema.properties;
  if (
    !properties ||
    typeof properties !== "object" ||
    Array.isArray(properties)
  )
    return [];
  const required = Array.isArray(props.schema.required)
    ? props.schema.required
    : [];
  return Object.entries(properties).flatMap(([name, raw]) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    const value = raw as Record<string, unknown>;
    if (
      !["string", "number", "integer", "boolean"].includes(String(value.type))
    )
      return [];
    return [
      {
        name,
        label: typeof value.title === "string" ? value.title : name,
        description:
          typeof value.description === "string" ? value.description : "",
        type: String(value.type),
        required: required.includes(name),
        values: Array.isArray(value.enum) ? value.enum : [],
      },
    ];
  });
});
function set(name: string, value: unknown) {
  const args = { ...argumentsObject.value };
  if (value === undefined || value === "") delete args[name];
  else args[name] = value;
  emit(
    "update:modelValue",
    Object.keys(args).length ? JSON.stringify(args, null, 2) : "",
  );
}
function setInput(field: Field, event: Event) {
  const input = event.target as HTMLInputElement;
  set(
    field.name,
    field.type === "boolean"
      ? input.checked
      : field.type === "string"
        ? input.value
        : input.value === ""
          ? undefined
          : Number(input.value),
  );
}
function setEnum(field: Field, value: string) {
  set(
    field.name,
    field.values.find((item) => JSON.stringify(item) === value),
  );
}
</script>

<template>
  <div class="moment-tool-arguments">
    <div v-for="field in fields" :key="field.name" class="moment-tool-field">
      <label
        v-if="field.type === 'boolean' && !field.values.length"
        class="moment-tool-checkbox"
        ><input
          type="checkbox"
          :checked="argumentsObject[field.name] === true"
          :disabled="disabled"
          :aria-label="`配图参数${field.label}`"
          @change="setInput(field, $event)"
        /><span>{{ field.label }}{{ field.required ? " *" : "" }}</span></label
      >
      <label v-else
        ><span>{{ field.label }}{{ field.required ? " *" : "" }}</span
        ><AppSelect
          v-if="field.values.length"
          :model-value="JSON.stringify(argumentsObject[field.name]) || ''"
          :label="`配图参数${field.label}`"
          :options="[
            { value: '', label: '请选择' },
            ...field.values.map((value) => ({
              value: JSON.stringify(value),
              label: String(value),
            })),
          ]"
          :disabled="disabled"
          @update:model-value="setEnum(field, $event)" /><input
          v-else
          :value="argumentsObject[field.name] ?? ''"
          :type="field.type === 'string' ? 'text' : 'number'"
          :step="field.type === 'integer' ? '1' : 'any'"
          :disabled="disabled"
          :aria-label="`配图参数${field.label}`"
          :placeholder="
            field.type === 'string' ? '填写内容或使用动态关键词' : undefined
          "
          @input="setInput(field, $event)"
      /></label>
      <p v-if="field.description">{{ field.description }}</p>
      <button
        v-if="field.type === 'string' && !field.values.length"
        type="button"
        :disabled="disabled"
        @click="set(field.name, '{{query}}')"
      >
        使用本条动态关键词
      </button>
    </div>
    <p class="moment-tool-explanation">
      文字参数中的 <code>{{ queryToken }}</code> 会替换为当前动态的关键词。
    </p>
    <details>
      <summary>高级 JSON 参数</summary>
      <textarea
        :value="modelValue"
        :disabled="disabled"
        rows="4"
        spellcheck="false"
        aria-label="配图工具高级JSON参数"
        placeholder="{}"
        @input="
          emit(
            'update:modelValue',
            ($event.target as HTMLTextAreaElement).value,
          )
        "
      />
      <p>复杂参数可在这里补充；工具不支持的参数会使本次动态保留为纯文字。</p>
    </details>
  </div>
</template>

<style scoped>
.moment-tool-arguments {
  display: grid;
  gap: 12px;
  margin-top: 14px;
}
.moment-tool-field {
  min-width: 0;
}
.moment-tool-field > label {
  display: grid;
  gap: 5px;
  color: var(--muted);
  font-size: 11px;
}
.moment-tool-field input:not([type="checkbox"]),
textarea {
  width: 100%;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--panel);
  color: var(--ink);
}
.moment-tool-field > label.moment-tool-checkbox {
  display: flex;
  align-items: center;
  gap: 8px;
}
.moment-tool-checkbox input {
  accent-color: var(--accent);
}
.moment-tool-field > p,
details > p,
.moment-tool-explanation {
  font-size: 10px;
  line-height: 1.7;
  color: var(--muted);
  overflow-wrap: anywhere;
  margin-top: 4px;
}
.moment-tool-field > button {
  border: 0;
  padding: 4px 0 0;
  background: none;
  color: var(--accent);
  font-size: 10px;
}
summary {
  font-size: 11px;
  color: var(--muted);
  cursor: pointer;
}
textarea {
  margin-top: 7px;
  resize: vertical;
  font-family: monospace;
  font-size: 11px;
}
</style>
