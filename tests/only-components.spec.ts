import { compile, evaluate, type CompileOptions } from "@mdx-js/mdx";
import dedent from "dedent";

import recmaMdxEscapeMissingComponents, { type TestFunction } from "../src/index.js";

const toSource = async (
  source: string,
  options?: CompileOptions,
  test?: TestFunction | string | string[],
) =>
  String(
    await compile(source, {
      recmaPlugins: [[recmaMdxEscapeMissingComponents, test]],
      ...options,
    }),
  );

type Call = { type: unknown; props: Record<string, unknown> };

const runtime = {
  Fragment: "fragment",
  jsx: (type: unknown, props: Record<string, unknown>): Call => ({ type, props }),
  jsxs: (type: unknown, props: Record<string, unknown>): Call => ({ type, props }),
};

describe("a document that has nothing but components", () => {
  // ******************************************
  it("sets the default value", async () => {
    expect(await toSource("<Component1 />")).toContain(
      "const {Component1 = _EmptyComponent} = props.components || ({});",
    );

    expect(await toSource("<Component1 />\n\n<Component2>text</Component2>")).toContain(
      "const {Component1 = _EmptyComponent, Component2 = _EmptyComponent} = props.components || ({});",
    );
  });

  // ******************************************
  it("sets the default value, with a provider", async () => {
    const result = await toSource("<Component1 />", { providerImportSource: "#" });

    expect(result).toContain(dedent`
      const {Component1 = _EmptyComponent} = {
          ..._provideComponents(),
    `);
  });

  // ******************************************
  it("sets the default value for the components pass the test", async () => {
    expect(
      await toSource("<Component1 />\n\n<Component2 />", undefined, "Component1"),
    ).toContain("const {Component1 = _EmptyComponent, Component2} = props.components || ({});");
  });

  // ******************************************
  it("does not touch the layout", async () => {
    expect(await toSource("<Component1 />")).toContain(
      "const {wrapper: MDXLayout} = props.components || ({});",
    );
  });

  // ******************************************
  it("does not touch the functions of the user", async () => {
    const result = await toSource(dedent`
      export function Foo(props) {
        const { Bar } = props.components || {};
        return Bar ? "yes" : "no";
      }

      <Foo />

      {(() => {
        const { Baz } = props.components || {};
        return Baz ? "yes" : "no";
      })()}
    `);

    expect(result).toContain("const {Bar} = props.components || ({});");
    expect(result).toContain("const {Baz} = props.components || ({});");
  });

  // ******************************************
  it("does not throw an error, and a component that is provided is used", async () => {
    const { default: Content } = await evaluate("<Component1 />", {
      ...runtime,
      recmaPlugins: [recmaMdxEscapeMissingComponents],
    } as unknown as Parameters<typeof evaluate>[1]);

    const render = (props: Parameters<typeof Content>[0]) => {
      const { type, props: rest } = Content(props) as unknown as Call;
      return (type as (props: object) => unknown)(rest);
    };

    expect(render({})).toBeNull();
    expect(render({ components: { Component1: () => "text" } })).toBe("text");
  });
});
