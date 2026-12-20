import type {
  Binding,
  Expression,
  Fields,
  RelNode,
  Relation,
  Source,
} from "./ir.js";
import {
  fail,
  type BindingOrigin,
  type ParameterOrigin,
  type Cardinality,
  type Explanation,
  type Path,
} from "./planner-contracts.js";
import {
  checkKeys,
  declaredKeys,
  dropExistence,
  fieldAt,
  hasKey,
  limitedCardinality,
  storageExpression,
  groupedKeys,
  projectKeys,
  unionKeys,
  upperOne,
  type KeyEvidence,
} from "./planner-facts.js";
import { descriptorAccepts } from "./relational-fields.js";
import type { Steps } from "./planner-traversal.js";

export interface RelationFacts {
  readonly fields: Fields;
  readonly order: Explanation["ordering"];
  readonly keys: KeyEvidence;
  readonly cardinality: Cardinality;
}

interface ScopedBinding {
  readonly binding: Binding;
  readonly parent: ProviderScope;
  readonly localIds: ReadonlySet<symbol>;
}

type Provide = Extract<RelNode, { _tag: "Provide" }>;

export class ProviderScope {
  readonly children: Map<Provide, ProviderScope> = new Map();
  constructor(
    readonly bindings: ReadonlyMap<symbol, ScopedBinding> = new Map(),
  ) {}
}

interface ParameterUse extends ParameterOrigin {
  readonly id: symbol;
  readonly index: number;
}

type NodeOf<Tag extends RelNode["_tag"]> = Extract<RelNode, { _tag: Tag }>;
export type OtherRead = Exclude<
  RelNode,
  NodeOf<
    | "Table"
    | "Where"
    | "Select"
    | "Provide"
    | "From"
    | "Order"
    | "Take"
    | "Aggregate"
  >
>;

function aggregateFacts(
  input: RelationFacts,
  node: NodeOf<"Aggregate">,
): RelationFacts {
  return {
    fields: node.fields,
    order: "none",
    cardinality: Object.keys(node.group).length
      ? input.cardinality
      : "exactly-one",
    keys: projectKeys(
      groupedKeys(input.keys, node.binder, node.group),
      node.keyBinder,
      node.projection,
    ),
  };
}
function sortOrder(input: RelationFacts, node: NodeOf<"Order">) {
  const total = hasKey(
    input.keys,
    node.order.flatMap(({ expression }) => {
      const value = storageExpression(expression);
      return value._tag === "Column" ? [value.name] : [];
    }),
  );
  return total ? "total" : "partial";
}

export function outputOrder(relation: RelationFacts) {
  return relation.order === "partial" && upperOne(relation.cardinality)
    ? "total"
    : relation.order;
}

// The backend owns its representation P. Both compilers use the same
// lexical scopes, field/key checks, parameter identities and relational facts.
export abstract class ReadPlanner<P extends object> {
  protected readonly rootScope = new ProviderScope();
  protected readonly bindings: BindingOrigin[] = [];
  private readonly parameters = new Map<string, ParameterUse>();
  private readonly declarations = new Map<Relation["identity"], Relation>();
  private readonly activeBindings = new Set<ScopedBinding>();

  protected abstract plan(
    node: RelNode,
    providers: ProviderScope,
    origin: Path,
  ): Steps<RelationFacts & P>;
  protected abstract lowerOperation(
    node: OtherRead,
    providers: ProviderScope,
    path: Path,
  ): Steps<RelationFacts & P>;
  protected abstract table(source: Source, path: Path): P;
  protected abstract bind(
    input: RelationFacts & P,
    fields: Fields,
    origin: Path,
  ): P;
  protected abstract filter(
    input: RelationFacts & P,
    node: NodeOf<"Where">,
    path: Path,
  ): P;
  protected abstract select(
    input: RelationFacts & P,
    node: NodeOf<"Select">,
    path: Path,
  ): P;
  // Check target capabilities before descending. Shape checks need the planned input.
  protected require?(
    capability: "order" | "take" | "aggregate",
    path: Path,
  ): void;
  protected abstract order(
    input: RelationFacts & P,
    node: NodeOf<"Order">,
    path: Path,
  ): P;
  protected abstract take(
    input: RelationFacts & P,
    node: NodeOf<"Take">,
    path: Path,
  ): P;
  protected abstract aggregate(
    input: RelationFacts & P,
    node: NodeOf<"Aggregate">,
    path: Path,
  ): P;

  protected *lower(
    node: RelNode,
    providers: ProviderScope,
    path: Path,
  ): Steps<RelationFacts & P> {
    switch (node._tag) {
      case "Provide":
        return yield this.plan(
          node.input,
          this.providerScope(node, providers, path),
          path,
        );
      case "From":
        return yield* this.logical(node, providers, path);
      case "Table":
        checkKeys(node.source.keys, node.fields, path);
        return {
          ...this.table(node.source, path),
          fields: node.fields,
          keys: declaredKeys(node.source.keys),
          order: "none",
          cardinality: "unbounded",
        };
      case "Where": {
        const input = yield this.plan(node.input, providers, path);
        return {
          ...input,
          ...this.filter(input, node, path),
          cardinality: dropExistence(input.cardinality),
        };
      }
      case "Select": {
        const input = yield this.plan(node.input, providers, path);
        return {
          ...input,
          ...this.select(input, node, path),
          fields: node.fields,
          keys: projectKeys(input.keys, node.binder, node.projection),
        };
      }
      case "Order": {
        this.require?.("order", path);
        const input = yield this.plan(node.input, providers, path);
        if (!node.order.length) return input;
        return {
          ...input,
          ...this.order(input, node, path),
          order: sortOrder(input, node),
        };
      }
      case "Take": {
        this.require?.("take", path);
        const input = yield this.plan(node.input, providers, path);
        return {
          ...input,
          ...this.take(input, node, path),
          cardinality: limitedCardinality(input.cardinality, node.limit),
        };
      }
      case "Aggregate": {
        this.require?.("aggregate", path);
        const input = yield this.plan(node.input, providers, path);
        return {
          ...this.aggregate(input, node, path),
          ...aggregateFacts(input, node),
        };
      }
      default:
        return yield* this.lowerOperation(node, providers, path);
    }
  }

  protected parameterIndex(
    expression: Extract<Expression, { _tag: "Param" }>,
    path: Path,
    index: number,
  ) {
    const provided = this.parameters.get(expression.name);
    if (provided && provided.id !== expression.id) {
      fail(
        "ParameterConflict",
        path,
        `Parameter ${expression.name} is separately declared at ${provided.path.join(" / ")} and ${path.join(" / ")}`,
      );
    }
    if (provided) {
      index = provided.index;
    } else {
      this.parameters.set(expression.name, {
        id: expression.id,
        name: expression.name,
        sqlType: expression.column.sqlType,
        index,
        path,
      });
    }

    return index;
  }

  protected parameterOrigins(): ParameterOrigin[] {
    return Array.from(this.parameters.values(), ({ name, sqlType, path }) => ({
      name,
      sqlType,
      path,
    }));
  }

  private registerRelation(relation: Relation, path: Path): void {
    const previous = this.declarations.get(relation.identity);
    if (previous && previous !== relation) {
      fail(
        "AmbiguousRelation",
        path,
        `Relations ${previous.name} and ${relation.name} share an inference identity. Reuse one declaration or assign distinct unique-symbol identities.`,
      );
    }
    this.declarations.set(relation.identity, relation);
  }

  private providerScope(
    node: Provide,
    parent: ProviderScope,
    path: Path,
  ): ProviderScope {
    const existing = parent.children.get(node);
    if (existing) return existing;
    const bindings = new Map(parent.bindings);
    const localIds = new Set<symbol>();
    for (const binding of node.bindings) {
      const { id, name } = binding.relation;
      this.registerRelation(binding.relation, [...path, name]);
      if (localIds.has(id)) {
        fail(
          "DuplicateBinding",
          [...path, name],
          `Relation ${name} has multiple implementations in one provider`,
        );
      }
      localIds.add(id);
      bindings.set(id, { binding, parent, localIds });
    }
    const scope = new ProviderScope(bindings);
    parent.children.set(node, scope);
    return scope;
  }

  private *logical(
    node: Extract<RelNode, { _tag: "From" }>,
    providers: ProviderScope,
    path: Path,
  ): Steps<RelationFacts & P> {
    const { relation } = node;
    const origin = [...path, relation.name];
    this.registerRelation(relation, origin);
    checkKeys(relation.keys, relation.fields, origin);
    const scoped = providers.bindings.get(relation.id);
    if (!scoped) {
      const active = [...this.activeBindings];
      if (active.some(({ binding }) => binding.relation.id === relation.id)) {
        return fail(
          "CyclicBinding",
          origin,
          `Implementation of relation ${relation.name} depends on itself`,
        );
      }
      const owner = active.at(-1);
      if (owner?.localIds.has(relation.id)) {
        const name = owner.binding.relation.name;
        return fail(
          "UnresolvedRelation",
          origin,
          `${name} needs ${relation.name} from an enclosing provider. Both are bound in the same provider. Apply the binding for ${name} first, then supply ${relation.name} to the result with Q.provide.`,
        );
      }
      return fail(
        "UnresolvedRelation",
        origin,
        `No implementation for logical relation ${relation.name}`,
      );
    }
    if (this.activeBindings.has(scoped)) {
      return fail(
        "CyclicBinding",
        origin,
        `Cyclic implementation of relation ${relation.name}`,
      );
    }

    this.bindings.push({ relation: relation.name, path: origin });
    this.activeBindings.add(scoped);
    const input = yield this.plan(
      scoped.binding.implementation,
      scoped.parent,
      origin,
    );
    this.activeBindings.delete(scoped);

    for (const [name, required] of Object.entries(relation.fields)) {
      const actual = fieldAt(input.fields, name);
      if (!actual || !descriptorAccepts(required, actual)) {
        fail(
          "IncompatibleBinding",
          [...origin, name],
          `Implementation of ${relation.name} does not provide a compatible storage representation for ${name}`,
        );
      }
    }
    for (const key of relation.keys) {
      if (!hasKey(input.keys, key) && !upperOne(input.cardinality)) {
        fail(
          "MissingKeyEvidence",
          origin,
          `Implementation of ${relation.name} does not preserve key (${key.join(", ")})`,
        );
      }
    }

    const extra = declaredKeys(relation.keys);
    return {
      ...input,
      ...this.bind(input, node.fields, origin),
      fields: node.fields,
      keys:
        upperOne(input.cardinality) && relation.keys.length
          ? unionKeys(input.keys, extra)
          : input.keys,
      cardinality: input.cardinality,
    };
  }
}
