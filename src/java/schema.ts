import {
  annotationValue,
  findAnnotation,
  hasAnnotation,
  parseTypeRef,
  type ClassDef,
  type JavaDoc,
  type TypeRef,
} from './ast';
import type { JavaResolver, TypeContext } from './resolver';

export interface MockRule {
  namePattern: string;
  typePattern: string;
  value: string;
}

export interface SchemaOptions {
  maxDeep: number;
  maxElements: number;
  mockRules: MockRule[];
  typeConversions: Map<string, string>;
}

export interface SchemaContext {
  resolver: JavaResolver;
  options: SchemaOptions;
  elements: number;
}

export type JsonSchema = Record<string, any>;

const SIMPLE_STRING_TYPES = new Set([
  'String', 'CharSequence', 'char', 'Character', 'UUID', 'Locale', 'Currency', 'Class', 'StringBuilder', 'StringBuffer',
]);
const INTEGER_TYPES = new Set([
  'int', 'Integer', 'long', 'Long', 'short', 'Short', 'byte', 'Byte', 'BigInteger', 'AtomicInteger', 'AtomicLong',
]);
const NUMBER_TYPES = new Set(['float', 'Float', 'double', 'Double', 'BigDecimal', 'Number']);
const BOOLEAN_TYPES = new Set(['boolean', 'Boolean']);
const DATE_TYPES = new Set([
  'Date', 'LocalDate', 'LocalDateTime', 'LocalTime', 'Timestamp', 'Instant', 'ZonedDateTime', 'Calendar', 'GregorianCalendar', 'Time', 'XMLGregorianCalendar',
  'OffsetDateTime', 'OffsetTime', 'Year', 'YearMonth', 'MonthDay', 'Duration', 'Period',
]);
const COLLECTION_TYPES = new Set([
  'List', 'ArrayList', 'LinkedList', 'Collection', 'Iterable', 'Set', 'HashSet', 'LinkedHashSet',
  'TreeSet', 'SortedSet', 'NavigableSet', 'Queue', 'Deque', 'ArrayDeque', 'PriorityQueue', 'Vector', 'Stream', 'Iterator', 'Enumeration',
]);
const MAP_TYPES = new Set([
  'Map', 'HashMap', 'LinkedHashMap', 'TreeMap', 'SortedMap', 'NavigableMap', 'ConcurrentHashMap', 'ConcurrentMap', 'Properties', 'Dictionary',
]);
const WRAPPER_TYPES = new Set([
  'Optional', 'ResponseEntity', 'HttpEntity', 'Callable', 'Future', 'CompletableFuture',
  'DeferredResult', 'ListenableFuture', 'Mono', 'Supplier',
]);
const FILE_TYPES = new Set(['MultipartFile', 'CommonsMultipartFile', 'Part', 'File', 'InputStreamSource']);

const DEFAULT_DATE_MOCK = '@datetime';

export function newSchemaContext(resolver: JavaResolver, options: SchemaOptions): SchemaContext {
  return { resolver, options, elements: 0 };
}

export async function schemaForType(
  ref: TypeRef,
  typeContext: TypeContext,
  substitutions: Map<string, string>,
  build: SchemaContext,
  depth = 0,
  stack: string[] = []
): Promise<JsonSchema | undefined> {
  if (ref.wildcard) {
    if (ref.bound) return schemaForType(resolveRef(ref.bound, substitutions), typeContext, substitutions, build, depth, stack);
    return { type: 'object', properties: {} };
  }

  if (ref.dims > 0) {
    const element = await schemaForType({ ...ref, dims: 0 }, typeContext, substitutions, build, depth, stack);
    return { type: 'array', items: element ?? { type: 'object' } };
  }

  if (!ref.name) return { type: 'object', properties: {} };

  if (substitutions.has(ref.name) && ref.args.length === 0) {
    const mapped = parseTypeRef(substitutions.get(ref.name)!);
    return schemaForType(mapped, typeContext, substitutions, build, depth, stack);
  }

  const simple = ref.name.split('.').pop()!;
  const fqn = ref.name.includes('.') ? ref.name : resolveQualifiedName(simple, typeContext);

  if (simple === 'void' || simple === 'Void') return undefined;

  if (SIMPLE_STRING_TYPES.has(simple)) return stringSchema();
  if (INTEGER_TYPES.has(simple)) return { type: 'integer', mock: { mock: '@integer' } };
  if (NUMBER_TYPES.has(simple)) return { type: 'number', mock: { mock: '@float' } };
  if (BOOLEAN_TYPES.has(simple)) return { type: 'boolean', mock: { mock: '@boolean' } };

  if (DATE_TYPES.has(simple) || fqn.startsWith('java.time.') || fqn === 'java.util.Date' || fqn === 'java.sql.Timestamp' || fqn === 'java.sql.Date') {
    return { type: 'string', mock: { mock: DEFAULT_DATE_MOCK } };
  }

  const conversion = build.options.typeConversions.get(fqn) ?? build.options.typeConversions.get(simple);
  if (conversion) {
    const target = parseTypeRef(conversion);
    if (target.name !== simple) return schemaForType(target, typeContext, substitutions, build, depth, stack);
  }

  if (COLLECTION_TYPES.has(simple) || fqn === 'java.util.Collection') {
    const element = ref.args[0] ? await schemaForType(ref.args[0], typeContext, substitutions, build, depth, stack) : { type: 'object', properties: {} };
    return { type: 'array', items: element ?? { type: 'object' } };
  }

  if (MAP_TYPES.has(simple) || fqn === 'java.util.Map') {
    const valueSchema = ref.args[1] ? await schemaForType(ref.args[1], typeContext, substitutions, build, depth, stack) : { type: 'object', properties: {} };
    return { type: 'object', properties: {}, additionalProperties: valueSchema ?? { type: 'object' } };
  }

  if (simple === 'OptionalInt') return { type: 'integer', mock: { mock: '@integer' } };
  if (simple === 'OptionalLong') return { type: 'integer', mock: { mock: '@integer' } };
  if (simple === 'OptionalDouble') return { type: 'number', mock: { mock: '@float' } };

  if (WRAPPER_TYPES.has(simple) || simple === 'Flux') {
    const arg = ref.args[0] ?? parseTypeRef('Object');
    const inner = await schemaForType(arg, typeContext, substitutions, build, depth, stack);
    if (simple === 'Flux') return { type: 'array', items: inner ?? { type: 'object' } };
    return inner;
  }

  if (FILE_TYPES.has(simple) || fqn === 'org.springframework.web.multipart.MultipartFile') {
    return { type: 'string', description: '文件', mock: { mock: '@file' } };
  }

  if (simple === 'Object' || simple === 'JsonObject' || simple === 'JsonNode') {
    return { type: 'object', properties: {} };
  }

  const def = await build.resolver.findClassAny(ref.name, typeContext);
  if (!def) {
    const builtin = await builtinTypeSchema(fqn, ref, typeContext, substitutions, build, depth, stack);
    return builtin ?? { type: 'object', properties: {} };
  }

  if (def.kind === 'enum') return enumSchema(def);

  const args = bindTypeParams(def, ref.args, substitutions, typeContext);
  return classSchema(def, args, build, depth, stack);
}

async function builtinTypeSchema(
  fqn: string,
  ref: TypeRef,
  typeContext: TypeContext,
  substitutions: Map<string, string>,
  build: SchemaContext,
  depth: number,
  stack: string[]
): Promise<JsonSchema | undefined> {
  const itemSchema = async (): Promise<JsonSchema> => {
    const arg = ref.args[0] ? resolveRef(ref.args[0], substitutions) : parseTypeRef('Object');
    return (await schemaForType(arg, typeContext, substitutions, build, depth, stack)) ?? { type: 'object' };
  };

  const springDataPage =
    fqn === 'org.springframework.data.domain.Page' ||
    fqn === 'org.springframework.data.domain.PageImpl' ||
    fqn === 'org.springframework.data.domain.Slice' ||
    fqn === 'org.springframework.data.domain.SliceImpl';

  if (springDataPage) {
    const item = await itemSchema();
    return {
      type: 'object',
      properties: {
        content: { type: 'array', items: item, description: '数据列表' },
        totalElements: { type: 'integer', description: '总记录数', mock: { mock: '@integer' } },
        totalPages: { type: 'integer', description: '总页数', mock: { mock: '@integer' } },
        number: { type: 'integer', description: '当前页', mock: { mock: '@integer' } },
        size: { type: 'integer', description: '每页大小', mock: { mock: '@integer' } },
        numberOfElements: { type: 'integer', description: '当前页记录数', mock: { mock: '@integer' } },
        first: { type: 'boolean', description: '是否首页' },
        last: { type: 'boolean', description: '是否末页' },
        empty: { type: 'boolean', description: '是否为空' },
        sort: {
          type: 'object',
          description: '排序信息',
          properties: {
            sorted: { type: 'boolean' },
            unsorted: { type: 'boolean' },
            empty: { type: 'boolean' },
          },
        },
      },
    };
  }

  if (fqn.startsWith('com.baomidou.mybatisplus') && (fqn.endsWith('.IPage') || fqn.endsWith('.Page'))) {
    const item = await itemSchema();
    return {
      type: 'object',
      properties: {
        records: { type: 'array', items: item, description: '数据列表' },
        total: { type: 'integer', description: '总数', mock: { mock: '@integer' } },
        size: { type: 'integer', description: '每页大小', mock: { mock: '@integer' } },
        current: { type: 'integer', description: '当前页', mock: { mock: '@integer' } },
        pages: { type: 'integer', description: '总页数', mock: { mock: '@integer' } },
        orders: { type: 'array', items: { type: 'object' }, description: '排序信息' },
        optimizeCountSql: { type: 'boolean', description: '是否优化 count SQL' },
        searchCount: { type: 'boolean', description: '是否查询总数' },
        hitCount: { type: 'boolean', description: '是否命中缓存' },
      },
    };
  }

  return undefined;
}

export async function classSchema(
  def: ClassDef,
  args: Map<string, string>,
  build: SchemaContext,
  depth: number,
  stack: string[]
): Promise<JsonSchema> {
  const key = `${def.qualifiedName}<${[...args.values()].join(',')}>`;
  if (stack.includes(key) || depth > build.options.maxDeep) {
    return { type: 'object', properties: {} };
  }
  const fields = await collectFields(def, args, build, depth, [...stack, key]);
  return { type: 'object', properties: fields.properties, ...(fields.required.length ? { required: fields.required } : {}) };
}

interface CollectedFields {
  properties: Record<string, JsonSchema>;
  required: string[];
}

async function collectFields(
  def: ClassDef,
  args: Map<string, string>,
  build: SchemaContext,
  depth: number,
  stack: string[]
): Promise<CollectedFields> {
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];

  const superRef = def.superType ? resolveRef(parseTypeRef(def.superType), args) : undefined;
  const superName = superRef?.name.split('.').pop();
  if (superRef && superName && superName !== 'Object' && superName !== 'Enum' && !FILE_TYPES.has(superName)) {
    const superDef = await build.resolver.findClassAny(superRef.name, typeContextOf(def));
    if (superDef && superDef.qualifiedName !== def.qualifiedName) {
      const superArgs = bindTypeParams(superDef, superRef.args, args, typeContextOf(def));
      const parent = await collectFields(superDef, superArgs, build, depth, stack);
      Object.assign(properties, parent.properties);
      required.push(...parent.required);
    }
  }

  const ignoreProperties = ignoredPropertiesOf(def);

  for (const field of def.fields) {
    if (build.elements > build.options.maxElements) break;
    if (field.modifiers.includes('static') || field.modifiers.includes('transient')) continue;

    const name = fieldNameFor(field);
    if (!name || ignoreProperties.has(name)) continue;
    if (isIgnoredField(field)) continue;

    const fieldRef = resolveRef(parseTypeRef(field.typeText), args);
    const schema = await schemaForType(fieldRef, typeContextOf(def), new Map(), build, depth + 1, stack);
    if (!schema) continue;

    build.elements++;
    properties[name] = decorateField(field, schema, build);
    if (fieldRequiredFor(field) && !required.includes(name)) required.push(name);
  }

  return { properties, required };
}

export function ignoredPropertiesOf(def: ClassDef): Set<string> {
  const ignoreProperties = new Set<string>();
  for (const annotation of def.annotations) {
    if (annotation.name === 'JsonIgnoreProperties') {
      for (const value of annotation.values.value ?? []) ignoreProperties.add(value);
    }
  }
  return ignoreProperties;
}

function typeContextOf(def: ClassDef): TypeContext {
  return { packageName: def.packageName, imports: def.imports, wildcardImports: def.wildcardImports, filePath: def.filePath };
}

function decorateField(field: ClassDef['fields'][number], schema: JsonSchema, build: SchemaContext): JsonSchema {
  const description = fieldDescriptionFor(field, schema);
  if (description) schema.description = description;

  const mock = mockFor(field, schema, build);
  if (mock) schema.mock = { mock };

  const example = firstTag(field.doc, 'example');
  if (example) schema.example = example;

  return schema;
}

export function fieldDescriptionFor(field: ClassDef['fields'][number], schema: JsonSchema): string {
  const parts: string[] = [];
  const doc = normalizeDoc(field.doc.description);
  if (doc) parts.push(doc);
  for (const annotation of field.annotations) {
    const text =
      annotationValue(annotation, 'value') ??
      annotationValue(annotation, 'description') ??
      annotationValue(annotation, 'notes');
    if (text && (annotation.name === 'ApiModelProperty' || annotation.name === 'Schema' || annotation.name === 'ApiParam')) {
      if (!parts.includes(text)) parts.push(text);
    }
  }
  if (schema.description) {
    if (!parts.includes(schema.description)) parts.push(schema.description);
    delete schema.description;
  }
  const constraint = constraintDescription(field.annotations);
  if (constraint) parts.push(constraint);
  for (const annotation of field.annotations) {
    const pattern = annotationValue(annotation, 'pattern');
    if ((annotation.name === 'JsonFormat' || annotation.name === 'DateTimeFormat') && pattern) {
      parts.push(`格式: ${pattern}`);
    }
    if (annotation.name === 'JSONField') {
      const format = annotationValue(annotation, 'format');
      if (format) parts.push(`格式: ${format}`);
    }
  }
  return mergeDescriptionParts(parts);
}

function mergeDescriptionParts(parts: string[]): string {
  const merged: string[] = [];
  for (const part of parts) {
    const value = part.trim();
    if (!value) continue;
    if (merged.some((existing) => existing.includes(value))) continue;
    const contained = merged.findIndex((existing) => value.includes(existing));
    if (contained >= 0) merged[contained] = value;
    else merged.push(value);
  }
  return merged.join('\n');
}

function constraintDescription(annotations: ClassDef['fields'][number]['annotations']): string {
  const parts: string[] = [];
  for (const annotation of annotations) {
    const positional = annotationValue(annotation, 'value');
    const min = annotationValue(annotation, 'min') ?? (annotation.name === 'Min' || annotation.name === 'DecimalMin' ? positional : undefined);
    const max = annotationValue(annotation, 'max') ?? (annotation.name === 'Max' || annotation.name === 'DecimalMax' ? positional : undefined);
    switch (annotation.name) {
      case 'Size': {
        const sizeMax = annotationValue(annotation, 'max') ?? positional;
        const minText = min && min !== '0' ? `最小长度${min}` : '';
        const maxText = sizeMax ? `最大长度${sizeMax}` : '';
        parts.push([minText, maxText].filter(Boolean).join('，'));
        break;
      }
      case 'Min':
        if (min) parts.push(`最小值${min}`);
        break;
      case 'Max':
        if (max) parts.push(`最大值${max}`);
        break;
      case 'DecimalMin':
        if (min) parts.push(`最小值${min}`);
        break;
      case 'DecimalMax':
        if (max) parts.push(`最大值${max}`);
        break;
      case 'Pattern': {
        const regexp = annotationValue(annotation, 'regexp') ?? positional;
        if (regexp) parts.push(`正则: ${regexp}`);
        break;
      }
      case 'Positive':
        parts.push('必须为正数');
        break;
      case 'Negative':
        parts.push('必须为负数');
        break;
      case 'Email':
        parts.push('邮箱格式');
        break;
      default:
        break;
    }
  }
  return parts.filter(Boolean).join('；');
}

export function fieldNameFor(field: ClassDef['fields'][number]): string {
  for (const annotation of field.annotations) {
    if (annotation.name === 'JsonProperty' || annotation.name === 'JSONField') {
      const value = annotationValue(annotation, 'value') ?? annotationValue(annotation, 'name');
      if (value) return value;
    }
    if (annotation.name === 'ApiModelProperty' || annotation.name === 'Schema') {
      const value = annotationValue(annotation, 'name');
      if (value) return value;
    }
  }
  return field.name;
}

export function isIgnoredField(field: ClassDef['fields'][number]): boolean {
  if (field.doc.tags.has('ignore')) return true;
  for (const annotation of field.annotations) {
    if (annotation.name === 'JsonIgnore' || annotation.name === 'Hidden' || annotation.name === 'ApiIgnore') return true;
    if (annotation.name === 'ApiModelProperty' && annotationValue(annotation, 'hidden') === 'true') return true;
    if (annotation.name === 'Schema' && annotationValue(annotation, 'hidden') === 'true') return true;
    if (annotation.name === 'JSONField') {
      const serialize = annotationValue(annotation, 'serialize');
      const deserialize = annotationValue(annotation, 'deserialize');
      if (serialize === 'false' && deserialize === 'false') return true;
    }
  }
  return false;
}

export function fieldRequiredFor(field: ClassDef['fields'][number]): boolean {
  if (field.doc.tags.has('required')) return true;
  for (const annotation of field.annotations) {
    if (['NotNull', 'NotBlank', 'NotEmpty', 'Required'].includes(annotation.name)) return true;
    if (annotationValue(annotation, 'required') === 'true') return true;
    const mode = annotationValue(annotation, 'requiredMode');
    if (mode && mode.toUpperCase().includes('REQUIRED')) return true;
  }
  return false;
}

function firstTag(doc: JavaDoc, tag: string): string | undefined {
  return doc.tags.get(tag)?.[0];
}

function normalizeDoc(value: string): string {
  return value.replace(/\s+\n/g, '\n').trim();
}

function enumSchema(def: ClassDef): JsonSchema {
  const values = def.enumConstants.filter(Boolean);
  const description = [
    normalizeDoc(def.doc.description),
    values.length ? `可选值: ${values.join(', ')}` : '',
  ].filter(Boolean).join('\n');
  return {
    type: 'string',
    ...(description ? { description } : {}),
    ...(values.length ? { enum: values } : {}),
    mock: { mock: values[0] ?? '@string' },
  };
}

function stringSchema(): JsonSchema {
  return { type: 'string', mock: { mock: '@string' } };
}

// ---------------------------------------------------------------------------
// Mock
// ---------------------------------------------------------------------------

function mockFor(field: ClassDef['fields'][number], schema: JsonSchema, build: SchemaContext): string | undefined {
  const explicit = firstTag(field.doc, 'mock') ?? firstTag(field.doc, 'demo');
  if (explicit) return explicit;

  for (const annotation of field.annotations) {
    const example = annotationValue(annotation, 'example');
    if (example) return example;
    if (annotation.name === 'JsonFormat' || annotation.name === 'DateTimeFormat') {
      const pattern = annotationValue(annotation, 'pattern');
      if (pattern) return `@datetime("${pattern}")`;
    }
    if (annotation.name === 'JSONField') {
      const pattern = annotationValue(annotation, 'format');
      if (pattern) return `@datetime("${pattern}")`;
    }
  }

  const type = String(schema.type ?? 'object');
  const validationMock = validationMockFor(field.annotations, type);
  if (validationMock) return validationMock;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return String(schema.enum[0]);
  return mockByNameAndType(fieldNameFor(field), type, build.options.mockRules);
}

export function validationMockFor(annotations: ClassDef['fields'][number]['annotations'], type: string): string | undefined {
  let min: string | undefined;
  let max: string | undefined;
  for (const annotation of annotations) {
    const positional = annotationValue(annotation, 'value');
    switch (annotation.name) {
      case 'Email':
        return '@email';
      case 'AssertTrue':
        return 'true';
      case 'AssertFalse':
        return 'false';
      case 'Positive':
        return type === 'integer' ? '@integer(1,9999)' : '@float(0.01,9999,2,2)';
      case 'PositiveOrZero':
        return type === 'integer' ? '@integer(0,9999)' : '@float(0,9999,2,2)';
      case 'Negative':
        return type === 'integer' ? '@integer(-9999,-1)' : '@float(-9999,-0.01,2,2)';
      case 'NegativeOrZero':
        return type === 'integer' ? '@integer(-9999,0)' : '@float(-9999,0,2,2)';
      case 'Min':
      case 'DecimalMin':
        min ??= annotationValue(annotation, 'min') ?? positional;
        break;
      case 'Max':
      case 'DecimalMax':
        max ??= annotationValue(annotation, 'max') ?? positional;
        break;
      default:
        break;
    }
  }
  if (min !== undefined || max !== undefined) {
    if (type === 'integer') return `@integer(${min ?? 0},${max ?? 9999})`;
    if (type === 'number') return `@float(${min ?? 0},${max ?? 9999},2,2)`;
  }
  return undefined;
}

function mockByNameAndType(name: string, type: string, rules: MockRule[]): string | undefined {
  const lower = name.toLowerCase();
  for (const rule of rules) {
    if (!matchName(rule.namePattern, lower)) continue;
    if (rule.typePattern && !matchType(rule.typePattern, type)) continue;
    return rule.value;
  }
  return mockByName(lower) ?? mockByType(type);
}

function matchName(pattern: string, name: string): boolean {
  const normalized = pattern.trim().toLowerCase();
  if (!normalized || normalized === '*') return true;
  if (normalized.startsWith('*.')) return name === normalized.slice(2);
  if (normalized.startsWith('*')) return name.endsWith(normalized.slice(1));
  if (normalized.endsWith('*')) return name.startsWith(normalized.slice(0, -1));
  return name === normalized;
}

function matchType(pattern: string, type: string): boolean {
  const normalized = pattern.trim().toLowerCase();
  return !normalized || normalized === '*' || normalized === type.toLowerCase();
}

function mockByName(name: string): string | undefined {
  if (name.includes('email')) return '@email';
  if (name.includes('phone') || name.includes('mobile') || name.includes('tel')) return '@phone';
  if (name.includes('url') || name.includes('link') || name.includes('website')) return '@url';
  if (name.includes('uuid') || name.includes('guid')) return '@uuid';
  if (name.includes('name') && (name.includes('user') || name.includes('first') || name.includes('last'))) return '@cname';
  if (name.includes('name')) return '@string';
  if (name.includes('address')) return '@county(true)';
  if (name.includes('city')) return '@city';
  if (name.includes('country')) return '@county';
  if (name.includes('province') || name.includes('state')) return '@province';
  if (name.includes('zip') || name.includes('postal')) return '@zip';
  if (name.includes('ip')) return '@ip';
  if (name.includes('id') && !name.includes('identity')) return '@id';
  if (name.includes('birthday') || name.includes('birthdate') || (name.includes('birth') && name.includes('date'))) return "@date('yyyy-MM-dd')";
  if (name.includes('date') || name.includes('time')) return '@datetime';
  if (name.includes('age')) return '@integer(0, 120)';
  if (name.includes('price') || name.includes('amount') || name.includes('money')) return '@float(0, 10000, 2, 2)';
  if (name.includes('count') || name.includes('num') || name.includes('number') || name.includes('qty') || name.includes('quantity')) return '@integer(0, 100)';
  if (name.includes('password') || name.includes('pwd')) return '******';
  if (name.includes('token') || name.includes('key')) return '@string(32)';
  if (name.includes('image') || name.includes('img') || name.includes('avatar') || name.includes('photo')) return '@image';
  if (name.includes('desc') || name.includes('description') || name.includes('content') || name.includes('remark') || name.includes('comment')) return '@cparagraph';
  if (name.includes('title')) return '@ctitle';
  if (name.includes('code')) return '@string(6)';
  return undefined;
}

function mockByType(type: string): string | undefined {
  switch (type) {
    case 'integer':
      return '@integer';
    case 'number':
      return '@float';
    case 'boolean':
      return '@boolean';
    case 'array':
      return '@array';
    case 'object':
      return '@object';
    case 'file':
      return '@file';
    default:
      return '@string';
  }
}

// ---------------------------------------------------------------------------
// Type reference helpers
// ---------------------------------------------------------------------------

export function resolveRef(ref: TypeRef, substitutions: Map<string, string>): TypeRef {
  if (ref.wildcard) {
    return ref.bound ? resolveRef(ref.bound, substitutions) : parseTypeRef('Object');
  }
  if (!ref.args.length && substitutions.has(ref.name)) {
    return resolveRef(parseTypeRef(substitutions.get(ref.name)!), substitutions);
  }
  if (!ref.args.length) return ref;
  return { ...ref, args: ref.args.map((arg) => resolveRef(arg, substitutions)) };
}

// 泛型实参按“使用处”的 import 补全全限定名：带进外层类（如 Result<Page<Vo>>）后会按外层类的包名解析，
// 库类型（mybatis-plus 的 Page 等）会解析失败而退化成空对象。
// shortcut: 不处理通配 import，库类型需显式 import 才能识别
function qualified(ref: TypeRef, context: TypeContext): TypeRef {
  const name = ref.name && !ref.name.includes('.') ? (context.imports.get(ref.name) ?? ref.name) : ref.name;
  return {
    ...ref,
    name,
    args: ref.args.map((arg) => qualified(arg, context)),
    ...(ref.bound ? { bound: qualified(ref.bound, context) } : {}),
  };
}

function bindTypeParams(
  def: ClassDef,
  args: TypeRef[],
  substitutions: Map<string, string>,
  usageContext: TypeContext
): Map<string, string> {
  const result = new Map<string, string>();
  def.typeParams.forEach((param, index) => {
    const arg = args[index];
    if (arg) {
      result.set(param, refToText(resolveRef(qualified(arg, usageContext), substitutions)));
    } else {
      const bound = def.typeParamBounds.get(param);
      result.set(param, bound ? refToText(resolveRef(parseTypeRef(bound), substitutions)) : 'Object');
    }
  });
  return result;
}

function refToText(ref: TypeRef): string {
  const args = ref.args.length ? `<${ref.args.map(refToText).join(',')}>` : '';
  return `${ref.name}${args}${'[]'.repeat(ref.dims)}`;
}

function resolveQualifiedName(simple: string, context: TypeContext): string {
  const imported = context.imports.get(simple);
  if (imported) return imported;
  if (context.packageName) return `${context.packageName}.${simple}`;
  return simple;
}

// ---------------------------------------------------------------------------
// Entry helpers used by the endpoint builder
// ---------------------------------------------------------------------------

export async function rootSchema(
  typeText: string,
  typeContext: TypeContext,
  build: SchemaContext,
  description?: string
): Promise<string> {
  const ref = parseTypeRef(typeText);
  const schema = await schemaForType(ref, typeContext, new Map(), build);
  if (!schema) return '';
  const root: JsonSchema = {
    $schema: 'http://json-schema.org/draft-04/schema#',
    ...schema,
  };
  if (description) root.description = description;
  return JSON.stringify(root);
}
