import { flushPromises, type VueWrapper } from "@vue/test-utils";
import PersonalityPresetPicker from "../../src/components/PersonalityPresetPicker.vue";

export async function openPersonalityPicker(view: VueWrapper) {
  await view.get('[aria-label="选择基础性格"]').trigger("click");
  return view.getComponent(PersonalityPresetPicker);
}

export async function choosePersonality(
  view: VueWrapper,
  name: string,
  audience: "男频" | "女频" = "男频",
) {
  const picker = await openPersonalityPicker(view);
  await picker
    .findAll(".personality-audiences button")
    .find((button) => button.text().startsWith(audience))!
    .trigger("click");
  await picker.get(`input[aria-label="${name}"]`).setValue();
  await picker.get(".btn.primary").trigger("click");
  await flushPromises();
}
