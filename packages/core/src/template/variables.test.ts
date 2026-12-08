import { describe, expect, test } from "bun:test";
import { extractTemplateVariables, renderTemplate } from "./variables";

describe("template variables", () => {
  test("extracts unique variables in appearance order", () => {
    const prompt = "将以下 {{ 语言 }} 代码重构为 {{风格}}，保持 {{语言}} 语义不变。";
    expect(extractTemplateVariables(prompt)).toEqual(["语言", "风格"]);
  });

  test("returns empty array when no variables exist", () => {
    expect(extractTemplateVariables("普通纯文本提示词")).toEqual([]);
  });

  test("replaces provided variables and preserves unspecified placeholders", () => {
    const prompt = "请用 {{ language }} 总结 {{topic}}";
    expect(renderTemplate(prompt, { language: "中文" })).toBe(
      "请用 中文 总结 {{topic}}",
    );
  });
});
