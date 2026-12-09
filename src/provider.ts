import * as vscode from 'vscode';
import type { FileProvider } from './java/resolver';

export class VscodeFileProvider implements FileProvider {
  private readonly textCache = new Map<string, string>();
  private readonly fileCache = new Map<string, Promise<string[]>>();

  constructor(private readonly exclude: string[]) {}

  async readFile(path: string): Promise<string> {
    const cached = this.textCache.get(path);
    if (cached !== undefined) return cached;
    const content = await vscode.workspace.fs.readFile(vscode.Uri.file(path));
    let text = Buffer.from(content).toString('utf8');
    if (text.includes('\uFFFD')) {
      try {
        text = new TextDecoder('gbk').decode(content);
      } catch {
        // keep utf-8 text
      }
    }
    this.textCache.set(path, text);
    return text;
  }

  async findJavaFiles(simpleName: string): Promise<string[]> {
    let promise = this.fileCache.get(simpleName);
    if (!promise) {
      promise = (async () => {
        const exclude = this.exclude.length ? `{${this.exclude.join(',')}}` : undefined;
        const uris = await vscode.workspace.findFiles(`**/${simpleName}.java`, exclude, 200);
        return uris.map((uri) => uri.fsPath);
      })();
      this.fileCache.set(simpleName, promise);
    }
    return promise;
  }
}

export function configuredExclude(): string[] {
  const settings = vscode.workspace.getConfiguration('easyYapi');
  return settings.get<string[]>('exclude', []);
}
