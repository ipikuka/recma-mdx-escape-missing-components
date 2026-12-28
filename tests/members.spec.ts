import { compile, evaluate } from "@mdx-js/mdx";

import recmaMdxEscapeMissingComponents, { type TestFunction } from "../src/index.js";

type Call = { type: unknown; props: Record<string, unknown> };

const jsx = (type: unknown, props: Record<string, unknown>): Call => ({ type, props });

/**
 * renders the elements into a text, like React does
 */
const toText = (node: unknown): string => {
  if (Array.isArray(node)) return (node as unknown[]).map(toText).join("");
  if (typeof node !== "object" || node === null) return String(node ?? "");

  const { type, props } = node as Call;

  return toText(typeof type === "function" ? type(props) : props.children);
};

const render = async (
  source: string,
  components: Record<string, unknown> = {},
  test?: TestFunction | string | string[],
) => {
  const { default: Content } = await evaluate(source, {
    Fragment: "fragment",
    jsx,
    jsxs: jsx,
    recmaPlugins: [[recmaMdxEscapeMissingComponents, test]],
  } as unknown as Parameters<typeof evaluate>[1]);

  return toText(Content({ components } as Parameters<typeof Content>[0])).trim();
};

const toSource = async (source: string) =>
  String(await compile(source, { recmaPlugins: [recmaMdxEscapeMissingComponents] }));

describe("the components with a dot", () => {
  // ******************************************
  it("sets a default value that has the members", async () => {
    expect(await toSource("<Tabs.Item />\n\ntext")).toContain(
      "{Tabs = Object.assign(() => null, {\n    Item: _EmptyComponent\n  })} = _components;",
    );

    expect(await toSource("<Tabs />\n\ntext")).toContain(
      "{Tabs = _EmptyComponent} = _components;",
    );
  });

  // ******************************************
  it.each([
    "<Tabs.Item />\n\ntext",
    "<Tabs />\n\n<Tabs.Item />\n\ntext",
    "<Tabs.Item />\n\n<Tabs.List />\n\ntext",
    "<Tabs.Item />\n\n<Tabs.Item.Icon />\n\n<Tabs.List.Item />\n\ntext",
    "<Tabs.my-item />\n\ntext",
    "<Tabs.Item>**not shown**</Tabs.Item>\n\ntext",
  ])("does not throw an error if the component is not provided: %j", async (source: string) => {
    expect(await render(source)).toBe("text");
  });

  // ******************************************
  it("does not throw an error if there is nothing but the component", async () => {
    expect(await render("<Tabs.Item />")).toBe("");
  });

  // ******************************************
  it("uses the component that is provided", async () => {
    const Tabs = { Item: () => "item" };

    expect(await render("<Tabs.Item />", { Tabs })).toBe("item");
  });

  // ******************************************
  it("throws an error if the component is provided without the member", async () => {
    const Tabs = { Itme: () => "item" };

    await expect(render("<Tabs.Item />\n\ntext", { Tabs })).rejects.toThrow(
      "Expected component `Tabs.Item` to be defined",
    );
  });

  // ******************************************
  it("throws an error if the component does not pass the test", async () => {
    expect(await render("<Tabs.Item />\n\ntext", {}, "Tabs")).toBe("text");

    await expect(render("<Tabs.Item />\n\ntext", {}, "Foo")).rejects.toThrow(
      "Expected object `Tabs` to be defined",
    );
  });
});
