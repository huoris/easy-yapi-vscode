import * as vscode from 'vscode';
import * as nodeFs from 'node:fs';
import * as nodePath from 'node:path';
import { longestModuleDir, parseMockRules, parseProperties } from './configParser';
import type { MockRule } from './java/schema';

export { parseProperties } from './configParser';

export interface YapiConfig {
  server?: string;
  token?: string;
  tokens: Map<string, string>;
  defaultModule: string;
  fixedModule?: string;
  catId?: string;
  basePath?: string;
  enable: boolean;
  status: string;
  switchNotice: boolean;
  autoCreateCategory: boolean;
  maxDeep: number;
  maxElements: number;
  mockRules: MockRule[];
  typeConversions: Map<string, string>;
}

function get(props: Map<string, string>, ...keys: string[]): string | undefined {
  const lower = new Map([...props.entries()].map(([key, value]) => [key.toLowerCase(), value]));
  for (const key of keys) {
    const value = lower.get(key.toLowerCase());
    if (value !== undefined && value !== '') return value;
  }
  return undefined;
}

function collectConfigFiles(file: vscode.Uri): { properties: Map<string, string>; root: string } {
  const folder = vscode.workspace.getWorkspaceFolder(file);
  const root = folder?.uri.fsPath ?? nodePath.dirname(file.fsPath);
  const properties = new Map<string, string>();

  const dirs: string[] = [];
  let current = nodePath.dirname(file.fsPath);
  for (;;) {
    dirs.push(current);
    if (samePath(current, root)) break;
    const parent = nodePath.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  if (!dirs.some((dir) => samePath(dir, root))) dirs.push(root);
  dirs.reverse();

  const layers: string[] = [];
  for (const dir of dirs) {
    layers.push(nodePath.join(dir, '.easy.api.config'));
    layers.push(nodePath.join(dir, '.yapi.config'));
  }

  for (const layer of layers) {
    const text = readFileIfExists(layer);
    if (text === undefined) continue;
    for (const [key, value] of parseProperties(text)) properties.set(key, value);
  }

  return { properties, root };
}

function samePath(left: string, right: string): boolean {
  const normalize = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value;
  return normalize(nodePath.resolve(left)) === normalize(nodePath.resolve(right));
}

function readFileIfExists(path: string): string | undefined {
  try {
    return nodeFs.readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

export function resolveConfig(file: vscode.Uri): YapiConfig {
  const { properties, root } = collectConfigFiles(file);
  const settings = vscode.workspace.getConfiguration('easyYapi', file);

  const tokens = new Map<string, string>();
  for (const [key, value] of properties) {
    const match = key.match(/^yapi\.token\.(.+)$/i);
    if (match) tokens.set(match[1], value);
  }
  const tokensJson = get(properties, 'yapi.tokens');
  if (tokensJson) {
    try {
      const parsed = JSON.parse(tokensJson);
      if (parsed && typeof parsed === 'object') {
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === 'string') tokens.set(key, value);
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }
  const settingTokens = settings.get<Record<string, string>>('tokens', {}) ?? {};
  for (const [key, value] of Object.entries(settingTokens)) {
    if (!tokens.has(key)) tokens.set(key, value);
  }

  const modules = settings.get<Record<string, string>>('modules', {}) ?? {};
  const mapped = longestModuleDir(nodePath.relative(root, file.fsPath), modules);
  // 目录映射比“默认 token”更具体，所以排在 easyYapi.token 前面
  const token = get(properties, 'yapi.token') ?? mapped?.token ?? nonEmpty(settings.get<string>('token'));
  const server = get(properties, 'yapi.server', 'yapi.base_url', 'yapi.baseUrl') ?? nonEmpty(settings.get<string>('server'));
  const catId = get(properties, 'yapi.cat_id', 'yapi.catId', 'yapi.catid') ?? nonEmpty(String(settings.get<string | number>('catId', '')));
  const rawBasePath = get(properties, 'class.prefix.path', 'yapi.base_path', 'yapi.basePath');
  const basePath = rawBasePath && !rawBasePath.startsWith('#') && !rawBasePath.startsWith('@') ? rawBasePath : undefined;
  const rawModule = get(properties, 'module') ?? nonEmpty(settings.get<string>('defaultModule'));
  const fixedModule = rawModule && !rawModule.startsWith('#') && !rawModule.startsWith('@') ? rawModule : undefined;

  const typeConversions = new Map<string, string>();
  for (const [key, value] of properties) {
    const match = key.match(/^json\.rule\.convert\[(.+)\]$/i);
    if (match) typeConversions.set(match[1], value);
  }

  // 配了 easyYapi.modules 却不属于任何模块目录、也没有其它 token 来源的文件视为未接入：跳过，不弹窗要 token
  const unmapped = Object.keys(modules).length > 0 && !mapped && !token && tokens.size === 0;

  return {
    server,
    token,
    tokens,
    defaultModule: nonEmpty(settings.get<string>('defaultModule')) ?? 'default',
    fixedModule,
    catId,
    basePath,
    enable: (get(properties, 'yapi.enable') ?? (unmapped ? 'false' : 'true')).toLowerCase() !== 'false',
    status: get(properties, 'yapi.status') ?? 'done',
    switchNotice: (get(properties, 'yapi.switch_notice') ?? 'false').toLowerCase() === 'true',
    autoCreateCategory: settings.get<boolean>('autoCreateCategory', true),
    maxDeep: Number(get(properties, 'max.deep') ?? '8') || 8,
    maxElements: Number(get(properties, 'max.elements') ?? '800') || 800,
    mockRules: parseMockRules(properties),
    typeConversions,
  };
}

function nonEmpty(value: string | undefined): string | undefined {
  return value && value.trim() ? value.trim() : undefined;
}

export function getSettings(file: vscode.Uri): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration('easyYapi', file);
}
