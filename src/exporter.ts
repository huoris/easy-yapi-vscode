import * as vscode from 'vscode';
import { resolveConfig, type YapiConfig } from './config';
import { extractEndpoints, type Endpoint } from './java/endpoints';
import { JavaResolver } from './java/resolver';
import { parseJavaFile } from './java/ast';
import { buildYapiPayload } from './yapi/payload';
import { YapiClient } from './yapi/client';
import { VscodeFileProvider, configuredExclude } from './provider';

export interface ExportResult {
  files: number;
  endpoints: number;
  success: number;
  failed: number;
  skipped: number;
  links: string[];
}

interface ExportContext {
  state: vscode.Memento;
  output: vscode.OutputChannel;
  report: (message: string) => void;
  isCancelled: () => boolean;
}

export async function exportUris(uris: vscode.Uri[], context: ExportContext): Promise<ExportResult> {
  const result: ExportResult = { files: 0, endpoints: 0, success: 0, failed: 0, skipped: 0, links: [] };
  const provider = new VscodeFileProvider(configuredExclude());
  const resolver = new JavaResolver(provider);
  const clients = new Map<string, YapiClient>();
  const serverPrompts = new Map<string, string | undefined>();
  const tokenPrompts = new Map<string, string | undefined>();
  const knownLinks = new Set<string>();

  for (const uri of uris) {
    if (context.isCancelled()) break;
    result.files++;
    let endpoints: Endpoint[];
    try {
      const text = await provider.readFile(uri.fsPath);
      const unit = await parseJavaFile(text, uri.fsPath);
      const config = resolveConfig(uri);
      if (!config.enable) {
        result.skipped++;
        context.report(`跳过（yapi.enable=false 或不在 easyYapi.modules 映射内）: ${uri.fsPath}`);
        continue;
      }
      const options = {
        maxDeep: config.maxDeep,
        maxElements: config.maxElements,
        mockRules: config.mockRules,
        typeConversions: config.typeConversions,
      };
      endpoints = await extractEndpoints(unit, resolver, options);
      if (!endpoints.length) {
        result.skipped++;
        continue;
      }
      await exportEndpoints(endpoints, config, uri, { ...context, clients, serverPrompts, tokenPrompts, knownLinks, result });
      context.report(`已处理 ${result.files}/${uris.length} 个文件，成功 ${result.success} 个接口`);
    } catch (error) {
      result.failed++;
      logError(context.output, `解析失败: ${uri.fsPath}`, error);
    }
  }

  return result;
}

async function exportEndpoints(
  endpoints: Endpoint[],
  config: YapiConfig,
  uri: vscode.Uri,
  ctx: ExportContext & {
    clients: Map<string, YapiClient>;
    serverPrompts: Map<string, string | undefined>;
    tokenPrompts: Map<string, string | undefined>;
    knownLinks: Set<string>;
    result: ExportResult;
  }
): Promise<void> {
  const workspaceKey = vscode.workspace.getWorkspaceFolder(uri)?.uri.toString() ?? 'global';
  const server = await ensureServer(config, workspaceKey, ctx);
  if (!server) {
    ctx.result.endpoints += endpoints.length;
    ctx.result.failed += endpoints.length;
    ctx.output.appendLine(`[跳过] 未配置 YApi 服务地址: ${uri.fsPath}`);
    return;
  }

  for (const endpoint of endpoints) {
    if (ctx.isCancelled()) return;
    ctx.result.endpoints++;
    const module = endpoint.module ?? config.fixedModule ?? config.defaultModule;
    const token = await ensureToken(config, module, workspaceKey, ctx);
    if (!token) {
      ctx.result.failed++;
      ctx.output.appendLine(`[失败] 未配置 token（模块 ${module}）: ${endpoint.method} ${endpoint.path}`);
      continue;
    }

    const clientKey = `${server}|${token}`;
    let client = ctx.clients.get(clientKey);
    if (!client) {
      const timeout = vscode.workspace.getConfiguration('easyYapi', uri).get<number>('timeout', 30000);
      client = new YapiClient(server, token, timeout);
      ctx.clients.set(clientKey, client);
    }

    try {
      const catId = config.catId ?? (await client.ensureCategory(endpoint.category, endpoint.categoryDesc, config.autoCreateCategory));
      const payload = buildYapiPayload(endpoint, token, catId, config);
      if (vscode.workspace.getConfiguration('easyYapi', uri).get<boolean>('debug', false)) {
        ctx.output.appendLine(JSON.stringify({ ...payload, token: '***' }));
      }
      const saved = await client.save(payload);
      ctx.result.success++;
      ctx.output.appendLine(
        `[成功] ${endpoint.method} ${endpoint.path} -> ${endpoint.category}${saved.id ? ` (id=${saved.id})` : ''}`
      );
      const project = await client.getProject();
      const link = client.categoryUrl(project.id, catId);
      if (!ctx.knownLinks.has(link)) {
        ctx.knownLinks.add(link);
        ctx.result.links.push(link);
      }
    } catch (error) {
      ctx.result.failed++;
      logError(ctx.output, `[失败] ${endpoint.method} ${endpoint.path}`, error);
    }
  }
}

async function ensureServer(
  config: YapiConfig,
  workspaceKey: string,
  ctx: ExportContext & { serverPrompts: Map<string, string | undefined> }
): Promise<string | undefined> {
  if (config.server) return normalizeServer(config.server);
  if (ctx.serverPrompts.has(workspaceKey)) return ctx.serverPrompts.get(workspaceKey);

  const cached = ctx.state.get<string>(`easyYapi.server:${workspaceKey}`);
  if (cached) {
    ctx.serverPrompts.set(workspaceKey, cached);
    return cached;
  }

  const value = await vscode.window.showInputBox({
    title: 'EasyYapi',
    prompt: '请输入 YApi 服务地址（例如 http://yapi.example.com）',
    placeHolder: 'http://yapi.example.com',
    ignoreFocusOut: true,
    validateInput: (input) => (input.trim() ? undefined : '请输入 YApi 服务地址'),
  });
  if (!value || !value.trim()) {
    ctx.serverPrompts.set(workspaceKey, undefined);
    return undefined;
  }
  const server = normalizeServer(value);
  await ctx.state.update(`easyYapi.server:${workspaceKey}`, server);
  ctx.serverPrompts.set(workspaceKey, server);
  return server;
}

async function ensureToken(
  config: YapiConfig,
  module: string,
  workspaceKey: string,
  ctx: ExportContext & { tokenPrompts: Map<string, string | undefined> }
): Promise<string | undefined> {
  const configured = config.tokens.get(module) ?? config.token;
  if (configured) return configured;
  if (ctx.tokenPrompts.has(module)) return ctx.tokenPrompts.get(module);

  const cached = ctx.state.get<string>(`easyYapi.token:${workspaceKey}:${module}`);
  if (cached) {
    ctx.tokenPrompts.set(module, cached);
    return cached;
  }

  const value = await vscode.window.showInputBox({
    title: 'EasyYapi',
    prompt: `请输入 YApi 项目 Token（模块: ${module}）`,
    placeHolder: 'YApi 项目 -> 设置 -> token 配置',
    password: true,
    ignoreFocusOut: true,
  });
  if (!value) {
    ctx.tokenPrompts.set(module, undefined);
    return undefined;
  }
  const token = value.trim();
  if (!token) {
    ctx.tokenPrompts.set(module, undefined);
    return undefined;
  }
  await ctx.state.update(`easyYapi.token:${workspaceKey}:${module}`, token);
  ctx.tokenPrompts.set(module, token);
  return token;
}

function logError(output: vscode.OutputChannel, message: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  output.appendLine(`${message} -> ${detail}`);
}

function normalizeServer(value: string): string {
  let server = value.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(server)) server = `http://${server}`;
  return server;
}
