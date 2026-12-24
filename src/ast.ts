export interface SourceSpan {
  file: string;
  line: number;
  col: number;
  endLine: number;
  endCol: number;
}

export interface Diagnostic {
  severity: "error" | "warning";
  code: string;
  message: string;
  file: string;
  line: number;
  col: number;
}

export interface Program {
  file: string;
  imports: ImportDecl[];
  types: TypeAliasDecl[];
  stores: StoreDecl[];
  components: ComponentDecl[];
}

export interface TypeField {
  name: string;
  typeName: string;
}

export interface TypeAliasDecl {
  name: string;
  fields: TypeField[];
  rawType: string;
  span: SourceSpan;
}

export interface StoreDecl {
  name: string;
  states: StateDecl[];
  deriveds: DerivedDecl[];
  resources: ResourceDecl[];
  functions: FnDecl[];
  span: SourceSpan;
}

export interface ImportSpecifier {
  imported: string;
  local: string;
}

export interface ImportDecl {
  kind: "hp" | "js";
  defaultName: string | null;
  namespaceName: string | null;
  named: ImportSpecifier[];
  name: string;
  source: string;
  span: SourceSpan;
}

export interface PropParam {
  name: string;
  typeAnnotation: string | null;
  defaultExpr: string | null;
  span: SourceSpan;
}

export interface StateDecl {
  name: string;
  typeAnnotation: string | null;
  initExpr: string;
  span: SourceSpan;
}

export interface DerivedDecl {
  name: string;
  typeAnnotation: string | null;
  expr: string;
  span: SourceSpan;
}

export interface ResourceDecl {
  name: string;
  fetcherExpr: string;
  span: SourceSpan;
}

export interface EffectDecl {
  bodyCode: string;
  span: SourceSpan;
}

export interface LifecycleDecl {
  kind: "mount" | "destroy";
  bodyCode: string;
  span: SourceSpan;
}

export interface FnDecl {
  name: string;
  params: string[];
  paramTypes: (string | null)[];
  returnType: string | null;
  bodyCode: string;
  span: SourceSpan;
}

export interface StyleBlock {
  rawCss: string;
  span: SourceSpan;
}

export interface ComponentDecl {
  name: string;
  isIsland: boolean;
  props: PropParam[];
  states: StateDecl[];
  deriveds: DerivedDecl[];
  resources: ResourceDecl[];
  effects: EffectDecl[];
  lifecycles: LifecycleDecl[];
  functions: FnDecl[];
  styles: StyleBlock[];
  view: ViewNode[] | null;
  span: SourceSpan;
}

export type TextPart =
  | { kind: "literal"; value: string }
  | { kind: "expr"; expr: string };

export interface AttrNode {
  kind: "attr" | "event" | "bind" | "transition" | "class" | "style";
  name: string;
  valueExpr: string | null;
  span: SourceSpan;
}

export interface ElementNode {
  kind: "element";
  tag: string;
  classes: string[];
  id: string | null;
  attrs: AttrNode[];
  children: ViewNode[];
  isComponent: boolean;
  span: SourceSpan;
}

export interface TextNode {
  kind: "text";
  parts: TextPart[];
  span: SourceSpan;
}

export interface IfBranch {
  condition: string | null;
  children: ViewNode[];
  span: SourceSpan;
}

export interface IfNode {
  kind: "if";
  branches: IfBranch[];
  span: SourceSpan;
}

export interface ForNode {
  kind: "for";
  itemVar: string;
  indexVar: string | null;
  iterableExpr: string;
  keyExpr: string | null;
  children: ViewNode[];
  span: SourceSpan;
}

export interface SlotNode {
  kind: "slot";
  span: SourceSpan;
}

export interface RouteBranch {
  path: string | null; // null = fallback
  paramsVar: string | null;
  children: ViewNode[];
  span: SourceSpan;
}

export interface RouterNode {
  kind: "router";
  routes: RouteBranch[];
  span: SourceSpan;
}

export interface AwaitNode {
  kind: "await";
  expr: string;
  pending: ViewNode[] | null;
  thenVar: string | null;
  thenBody: ViewNode[] | null;
  errorVar: string | null;
  errorBody: ViewNode[] | null;
  span: SourceSpan;
}

export type ViewNode =
  | ElementNode
  | TextNode
  | IfNode
  | ForNode
  | SlotNode
  | RouterNode
  | AwaitNode;
