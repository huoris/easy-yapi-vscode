import {
  annotationValue,
  findAnnotation,
  hasAnnotation,
  parseTypeRef,
  type AnnotationInfo,
  type ClassDef,
  type CompilationUnit,
  type FieldDef,
  type MethodDef,
  type ParamDef,
} from './ast';
import {
  fieldDescriptionFor,
  fieldNameFor,
  fieldRequiredFor,
  ignoredPropertiesOf,
  isIgnoredField,
  newSchemaContext,
  rootSchema,
  schemaForType,
  type SchemaContext,
  type SchemaOptions,
} from './schema';
import type { JavaResolver, TypeContext } from './resolver';

export interface YapiQuery {
  name: string;
  value?: string;
  example?: string;
  desc?: string;
  required: number;
}

export interface YapiHeader {
  name: string;
  value?: string;
  example?: string;
  desc?: string;
  required: number;
}

export interface YapiPath {
  name: string;
  example?: string;
  desc?: string;
}

export interface YapiForm {
  name: string;
  example?: string;
  type: string;
  required: number;
  desc?: string;
}

export interface Endpoint {
  title: string;
  markdown: string;
  path: string;
  method: string;
  status: string;
  tags: string[];
  category: string;
  categoryDesc: string;
  module?: string;
  sourceFile: string;
  className: string;
  query: YapiQuery[];
  headers: YapiHeader[];
  pathParams: YapiPath[];
  formParams: YapiForm[];
  bodySchema?: string;
  resSchema: string;
}

const MAPPING_METHODS: Record<string, string> = {
  GetMapping: 'GET',
  PostMapping: 'POST',
  PutMapping: 'PUT',
  DeleteMapping: 'DELETE',
  PatchMapping: 'PATCH',
};

const IGNORED_PARAM_TYPES = new Set([
  'BindingResult', 'Errors', 'HttpServletRequest', 'HttpServletResponse', 'HttpSession',
  'Model', 'ModelMap', 'ModelAndView', 'RedirectAttributes', 'WebRequest', 'NativeWebRequest',
  'Locale', 'TimeZone', 'Principal', 'Authentication', 'UriComponentsBuilder', 'SessionStatus',
  'RequestScope', 'ResponseScope', 'InputStream', 'OutputStream', 'Reader', 'Writer', 'HttpMethod',
]);

const SIMPLE_TYPES = new Set([
  'String', 'int', 'Integer', 'long', 'Long', 'short', 'Short', 'byte', 'Byte', 'float', 'Float',
  'double', 'Double', 'boolean', 'Boolean', 'char', 'Character', 'BigDecimal', 'BigInteger',
  'Date', 'LocalDate', 'LocalDateTime', 'LocalTime', 'Timestamp', 'UUID', 'MultipartFile', 'Object',
]);

export async function extractEndpoints(
  unit: CompilationUnit,
  resolver: JavaResolver,
  options: SchemaOptions
): Promise<Endpoint[]> {
  const endpoints: Endpoint[] = [];
  for (const cls of unit.classes) {
    if (!isController(cls)) continue;
    if (cls.doc.tags.has('ignore') || hasAnnotation(cls.annotations, 'Hidden') || hasAnnotation(cls.annotations, 'ApiIgnore')) {
      continue;
    }
    const classMapping = findMapping(cls.annotations);
    const basePaths = classMapping?.paths.length ? await resolvePaths(classMapping.paths, cls, resolver) : [''];
    const defaultMethod = classMapping?.httpMethod;

    for (const method of cls.methods) {
      const mapping = findMapping(method.annotations);
      if (!mapping) continue;
      if (isIgnoredMethod(method)) continue;

      const httpMethod = mapping.httpMethod ?? defaultMethod ?? 'GET';
      const methodPaths = mapping.paths.length ? await resolvePaths(mapping.paths, cls, resolver) : [''];
      const combos = new Set<string>();
      for (const base of basePaths) {
        for (const sub of methodPaths) {
          combos.add(formatPath(joinPath(base, sub)));
        }
      }

      const module = cls.doc.tags.get('module')?.[0];
      const category = categoryName(cls);
      const categoryDesc = cls.doc.description;
      const tags = methodTags(method);
      const status = method.doc.tags.get('status')?.[0] ?? 'done';
      const title = methodTitle(method);
      const markdown = methodMarkdown(method);

      for (const path of combos) {
        endpoints.push(
          await buildEndpoint(path, httpMethod, cls, method, title, markdown, status, tags, category, categoryDesc, module, resolver, options)
        );
      }
    }
  }
  return endpoints;
}

async function buildEndpoint(
  path: string,
  httpMethod: string,
  cls: ClassDef,
  method: MethodDef,
  title: string,
  markdown: string,
  status: string,
  tags: string[],
  category: string,
  categoryDesc: string,
  module: string | undefined,
  resolver: JavaResolver,
  options: SchemaOptions
): Promise<Endpoint> {
  const build = newSchemaContext(resolver, options);
  const typeContext = typeContextOf(cls);
  const query: YapiQuery[] = [];
  const headers: YapiHeader[] = [];
  const formParams: YapiForm[] = [];
  let bodyType: string | undefined;
  let bodyDescription: string | undefined;

  for (const param of method.params) {
    const simple = simpleName(param.typeText);
    if (IGNORED_PARAM_TYPES.has(simple)) continue;
    if (
      findAnnotation(param.annotations, 'RequestAttribute') ||
      findAnnotation(param.annotations, 'SessionAttribute') ||
      findAnnotation(param.annotations, 'AuthenticationPrincipal') ||
      findAnnotation(param.annotations, 'Hidden')
    ) {
      continue;
    }
    if (param.annotations.some((annotation) => annotationValue(annotation, 'hidden') === 'true')) continue;

    const doc = paramDoc(method, param);
    const paramFqn = typeContext.imports.get(simple) ?? (typeContext.packageName ? `${typeContext.packageName}.${simple}` : simple);

    if (paramFqn === 'org.springframework.data.domain.Pageable') {
      query.push({ name: 'page', value: '0', example: '0', desc: '页码，从 0 开始', required: 0 });
      query.push({ name: 'size', value: '20', example: '20', desc: '每页大小', required: 0 });
      query.push({ name: 'sort', value: 'id,desc', example: 'id,desc', desc: '排序，例如 id,desc', required: 0 });
      continue;
    }
    if (paramFqn === 'org.springframework.data.domain.Sort') {
      query.push({ name: 'sort', value: 'id,desc', example: 'id,desc', desc: '排序，例如 id,desc', required: 0 });
      continue;
    }

    if (findAnnotation(param.annotations, 'RequestBody')) {
      bodyType ??= param.typeText;
      bodyDescription ??= doc;
      continue;
    }

    const requestPart = findAnnotation(param.annotations, 'RequestPart');
    if (requestPart) {
      const name = annotationValue(requestPart, 'value') ?? annotationValue(requestPart, 'name') ?? param.name;
      const file = isFileType(param.typeText);
      formParams.push({
        name,
        example: file ? '' : literalExample(name, simple),
        type: file ? 'file' : 'text',
        required: paramRequired(param) ? 1 : 0,
        desc: doc,
      });
      continue;
    }

    const header = findAnnotation(param.annotations, 'RequestHeader');
    if (header) {
      const name = annotationValue(header, 'value') ?? annotationValue(header, 'name') ?? param.name;
      const defaultValue = annotationValue(header, 'defaultValue');
      headers.push({
        name,
        value: defaultValue ?? '',
        example: defaultValue ?? '',
        desc: doc,
        required: annotationValue(header, 'required') === 'false' || defaultValue !== undefined ? 0 : 1,
      });
      continue;
    }

    const cookie = findAnnotation(param.annotations, 'CookieValue');
    if (cookie) {
      const name = annotationValue(cookie, 'value') ?? annotationValue(cookie, 'name') ?? param.name;
      const required = annotationValue(cookie, 'required') !== 'false';
      const defaultValue = annotationValue(cookie, 'defaultValue');
      const note = required
        ? `Need cookie:${name}${doc ? ` (${doc})` : ''}`
        : `Cookie:${name}${defaultValue ? `=${defaultValue}` : ''}${doc ? ` (${doc})` : ''}`;
      markdown = markdown ? `${markdown}\n\n${note}` : note;
      continue;
    }

    if (findAnnotation(param.annotations, 'PathVariable')) continue;

    const requestParam = findAnnotation(param.annotations, 'RequestParam');
    const modelAttribute = findAnnotation(param.annotations, 'ModelAttribute');
    const name = requestParam
      ? annotationValue(requestParam, 'value') ?? annotationValue(requestParam, 'name') ?? param.name
      : param.name;

    const required = requestParam ? requestParamRequired(requestParam) : modelAttribute ? paramRequired(param) : paramRequired(param);
    const defaultValue = requestParam ? annotationValue(requestParam, 'defaultValue') : undefined;

    const isGet = httpMethod === 'GET';
    const asForm = !isGet && (modelAttribute !== undefined || isFileType(param.typeText));
    if (asForm) {
      await expandType(param.typeText, name, 'form', formParams, resolver, typeContext, build, doc, required);
    } else {
      if (SIMPLE_TYPES.has(simple) || simple === 'Map' || ['List', 'Set', 'Collection'].includes(simple) || parseTypeRef(param.typeText).dims > 0) {
        query.push({
          name,
          value: defaultValue,
          example: defaultValue ?? paramExample(param, name, simple),
          desc: doc,
          required: required ? 1 : 0,
        });
      } else {
        await expandType(param.typeText, name, 'query', query, resolver, typeContext, build, doc, required);
      }
    }
  }

  const pathParams = pathVariables(path).map((name) => {
    const param = method.params.find((item) => {
      const ann = findAnnotation(item.annotations, 'PathVariable');
      if (!ann) return item.name === name;
      return (annotationValue(ann, 'value') ?? annotationValue(ann, 'name') ?? item.name) === name;
    });
    return {
      name,
      example: param ? paramExample(param, name, simpleName(param.typeText)) : literalExample(name, 'String'),
      desc: param ? paramDoc(method, param) : undefined,
    };
  });

  const bodySchema = bodyType ? await rootSchema(bodyType, typeContext, build, bodyDescription) : undefined;
  const returnDoc = method.doc.tags.get('return')?.[0];
  const resSchema = method.returnType && method.returnType !== 'void'
    ? await rootSchema(method.returnType, typeContext, build, returnDoc)
    : '';

  return {
    title,
    markdown,
    path,
    method: httpMethod,
    status,
    tags,
    category,
    categoryDesc,
    module,
    sourceFile: cls.filePath,
    className: cls.name,
    query,
    headers,
    pathParams,
    formParams,
    bodySchema,
    resSchema,
  };
}

// ---------------------------------------------------------------------------
// Mapping annotations
// ---------------------------------------------------------------------------

interface MappingInfo {
  paths: string[];
  httpMethod?: string;
}

function findMapping(annotations: AnnotationInfo[]): MappingInfo | undefined {
  for (const annotation of annotations) {
    if (annotation.name === 'RequestMapping') {
      const paths = annotationPaths(annotation);
      const method = annotation.values.method?.[0]?.split('.').pop();
      return { paths, httpMethod: method };
    }
    const method = MAPPING_METHODS[annotation.name];
    if (method) return { paths: annotationPaths(annotation), httpMethod: method };
  }
  return undefined;
}

async function resolvePaths(paths: string[], cls: ClassDef, resolver: JavaResolver): Promise<string[]> {
  const result: string[] = [];
  for (const raw of paths) {
    if (raw.startsWith('/')) {
      result.push(raw);
      continue;
    }
    const resolved = await resolver.resolveStringConstant(raw, typeContextOf(cls));
    result.push(resolved ?? raw);
  }
  return result;
}

function annotationPaths(annotation: AnnotationInfo): string[] {
  const paths = annotation.values.path ?? annotation.values.value ?? [];
  return paths.filter((path) => path.trim().length > 0).map((path) => path.trim());
}

function isController(cls: ClassDef): boolean {
  if (hasAnnotation(cls.annotations, 'RestController') || hasAnnotation(cls.annotations, 'Controller')) return true;
  return findMapping(cls.annotations) !== undefined || cls.methods.some((method) => findMapping(method.annotations) !== undefined);
}

// ---------------------------------------------------------------------------
// Names / docs
// ---------------------------------------------------------------------------

function categoryName(cls: ClassDef): string {
  const firstLine = cls.doc.description.split('\n')[0]?.trim();
  if (firstLine) return firstLine;
  const api = findAnnotation(cls.annotations, 'Api');
  const value = api ? annotationValue(api, 'value') ?? api.values.tags?.[0] : undefined;
  return value || cls.name;
}

function methodTitle(method: MethodDef): string {
  const operation = findAnnotation(method.annotations, 'ApiOperation') ?? findAnnotation(method.annotations, 'Operation');
  const swaggerTitle = operation ? annotationValue(operation, 'value') ?? annotationValue(operation, 'summary') : undefined;
  if (swaggerTitle) return swaggerTitle;
  const firstLine = method.doc.description.split('\n')[0]?.trim();
  return firstLine || method.name;
}

function methodMarkdown(method: MethodDef): string {
  const parts: string[] = [];
  if (method.doc.description.trim()) parts.push(method.doc.description.trim());
  const operation = findAnnotation(method.annotations, 'ApiOperation') ?? findAnnotation(method.annotations, 'Operation');
  const description = operation ? annotationValue(operation, 'notes') ?? annotationValue(operation, 'description') : undefined;
  if (description && !parts.includes(description)) parts.push(description);
  if (method.doc.tags.has('deprecated') || hasAnnotation(method.annotations, 'Deprecated')) parts.push('「已废弃」');
  return parts.join('\n\n');
}

function methodTags(method: MethodDef): string[] {
  const tags = new Set<string>();
  for (const tag of method.doc.tags.get('tag') ?? []) {
    tag.split(',').map((item) => item.trim()).filter(Boolean).forEach((item) => tags.add(item));
  }
  for (const name of ['ApiOperation', 'Operation']) {
    const annotation = findAnnotation(method.annotations, name);
    for (const tag of annotation?.values.tags ?? []) {
      tag.split(',').map((item) => item.trim()).filter(Boolean).forEach((item) => tags.add(item));
    }
  }
  if (method.doc.tags.has('deprecated') || hasAnnotation(method.annotations, 'Deprecated')) tags.add('deprecated');
  return [...tags];
}

function isIgnoredMethod(method: MethodDef): boolean {
  if (method.doc.tags.has('ignore')) return true;
  if (hasAnnotation(method.annotations, 'Hidden') || hasAnnotation(method.annotations, 'ApiIgnore')) return true;
  for (const annotation of method.annotations) {
    if (annotationValue(annotation, 'hidden') === 'true') return true;
  }
  return false;
}

function paramDoc(method: MethodDef, param: ParamDef): string | undefined {
  const parts: string[] = [];
  const fromDoc = method.doc.params.get(param.name);
  if (fromDoc) parts.push(fromDoc);
  for (const annotation of param.annotations) {
    const text =
      annotationValue(annotation, 'value') ??
      annotationValue(annotation, 'description');
    if (text && ['ApiParam', 'Schema', 'Parameter'].includes(annotation.name)) parts.push(text);
    const pattern = annotationValue(annotation, 'pattern');
    if (pattern && (annotation.name === 'DateTimeFormat' || annotation.name === 'JsonFormat')) {
      parts.push(`格式: ${pattern}`);
    }
  }
  return parts.length ? parts.join('\n') : undefined;
}

function paramRequired(param: ParamDef): boolean {
  for (const annotation of param.annotations) {
    if (['NotNull', 'NotBlank', 'NotEmpty', 'Required'].includes(annotation.name)) return true;
    if (annotationValue(annotation, 'required') === 'true') return true;
    const mode = annotationValue(annotation, 'requiredMode');
    if (mode && mode.toUpperCase().includes('REQUIRED')) return true;
  }
  return false;
}

function requestParamRequired(annotation: AnnotationInfo): boolean {
  const required = annotationValue(annotation, 'required');
  if (required !== undefined) return required !== 'false';
  return annotationValue(annotation, 'defaultValue') === undefined;
}

function paramName(param: ParamDef): string {
  const requestParam = findAnnotation(param.annotations, 'RequestParam');
  return requestParam
    ? annotationValue(requestParam, 'value') ?? annotationValue(requestParam, 'name') ?? param.name
    : param.name;
}

// ---------------------------------------------------------------------------
// Path
// ---------------------------------------------------------------------------

function joinPath(base: string, sub: string): string {
  const a = base.trim();
  const b = sub.trim();
  if (!a) return b;
  if (!b) return a;
  return `${a.replace(/\/+$/, '')}/${b.replace(/^\/+/, '')}`;
}

function formatPath(path: string): string {
  if (!path) return '/';
  let result = path.trim();
  if (!result.startsWith('/')) result = `/${result}`;
  result = result.replace(/\{([^}:]+):[^}]*\}/g, '{$1}');
  result = result.replace(/[^a-zA-Z0-9\-/_:.{}?=!]/g, '/');
  return result.replace(/\/{2,}/g, '/');
}

function pathVariables(path: string): string[] {
  const names: string[] = [];
  const regex = /\{([^}]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(path))) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

// ---------------------------------------------------------------------------
// Parameter expansion
// ---------------------------------------------------------------------------

async function expandType(
  typeText: string,
  prefix: string,
  target: 'query' | 'form',
  output: YapiQuery[] | YapiForm[],
  resolver: JavaResolver,
  context: TypeContext,
  build: SchemaContext,
  doc: string | undefined,
  required: boolean
): Promise<void> {
  const ref = parseTypeRef(typeText);
  const simple = ref.name.split('.').pop() ?? '';
  if (isFileType(typeText)) {
    pushExpanded(output, target, prefix, '', required, doc, true);
    return;
  }
  if (SIMPLE_TYPES.has(simple) || ref.dims > 0) {
    pushExpanded(output, target, prefix, literalExample(prefix, simple), required, doc, false);
    return;
  }

  const def = await resolver.findClass(simple, context);
  if (!def) {
    pushExpanded(output, target, prefix, '', required, doc, false);
    return;
  }
  if (def.kind === 'enum') {
    const description = [doc, normalizeDoc(def.doc.description), def.enumConstants.length ? `可选值: ${def.enumConstants.join(', ')}` : '']
      .filter(Boolean)
      .join('\n');
    pushExpanded(output, target, prefix, def.enumConstants[0] ?? '', required, description || undefined, false);
    return;
  }
  await expandFields(def, bindArgs(def, ref), prefix, target, output, resolver, build, 0);
}

async function expandFields(
  def: ClassDef,
  args: Map<string, string>,
  prefix: string,
  target: 'query' | 'form',
  output: YapiQuery[] | YapiForm[],
  resolver: JavaResolver,
  build: SchemaContext,
  depth: number
): Promise<void> {
  if (depth > 3) return;
  if (def.superType) {
    const superRef = resolveRefText(parseTypeRef(def.superType), args);
    const superName = superRef.name.split('.').pop() ?? '';
    if (superName !== 'Object' && superName !== 'Enum') {
      const superDef = await resolver.findClass(superName, typeContextOf(def));
      if (superDef && superDef.qualifiedName !== def.qualifiedName) {
        await expandFields(superDef, bindArgs(superDef, superRef), prefix, target, output, resolver, build, depth + 1);
      }
    }
  }

  const ignoreProperties = ignoredPropertiesOf(def);
  for (const field of def.fields) {
    if (field.modifiers.includes('static') || field.modifiers.includes('transient')) continue;
    const jsonName = fieldNameFor(field);
    if (!jsonName || ignoreProperties.has(jsonName) || isIgnoredField(field)) continue;

    const name = `${prefix}.${jsonName}`;
    const fieldRef = parseTypeRef(field.typeText);
    const substituted = substituteRefText(fieldRef, args);
    const simple = simpleName(substituted);
    const required = fieldRequiredFor(field);
    const schema = (await schemaForType(parseTypeRef(substituted), typeContextOf(def), new Map(), build, 0, [])) ?? {};
    const description = fieldDescriptionFor(field, schema);

    const nested = await resolver.findClass(simple, typeContextOf(def));
    if (nested?.kind === 'enum') {
      pushExpanded(output, target, name, nested.enumConstants[0] ?? '', required, description, false);
      continue;
    }

    const isMap = schema.additionalProperties !== undefined;
    if (schema.type !== 'object' || isMap || simple === 'Object') {
      pushExpanded(output, target, name, fieldExample(field, simple), required, description, isFileType(substituted));
      continue;
    }

    if (!nested) {
      pushExpanded(output, target, name, fieldExample(field, simple), required, description, false);
      continue;
    }
    await expandFields(nested, bindArgs(nested, parseTypeRef(substituted)), name, target, output, resolver, build, depth + 1);
  }
}

function pushExpanded(
  output: YapiQuery[] | YapiForm[],
  target: 'query' | 'form',
  name: string,
  example: string,
  required: boolean,
  desc: string | undefined,
  file: boolean
): void {
  if (target === 'form') {
    (output as YapiForm[]).push({ name, example, type: file ? 'file' : 'text', required: required ? 1 : 0, desc });
  } else {
    (output as YapiQuery[]).push({ name, example, desc, required: required ? 1 : 0 });
  }
}

function resolveRefText(ref: ReturnType<typeof parseTypeRef>, args: Map<string, string>): ReturnType<typeof parseTypeRef> {
  if (!ref.args.length) {
    return args.has(ref.name) ? parseTypeRef(args.get(ref.name)!) : ref;
  }
  return { ...ref, args: ref.args.map((arg) => resolveRefText(arg, args)) };
}

function bindArgs(def: ClassDef, ref: ReturnType<typeof parseTypeRef>): Map<string, string> {
  const result = new Map<string, string>();
  def.typeParams.forEach((param, index) => {
    const arg = ref.args[index];
    result.set(param, arg ? refToText(arg) : 'Object');
  });
  return result;
}

function substituteRefText(ref: ReturnType<typeof parseTypeRef>, args: Map<string, string>): string {
  if (!ref.args.length && args.has(ref.name)) return args.get(ref.name)!;
  if (!ref.args.length) return ref.name;
  return `${ref.name}<${ref.args.map((arg) => substituteRefText(arg, args)).join(',')}>`;
}

function refToText(ref: ReturnType<typeof parseTypeRef>): string {
  const args = ref.args.length ? `<${ref.args.map(refToText).join(',')}>` : '';
  return `${ref.name}${args}${'[]'.repeat(ref.dims)}`;
}

function fieldExample(field: FieldDef, type: string): string {
  const explicit = field.doc.tags.get('example')?.[0] ?? field.doc.tags.get('mock')?.[0];
  if (explicit) return explicit;
  for (const annotation of field.annotations) {
    const example = annotationValue(annotation, 'example');
    if (example) return example;
  }
  return literalExample(field.name, type);
}

function paramExample(param: ParamDef, name: string, type: string): string {
  for (const annotation of param.annotations) {
    const example = annotationValue(annotation, 'example');
    if (example) return example;
  }
  return literalExample(name, type);
}

function literalExample(name: string, type: string): string {
  const lower = name.toLowerCase();
  if (type === 'boolean') return 'true';
  if (type === 'integer' || type === 'long' || type === 'int') return '1';
  if (type === 'number' || type === 'float' || type === 'double' || type === 'BigDecimal') return '1.0';
  if (lower.includes('date') || lower.includes('time')) return '2024-01-01 00:00:00';
  if (lower === 'id' || lower.endsWith('id')) return '1';
  return '';
}

function normalizeDoc(value: string): string {
  return value.trim();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function simpleName(typeText: string): string {
  const ref = parseTypeRef(typeText);
  return ref.name.split('.').pop() ?? '';
}

function isFileType(typeText: string): boolean {
  const ref = parseTypeRef(typeText);
  const simple = ref.name.split('.').pop() ?? '';
  if (['MultipartFile', 'CommonsMultipartFile', 'Part', 'File'].includes(simple)) return true;
  return ref.args.some((arg) => isFileType(arg.raw));
}

function typeContextOf(cls: ClassDef): TypeContext {
  return { packageName: cls.packageName, imports: cls.imports, wildcardImports: cls.wildcardImports, filePath: cls.filePath };
}
