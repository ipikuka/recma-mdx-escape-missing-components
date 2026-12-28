import type { Plugin } from "unified";
import type {
  Expression,
  Identifier,
  Literal,
  Node,
  Program,
  VariableDeclaration,
} from "estree";
import { CONTINUE, EXIT, SKIP, visit } from "estree-util-visit";

export type TestFunction = (componentName: string) => boolean | undefined | null;

function passTest(test: string | string[] | TestFunction | undefined, componentName: string) {
  const pass =
    typeof test === "undefined" ||
    (typeof test === "string" && test === componentName) ||
    (Array.isArray(test) && test.includes(componentName)) ||
    (typeof test === "function" && test(componentName));

  return pass;
}

/**
 *
 * "const _EmptyComponent = () => null;"
 *
 * @returns an estree node for the statement above
 *
 */

function statementOfEmptyComponent(): VariableDeclaration {
  return {
    type: "VariableDeclaration",
    declarations: [
      {
        type: "VariableDeclarator",
        id: {
          type: "Identifier",
          name: "_EmptyComponent",
        },
        init: {
          type: "ArrowFunctionExpression",
          expression: true,
          generator: false,
          async: false,
          params: [],
          body: {
            type: "Literal",
            value: null,
          },
        },
      },
    ],
    kind: "const",
  };
}

/**
 * the names after the dots, for example { Item: { Icon: {} } } for <Tabs.Item /> and <Tabs.Item.Icon />
 */
type Members = { [name: string]: Members };

/**
 * Finds the members of the components from the statements that MDX writes for them, for example
 *
 * if (!Tabs.Item) _missingMdxReference("Tabs.Item", true);
 *
 * @returns the members by the component name, for example { Tabs: { Item: {} } }
 */
function findMembers(tree: Node): Members {
  const members: Members = {};

  visit(tree, (node) => {
    if (node.type !== "CallExpression") return;
    if ((node.callee as Identifier).name !== "_missingMdxReference") return;

    const reference = (node.arguments[0] as Literal).value as string; // like "Tabs.Item"

    let current = members;

    for (const name of reference.split(".")) {
      current = current[name] ??= {};
    }
  });

  return members;
}

/**
 *
 * "_EmptyComponent", or if the component has members
 * "Object.assign(() => null, {Item: _EmptyComponent})"
 *
 * @returns an estree node for the expression above
 *
 */
function expressionOfEmptyComponent(members: Members): Expression {
  const names = Object.keys(members);

  if (!names.length) return { type: "Identifier", name: "_EmptyComponent" };

  return {
    type: "CallExpression",
    optional: false,
    callee: {
      type: "MemberExpression",
      object: { type: "Identifier", name: "Object" },
      property: { type: "Identifier", name: "assign" },
      computed: false,
      optional: false,
    },
    arguments: [
      {
        type: "ArrowFunctionExpression",
        expression: true,
        generator: false,
        async: false,
        params: [],
        body: { type: "Literal", value: null },
      },
      {
        type: "ObjectExpression",
        properties: names.map((name) => ({
          type: "Property",
          kind: "init",
          method: false,
          shorthand: false,
          computed: false,
          // a name may have a dash, like <Tabs.my-item />
          key: name.includes("-")
            ? { type: "Literal", value: name }
            : { type: "Identifier", name },
          value: expressionOfEmptyComponent(members[name]),
        })),
      },
    ],
  };
}

/**
 * Checks if the declarator is a statement of the function "_createMdxContent" itself, which MDX writes;
 * not in a function in it or in another function, which the user writes
 */
function isInCreateMdxContent(ancestors: Node[]): boolean {
  const [, fn] = ancestors;

  // Program > FunctionDeclaration > BlockStatement > VariableDeclaration
  return (
    ancestors.length === 4 &&
    fn.type === "FunctionDeclaration" &&
    fn.id.name === "_createMdxContent"
  );
}

/**
 * It is a recma plugin which transforms the esAST / esTree.
 *
 * This recma plugin sets the default value `() => null` for the Components in case them missing or not provided.
 * in order "eval of the MDX compiled source" NOT to throw an error.
 *
 * The "recma-mdx-escape-missing-components" basically:
 *
 * inserts the Empty Component definition into code
 *
 * const _EmptyComponent = () => null;
 *
 * looks for a declaration statement in an object pattern initiated by the `_components`
 *
 * const { Component1, Component2 } = _components;
 *
 * converts it as the destructed properties (Components) having a default value
 *
 * const { Component1 = _EmptyComponent, Component2 = _EmptyComponent } = _components;
 *
 * if there is nothing but components in the document, the initiator is not "_components" but,
 *
 * const { Component1 } = props.components || ({});
 * const { Component1 } = { ..._provideComponents(), ...props.components }; // with a provider
 *
 * if a component is used with a member like <Tabs.Item />, the default value has that member as well,
 *
 * const { Tabs = Object.assign(() => null, {Item: _EmptyComponent}) } = _components;
 *
 * [test]
 * if "undefined", all components pass the check
 * if "string", check if the component name matches with the string
 * if "string[]", check if the component name is included in the string array
 * if "TestFunction", check if the test function returns true.
 *
 * if check is true meaningly passed, set the default value `() => null` for that component
 *
 */
const plugin: Plugin<[TestFunction?], Program> = (test) => {
  return (tree: Node) => {
    // inserts the Empty Component definition statement above the first function
    visit(tree, (node, _, index, ancestors) => {
      if (index === undefined) return;

      /* istanbul ignore next */
      if (ancestors.length !== 1) return SKIP;

      if (node.type !== "FunctionDeclaration") return SKIP;

      // commented out because the first function is always "_createMdxContent"
      // if (node.id.name !== "_createMdxContent") return SKIP;

      /* istanbul ignore next */
      if (tree.type === "Program") {
        tree["body"].splice(index, 0, statementOfEmptyComponent());

        return EXIT;
      }

      /* istanbul ignore next */
      return CONTINUE;
    });

    const members = findMembers(tree);

    // adds default value for the components
    visit(tree, (node, _, __, ancestors) => {
      if (node.type !== "VariableDeclarator") return CONTINUE;

      // we are looking for the "_components" identifier as initiator, or any other one that MDX writes
      // if there is nothing but components in the document
      if (
        (node.init as Identifier)?.name !== "_components" &&
        !isInCreateMdxContent(ancestors as Node[])
      ) {
        return SKIP;
      }

      // we are looking for the "const {a, b} = _components" object pattern
      if (node.id.type !== "ObjectPattern") return CONTINUE;

      node.id.properties.forEach((property) => {
        /* istanbul ignore next */ // ignore because there is no "RestElement"; keep for type narrowing
        if (property.type === "RestElement") return CONTINUE;

        /**
         * Assignment in Object Pattern which is not any spread operator
         *
         * const { Component1, Component2 } = _components;
         *          Property    Property
         */

        /* istanbul ignore next */
        if (
          // ensures that there is no default value
          property.key.type === "Identifier" &&
          property.value.type === "Identifier" &&
          property.key.name === property.value.name
        ) {
          const componentName = property.key.name;

          if (passTest(test, componentName)) {
            property.value = {
              type: "AssignmentPattern",
              left: {
                type: "Identifier",
                name: componentName,
              },
              /* istanbul ignore next */ // MDX writes a statement for each component; keep for safety
              right: expressionOfEmptyComponent(members[componentName] ?? {}),
            };
          }
        }

        return CONTINUE;
      });

      return CONTINUE;
    });
  };
};

export default plugin;
