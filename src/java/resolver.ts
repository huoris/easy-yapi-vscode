import { ClassDef, CompilationUnit, parseJavaFile } from './ast';

export interface FileProvider {
  readFile(path: string): Promise<string>;
  /** Find candidate files for a Java class simple name (without package). */
  findJavaFiles(simpleName: string): Promise<string[]>;
}

export interface TypeContext {
  packageName: string;
  imports: Map<string, string>;
  wildcardImports: string[];
  filePath?: string;
}

export class JavaResolver {
  private readonly unitCache = new Map<string, Promise<CompilationUnit | undefined>>();

  constructor(private readonly provider: FileProvider) {}

  async loadUnit(filePath: string): Promise<CompilationUnit | undefined> {
    let promise = this.unitCache.get(filePath);
    if (!promise) {
      promise = (async () => {
        try {
          const text = await this.provider.readFile(filePath);
          return await parseJavaFile(text, filePath);
        } catch {
          return undefined;
        }
      })();
      this.unitCache.set(filePath, promise);
    }
    return promise;
  }

  async resolveStringConstant(name: string, context: TypeContext): Promise<string | undefined> {
    const parts = name.split('.');
    const constantName = parts.pop();
    if (!constantName) return undefined;
    const ownerName = parts.join('.');

    const candidates: Array<ClassDef | undefined> = [];
    if (ownerName) {
      candidates.push(await this.findClassAny(ownerName, context));
    } else if (context.filePath) {
      const unit = await this.loadUnit(context.filePath);
      if (unit) {
        const search = (cls: ClassDef): void => {
          candidates.push(cls);
          cls.nested.forEach(search);
        };
        unit.classes.forEach(search);
      }
      const imported = context.imports.get(constantName);
      if (imported) {
        const importParts = imported.split('.');
        importParts.pop();
        const importOwner = importParts.join('.');
        if (importOwner) candidates.push(await this.findClassAny(importOwner, context));
      }
    }

    for (const candidate of candidates) {
      if (!candidate) continue;
      const field = findField(candidate, constantName);
      if (field?.initializer) {
        return this.evaluateConstant(field.initializer, candidate, new Set([constantName]));
      }
    }
    return undefined;
  }

  private evaluateConstant(expression: string, owner: ClassDef, visiting: Set<string>): string | undefined {
    const text = expression.trim().replace(/;$/, '');
    if (!text) return undefined;
    const direct = parseStringLiteral(text);
    if (direct !== undefined) return direct;

    const pieces = splitConstantExpression(text);
    if (pieces.length > 1) {
      let result = '';
      for (const piece of pieces) {
        const value = parseStringLiteral(piece.trim());
        if (value !== undefined) {
          result += value;
          continue;
        }
        const nested = findField(owner, piece.trim().split('.').pop() ?? '');
        if (nested?.initializer && !visiting.has(nested.name)) {
          visiting.add(nested.name);
          const nestedValue = this.evaluateConstant(nested.initializer, owner, visiting);
          visiting.delete(nested.name);
          if (nestedValue === undefined) return undefined;
          result += nestedValue;
          continue;
        }
        return undefined;
      }
      return result;
    }

    const identifier = text.split('.').pop() ?? '';
    if (identifier && identifier !== text) return undefined;
    const nested = findField(owner, identifier);
    if (nested?.initializer && !visiting.has(nested.name)) {
      visiting.add(nested.name);
      const value = this.evaluateConstant(nested.initializer, owner, visiting);
      visiting.delete(nested.name);
      return value;
    }
    return undefined;
  }

  async findClassAny(name: string, context: TypeContext): Promise<ClassDef | undefined> {
    if (!name.includes('.')) return this.findClass(name, context);
    const simpleName = name.split('.').pop()!;
    const imports = new Map(context.imports);
    imports.set(simpleName, name);
    return this.findClass(simpleName, { ...context, imports });
  }

  async findClass(simpleName: string, context: TypeContext): Promise<ClassDef | undefined> {
    const parts = simpleName.split('.');
    let current: ClassDef | undefined;
    let ctx = context;
    for (const part of parts) {
      if (!current) {
        current = await this.findTopLevelClass(part, ctx);
      } else {
        const unit = await this.loadUnit(current.filePath);
        const parent = findClassInUnit(unit, current.qualifiedName);
        current = parent?.nested.find((nested) => nested.name === part);
        if (current) ctx = { packageName: current.packageName, imports: current.imports, wildcardImports: current.wildcardImports, filePath: current.filePath };
      }
      if (!current) return undefined;
    }
    return current;
  }

  private async findTopLevelClass(simpleName: string, context: TypeContext): Promise<ClassDef | undefined> {
    const explicitImport = context.imports.get(simpleName);
    const candidates: string[] = [];
    if (explicitImport) {
      candidates.push(explicitImport);
    } else if (context.wildcardImports.length) {
      for (const wildcard of context.wildcardImports) candidates.push(`${wildcard}.${simpleName}`);
    } else if (context.packageName) {
      candidates.push(`${context.packageName}.${simpleName}`);
    }
    if (!candidates.length) candidates.push(simpleName);

    const files: string[] = await this.provider.findJavaFiles(simpleName);
    if (!files.length) {
      if (explicitImport) {
        const parts = explicitImport.split('.');
        if (parts.length > 1) {
          const outer = await this.findClassAny(parts.slice(0, -1).join('.'), context);
          const nested = outer ? findNestedByName(outer, parts[parts.length - 1]) : undefined;
          if (nested) return nested;
        }
      }
      return undefined;
    }

    const byPackage = new Map<string, string[]>();
    for (const file of files) {
      const unit = await this.loadUnit(file);
      if (!unit) continue;
      const match = unit.classes.find((cls) => cls.name === simpleName);
      if (!match) continue;
      const list = byPackage.get(match.packageName) ?? [];
      list.push(file);
      byPackage.set(match.packageName, list);
    }

    let chosen: string | undefined;
    for (const candidate of candidates) {
      const targetPackage = candidate.includes('.') ? candidate.slice(0, candidate.lastIndexOf('.')) : '';
      const targetPath = candidate.replace(/\./g, '/');
      const exact = files.find((file) => normalizePath(file).toLowerCase().endsWith(targetPath.toLowerCase() + '.java'));
      if (exact) {
        chosen = exact;
        break;
      }
      const packageMatch = byPackage.get(targetPackage);
      if (packageMatch?.length) {
        chosen = packageMatch[0];
        break;
      }
    }
    if (!chosen && !explicitImport) chosen = files[0];
    if (!chosen && explicitImport) {
      const parts = explicitImport.split('.');
      if (parts.length > 1) {
        const outer = await this.findClassAny(parts.slice(0, -1).join('.'), context);
        const nested = outer ? findNestedByName(outer, parts[parts.length - 1]) : undefined;
        if (nested) return nested;
      }
    }
    if (!chosen) return undefined;

    const unit = await this.loadUnit(chosen);
    return unit ? unit.classes.find((cls) => cls.name === simpleName) : undefined;
  }
}

export function findNestedByName(cls: ClassDef, name: string): ClassDef | undefined {
  for (const nested of cls.nested) {
    if (nested.name === name) return nested;
    const found = findNestedByName(nested, name);
    if (found) return found;
  }
  return undefined;
}

function findField(cls: ClassDef, name: string): import('./ast').FieldDef | undefined {
  const field = cls.fields.find((item) => item.name === name);
  if (field) return field;
  for (const nested of cls.nested) {
    const found = findField(nested, name);
    if (found) return found;
  }
  return undefined;
}

function parseStringLiteral(value: string): string | undefined {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replace(/\\(.)/g, (_, escaped: string) => {
      switch (escaped) {
        case 'n':
          return '\n';
        case 'r':
          return '\r';
        case 't':
          return '\t';
        default:
          return escaped;
      }
    });
  }
  return undefined;
}

function splitConstantExpression(value: string): string[] {
  const result: string[] = [];
  let start = 0;
  let quote = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === '\\') {
      i++;
      continue;
    }
    if (char === '"') quote = !quote;
    else if (char === '+' && !quote) {
      result.push(value.slice(start, i));
      start = i + 1;
    }
  }
  result.push(value.slice(start));
  return result;
}

function findClassInUnit(unit: CompilationUnit | undefined, qualifiedName: string): ClassDef | undefined {
  if (!unit) return undefined;
  for (const cls of unit.classes) {
    const found = findClass(cls, qualifiedName);
    if (found) return found;
  }
  return undefined;
}

function findClass(cls: ClassDef, qualifiedName: string): ClassDef | undefined {
  if (cls.qualifiedName === qualifiedName) return cls;
  for (const nested of cls.nested) {
    const found = findClass(nested, qualifiedName);
    if (found) return found;
  }
  return undefined;
}

function normalizePath(file: string): string {
  return file.replace(/\\/g, '/');
}
