import * as fs from 'node:fs';
import * as path from 'node:path';
import { Language, Parser, type Node } from 'web-tree-sitter';

// ---------------------------------------------------------------------------
// Tree-sitter bootstrap
// ---------------------------------------------------------------------------

let parserPromise: Promise<Parser> | undefined;

function locateWasm(file: string): string {
  let dir = __dirname;
  for (let i = 0; i < 10; i++) {
    const candidates = [
      path.join(dir, file),
      path.join(dir, 'node_modules', 'web-tree-sitter', file),
      path.join(dir, 'node_modules', 'tree-sitter-wasms', 'out', file),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.join(__dirname, file);
}

export async function getParser(): Promise<Parser> {
  parserPromise ??= (async () => {
    await Parser.init({ locateFile: (file: string) => locateWasm(file) });
    const language = await Language.load(locateWasm('tree-sitter-java.wasm'));
    const parser = new Parser();
    parser.setLanguage(language);
    return parser;
  })();
  return parserPromise;
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

export interface AnnotationInfo {
  name: string;
  /** attribute name -> values; positional value uses key "value" */
  values: Record<string, string[]>;
}

export interface JavaDoc {
  description: string;
  tags: Map<string, string[]>;
  params: Map<string, string>;
}

export interface FieldDef {
  name: string;
  typeText: string;
  initializer?: string;
  doc: JavaDoc;
  annotations: AnnotationInfo[];
  modifiers: string[];
}

export interface ParamDef {
  name: string;
  typeText: string;
  annotations: AnnotationInfo[];
}

export interface MethodDef {
  name: string;
  returnType: string;
  params: ParamDef[];
  doc: JavaDoc;
  annotations: AnnotationInfo[];
  modifiers: string[];
}

export interface ClassDef {
  kind: 'class' | 'interface' | 'enum' | 'record';
  name: string;
  qualifiedName: string;
  packageName: string;
  filePath: string;
  typeParams: string[];
  typeParamBounds: Map<string, string>;
  superType?: string;
  interfaces: string[];
  fields: FieldDef[];
  methods: MethodDef[];
  enumConstants: string[];
  nested: ClassDef[];
  doc: JavaDoc;
  annotations: AnnotationInfo[];
  imports: Map<string, string>;
  wildcardImports: string[];
}

export interface CompilationUnit {
  packageName: string;
  imports: Map<string, string>;
  wildcardImports: string[];
  classes: ClassDef[];
  filePath: string;
}

const EMPTY_DOC: JavaDoc = { description: '', tags: new Map(), params: new Map() };

// ---------------------------------------------------------------------------
// Public parsing entry
// ---------------------------------------------------------------------------

export async function parseJavaFile(source: string, filePath: string): Promise<CompilationUnit> {
  const parser = await getParser();
  const tree = parser.parse(source.replace(/^\uFEFF/, ''));
  if (!tree) throw new Error('tree-sitter failed to parse ' + filePath);
  return readCompilationUnit(tree.rootNode, filePath);
}

export function readCompilationUnit(root: Node, filePath: string): CompilationUnit {
  let packageName = '';
  const imports = new Map<string, string>();
  const wildcardImports: string[] = [];
  const classes: ClassDef[] = [];

  for (const child of children(root)) {
    if (child.type === 'package_declaration') {
      packageName = child.text.replace(/^package\s+/, '').replace(/;.*$/, '').trim();
    } else if (child.type === 'import_declaration') {
      const text = child.text.replace(/^import\s+/, '').replace(/;.*$/, '').trim();
      const isStatic = text.startsWith('static ');
      const fqn = (isStatic ? text.slice(7) : text).trim();
      if (fqn.endsWith('.*')) {
        wildcardImports.push(fqn.slice(0, -2));
      } else {
        const simple = fqn.split('.').pop()!;
        imports.set(simple, fqn);
      }
    } else if (isTypeDeclaration(child)) {
      classes.push(readTypeDeclaration(child, filePath, packageName, imports, wildcardImports, ''));
    }
  }

  return { packageName, imports, wildcardImports, classes, filePath };
}

// ---------------------------------------------------------------------------
// Type declarations
// ---------------------------------------------------------------------------

function isTypeDeclaration(node: Node): boolean {
  return (
    node.type === 'class_declaration' ||
    node.type === 'interface_declaration' ||
    node.type === 'enum_declaration' ||
    node.type === 'record_declaration'
  );
}

function readTypeDeclaration(
  node: Node,
  filePath: string,
  packageName: string,
  imports: Map<string, string>,
  wildcardImports: string[],
  prefix: string
): ClassDef {
  const name = node.childForFieldName('name')?.text ?? '';
  const qualifiedName = prefix ? `${prefix}.${name}` : name;
  const kind = node.type
    .replace('_declaration', '')
    .replace('interface', 'interface') as ClassDef['kind'];

  const typeParams: string[] = [];
  const typeParamBounds = new Map<string, string>();
  const typeParameters = node.childForFieldName('type_parameters');
  if (typeParameters) {
    for (const tp of children(typeParameters)) {
      if (tp.type !== 'type_parameter') continue;
      const id = tp.childForFieldName('identifier') ?? firstDescendantOfType(tp, 'type_identifier');
      const paramName = id?.text ?? '';
      if (!paramName) continue;
      typeParams.push(paramName);
      const bound = firstDescendantOfType(tp, 'type_bound');
      if (bound) typeParamBounds.set(paramName, bound.text.replace(/^extends\s+/, '').trim());
    }
  }

  const superType = typeOfSuperclass(node.childForFieldName('superclass'));
  const interfaces: string[] = [];
  const interfacesNode = node.childForFieldName('interfaces');
  if (interfacesNode) {
    for (const child of children(interfacesNode)) {
      if (child.type === 'type_list') {
        for (const typeNode of children(child)) {
          const text = typeTextOfChild(typeNode);
          if (text) interfaces.push(text);
        }
      }
    }
  }

  const fields: FieldDef[] = [];
  const methods: MethodDef[] = [];
  const enumConstants: string[] = [];
  const nested: ClassDef[] = [];

  const body = node.childForFieldName('body');
  if (body) {
    readBodyMembers(body, { fields, methods, enumConstants, nested, filePath, packageName, imports, wildcardImports, prefix: qualifiedName });
  }

  if (kind === 'record') {
    const parameters = node.childForFieldName('parameters');
    if (parameters) {
      for (const param of children(parameters)) {
        if (param.type !== 'formal_parameter') continue;
        const typeText = typeTextOfChild(param.childForFieldName('type'));
        const fieldName = param.childForFieldName('name')?.text ?? '';
        if (typeText && fieldName) {
          fields.push({
            name: fieldName,
            typeText,
            doc: EMPTY_DOC,
            annotations: annotationsOf(findModifiers(param)),
            modifiers: modifiersOf(findModifiers(param)),
          });
        }
      }
    }
  }

  return {
    kind,
    name,
    qualifiedName,
    packageName,
    filePath,
    typeParams,
    typeParamBounds,
    superType: superType || undefined,
    interfaces,
    fields,
    methods,
    enumConstants,
    nested,
    doc: javadocOf(node),
    annotations: annotationsOf(findModifiers(node)),
    imports,
    wildcardImports,
  };
}

interface BodyContext {
  fields: FieldDef[];
  methods: MethodDef[];
  enumConstants: string[];
  nested: ClassDef[];
  filePath: string;
  packageName: string;
  imports: Map<string, string>;
  wildcardImports: string[];
  prefix: string;
}

function readBodyMembers(body: Node, ctx: BodyContext): void {
  for (const child of children(body)) {
    switch (child.type) {
      case 'field_declaration':
        readField(child, ctx);
        break;
      case 'method_declaration':
        ctx.methods.push(readMethod(child));
        break;
      case 'class_declaration':
      case 'interface_declaration':
      case 'enum_declaration':
      case 'record_declaration':
        ctx.nested.push(readTypeDeclaration(child, ctx.filePath, ctx.packageName, ctx.imports, ctx.wildcardImports, ctx.prefix));
        break;
      case 'enum_constant':
        ctx.enumConstants.push(child.childForFieldName('name')?.text ?? '');
        break;
      case 'enum_body_declarations':
        readBodyMembers(child, ctx);
        break;
      default:
        break;
    }
  }
}

function readField(node: Node, ctx: BodyContext): void {
  const typeNode = node.childForFieldName('type');
  let typeText = typeTextOfChild(typeNode);
  const doc = javadocOf(node);
  const annotations = annotationsOf(findModifiers(node));
  const modifiers = modifiersOf(findModifiers(node));

  for (const declarator of children(node)) {
    if (declarator.type !== 'variable_declarator') continue;
    const name = declarator.childForFieldName('name')?.text ?? '';
    if (!name) continue;
    let dims = '';
    for (const d of children(declarator)) {
      if (d.type === 'dimensions') dims += '[]';
    }
    const initializer = declarator.childForFieldName('value')?.text;
    ctx.fields.push({ name, typeText: typeText + dims, initializer, doc, annotations, modifiers });
  }
}

function readMethod(node: Node): MethodDef {
  const returnType = typeTextOfChild(node.childForFieldName('type')) || 'void';
  const name = node.childForFieldName('name')?.text ?? '';
  const params: ParamDef[] = [];
  const parameters = node.childForFieldName('parameters');
  if (parameters) {
    for (const child of children(parameters)) {
      if (child.type === 'formal_parameter') {
        let typeText = typeTextOfChild(child.childForFieldName('type'));
        for (const d of children(child)) {
          if (d.type === 'dimensions') typeText += '[]';
        }
        params.push({
          name: child.childForFieldName('name')?.text ?? '',
          typeText,
          annotations: annotationsOf(findModifiers(child)),
        });
      } else if (child.type === 'spread_parameter') {
        const declarator = child.childForFieldName('variable_declarator');
        params.push({
          name: declarator?.childForFieldName('name')?.text ?? '',
          typeText: typeTextOfChild(child.childForFieldName('type')) + '[]',
          annotations: annotationsOf(findModifiers(child)),
        });
      }
    }
  }
  return {
    name,
    returnType,
    params,
    doc: javadocOf(node),
    annotations: annotationsOf(findModifiers(node)),
    modifiers: modifiersOf(findModifiers(node)),
  };
}

// ---------------------------------------------------------------------------
// Javadoc
// ---------------------------------------------------------------------------

export function javadocOf(node: Node): JavaDoc {
  let sibling = node.previousSibling;
  while (sibling && sibling.type === 'line_comment') sibling = sibling.previousSibling;
  if (sibling && sibling.type === 'block_comment' && sibling.text.startsWith('/**')) {
    return parseJavadoc(sibling.text);
  }
  return { description: '', tags: new Map(), params: new Map() };
}

export function parseJavadoc(text: string): JavaDoc {
  const body = text
    .replace(/^\/\*\*/, '')
    .replace(/\*\/\s*$/, '')
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.replace(/^\s*/, '');
      return trimmed.startsWith('*') ? trimmed.slice(1).replace(/^\s?/, '') : trimmed;
    });
  while (body.length && !body[0].trim()) body.shift();
  while (body.length && !body[body.length - 1].trim()) body.pop();

  const description: string[] = [];
  const tags = new Map<string, string[]>();
  let currentTag: string | undefined;

  for (const line of body) {
    const tagMatch = line.match(/^@([\w.-]+)\s*(.*)$/);
    if (tagMatch) {
      currentTag = tagMatch[1];
      const arr = tags.get(currentTag) ?? [];
      arr.push(tagMatch[2]);
      tags.set(currentTag, arr);
      continue;
    }
    const value = line.trim();
    if (!value) {
      if (currentTag) {
        const arr = tags.get(currentTag)!;
        arr[arr.length - 1] += '\n';
      } else if (description.length) {
        description.push('');
      }
      continue;
    }
    if (currentTag) {
      const arr = tags.get(currentTag)!;
      arr[arr.length - 1] = `${arr[arr.length - 1]}${arr[arr.length - 1].endsWith('\n') ? '' : ' '}${value}`;
    } else {
      description.push(value);
    }
  }

  const params = new Map<string, string>();
  for (const raw of tags.get('param') ?? []) {
    const match = raw.trim().match(/^(\S+)\s*(.*)$/s);
    if (match) params.set(match[1], normalizeSpace(cleanInlineTags(match[2])));
  }

  const cleaned = new Map<string, string[]>();
  for (const [key, values] of tags) {
    cleaned.set(
      key,
      values.map((v) => normalizeSpace(cleanInlineTags(v))).filter((v) => v.length > 0)
    );
  }

  return {
    description: normalizeMultiline(description.join('\n')),
    tags: cleaned,
    params,
  };
}

function cleanInlineTags(value: string): string {
  return value
    .replace(/\{@link\s+([^}]+)\}/g, (_, target: string) => target.trim())
    .replace(/\{@code\s+([^}]+)\}/g, '$1')
    .replace(/\{@literal\s+([^}]+)\}/g, '$1');
}

function normalizeSpace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeMultiline(value: string): string {
  return value
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

// ---------------------------------------------------------------------------
// Annotations
// ---------------------------------------------------------------------------

export function annotationsOf(modifiers: Node | null | undefined): AnnotationInfo[] {
  if (!modifiers) return [];
  const result: AnnotationInfo[] = [];
  for (const child of children(modifiers)) {
    if (child.type !== 'annotation' && child.type !== 'marker_annotation') continue;
    const nameNode = child.childForFieldName('name');
    const fullName = nameNode?.text ?? '';
    const name = fullName.split('.').pop() ?? fullName;
    const argsNode = child.childForFieldName('arguments');
    result.push({ name, values: parseAnnotationArgs(argsNode?.text) });
  }
  return result;
}

function parseAnnotationArgs(text: string | undefined): Record<string, string[]> {
  if (!text) return {};
  const inner = text.trim().replace(/^\(/, '').replace(/\)$/, '').trim();
  if (!inner) return {};
  const result: Record<string, string[]> = {};
  for (const part of splitTopLevel(inner, ',')) {
    const piece = part.trim();
    if (!piece) continue;
    const pair = piece.match(/^([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+)$/);
    if (pair) {
      result[pair[1]] = parseAnnotationValue(pair[2]);
    } else {
      const values = parseAnnotationValue(piece);
      result.value = [...(result.value ?? []), ...values];
    }
  }
  return result;
}

function parseAnnotationValue(text: string): string[] {
  const value = text.trim();
  if (value.startsWith('{') && value.endsWith('}')) {
    return splitTopLevel(value.slice(1, -1), ',')
      .map((item) => parseAnnotationValue(item))
      .flat();
  }
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    return [unescapeJavaString(value.slice(1, -1))];
  }
  if (value.endsWith('.class')) return [value.slice(0, -6).split('.').pop()!];
  return [value];
}

function unescapeJavaString(value: string): string {
  return value.replace(/\\(u[0-9a-fA-F]{4}|.|$)/g, (_, escaped: string) => {
    if (escaped.startsWith('u')) {
      return String.fromCharCode(parseInt(escaped.slice(1), 16));
    }
    switch (escaped) {
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case 'b':
        return '\b';
      case 'f':
        return '\f';
      default:
        return escaped;
    }
  });
}

function splitTopLevel(text: string, separator: string): string[] {
  const result: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === '\\') {
        i++;
      } else if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '(' || char === '{' || char === '<' || char === '[') {
      depth++;
    } else if (char === ')' || char === '}' || char === '>' || char === ']') {
      depth = Math.max(0, depth - 1);
    } else if (char === separator && depth === 0) {
      result.push(text.slice(start, i));
      start = i + 1;
    }
  }
  result.push(text.slice(start));
  return result;
}

// ---------------------------------------------------------------------------
// Modifiers / misc helpers
// ---------------------------------------------------------------------------

function findModifiers(node: Node | null | undefined): Node | undefined {
  if (!node) return undefined;
  return children(node).find((child) => child.type === 'modifiers');
}

function modifiersOf(modifiers: Node | null | undefined): string[] {
  if (!modifiers) return [];
  const keywords = new Set(['public', 'private', 'protected', 'static', 'final', 'transient', 'volatile', 'abstract', 'synchronized', 'native', 'strictfp', 'default']);
  return modifiers.text
    .split(/\s+/)
    .map((part) => part.trim())
    .filter((part) => keywords.has(part));
}

function typeOfSuperclass(node: Node | null | undefined): string {
  if (!node) return '';
  for (const child of children(node)) {
    if (/type$|_type$/.test(child.type) || child.type === 'type_identifier' || child.type === 'scoped_type_identifier' || child.type === 'generic_type' || child.type === 'array_type') {
      return typeTextOfChild(child);
    }
  }
  return typeTextOfChild(node).replace(/^extends\s+/, '');
}

function typeTextOfChild(node: Node | null | undefined): string {
  if (!node) return '';
  if (node.type === 'type_list') {
    return children(node)
      .map((child) => typeTextOfChild(child))
      .filter(Boolean)
      .join(', ');
  }
  return node.text.replace(/\s+/g, ' ').trim();
}

export function children(node: Node): Node[] {
  const result: Node[] = [];
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    if (child) result.push(child);
  }
  return result;
}

function firstDescendantOfType(node: Node, type: string): Node | undefined {
  for (const child of children(node)) {
    if (child.type === type) return child;
    const nestedMatch = firstDescendantOfType(child, type);
    if (nestedMatch) return nestedMatch;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Java type reference parser
// ---------------------------------------------------------------------------

export interface TypeRef {
  raw: string;
  name: string;
  args: TypeRef[];
  dims: number;
  wildcard?: '?' | 'extends' | 'super';
  bound?: TypeRef;
}

export function parseTypeRef(text: string): TypeRef {
  const source = (text ?? '').replace(/\s+/g, ' ').trim();
  const parsed = parseTypeAt(source, 0);
  return parsed.ref;
}

function parseTypeAt(source: string, start: number): { ref: TypeRef; end: number } {
  let i = start;
  const rawStart = i;

  const skipWs = () => {
    while (i < source.length && source[i] === ' ') i++;
  };

  const skipAnnotations = () => {
    for (;;) {
      skipWs();
      if (source[i] !== '@') return;
      i++;
      while (i < source.length && /[\w.$]/.test(source[i])) i++;
      while (i < source.length && source[i] === ' ') i++;
      if (source[i] === '(') {
        let depth = 0;
        for (; i < source.length; i++) {
          if (source[i] === '(') depth++;
          else if (source[i] === ')' && --depth === 0) {
            i++;
            break;
          }
        }
      }
    }
  };

  skipAnnotations();
  if (source[i] === '?') {
    i++;
    const ref: TypeRef = { raw: source.slice(rawStart, i), name: '?', args: [], dims: 0, wildcard: '?' };
    skipAnnotations();
    const rest = source.slice(i);
    const extendsMatch = rest.match(/^extends\s+/);
    const superMatch = rest.match(/^super\s+/);
    if (extendsMatch) {
      i += extendsMatch[0].length;
      const bound = parseTypeAt(source, i);
      ref.wildcard = 'extends';
      ref.bound = bound.ref;
      ref.raw = source.slice(rawStart, bound.end);
      i = bound.end;
    } else if (superMatch) {
      i += superMatch[0].length;
      const bound = parseTypeAt(source, i);
      ref.wildcard = 'super';
      ref.bound = bound.ref;
      ref.raw = source.slice(rawStart, bound.end);
      i = bound.end;
    }
    while (source.slice(i, i + 2) === '[]') {
      ref.dims++;
      i += 2;
    }
    return { ref, end: i };
  }

  let name = '';
  while (i < source.length && /[\w.$]/.test(source[i])) name += source[i++];
  skipWs();
  const args: TypeRef[] = [];
  if (source[i] === '<') {
    let depth = 0;
    const argsStart = i + 1;
    for (; i < source.length; i++) {
      if (source[i] === '<') depth++;
      else if (source[i] === '>') {
        depth--;
        if (depth === 0) break;
      }
    }
    const argsText = source.slice(argsStart, i);
    i++;
    for (const arg of splitTopLevel(argsText, ',')) {
      if (arg.trim()) args.push(parseTypeAt(arg.trim(), 0).ref);
    }
  }

  skipWs();
  let dims = 0;
  while (source.slice(i, i + 2) === '[]') {
    dims++;
    i += 2;
  }
  skipAnnotations();

  return {
    ref: { raw: source.slice(rawStart, i), name, args, dims },
    end: i,
  };

}

export function annotationValue(annotation: AnnotationInfo, key: string): string | undefined {
  return annotation.values[key]?.[0];
}

export function hasAnnotation(annotations: AnnotationInfo[], name: string): boolean {
  return annotations.some((annotation) => annotation.name === name);
}

export function findAnnotation(annotations: AnnotationInfo[], name: string): AnnotationInfo | undefined {
  return annotations.find((annotation) => annotation.name === name);
}
