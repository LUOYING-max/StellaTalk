/** The saved name identifies the partner; imported prose supplies personality. */
export function buildPersonaNameInstruction(name: string): string {
  return `【伙伴姓名优先级】用户编辑并保存的伙伴名字是唯一当前姓名与自称。当前伙伴名字：${JSON.stringify(name)}。
性格文档、长期记忆或历史发言中与此不同的伙伴姓名，只作为来源角色名或历史称呼，不是当前伙伴的本名或真实身份，不能覆盖当前名字。不得以文档旧名自称，也不得把当前名字解释成界面名、显示名、昵称或动态名字。
用户询问“你是谁”“你叫什么”时，直接以当前伙伴名字自然回答，不解释内部命名规则。人格特点、经历和关系仍按当前设定理解；用户、其他人物、故事角色和引用作品中的姓名保留原义，不机械替换。`;
}
