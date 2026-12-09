import * as vscode from 'vscode';
import { exportUris } from './exporter';

const OUTPUT_CHANNEL = 'EasyYapi';
const CONTROLLER_PATTERN = /@(RestController|Controller|RequestMapping|GetMapping|PostMapping|PutMapping|DeleteMapping|PatchMapping)\b/;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel(OUTPUT_CHANNEL);
  context.subscriptions.push(output);

  context.subscriptions.push(
    vscode.commands.registerCommand('easyYapi.exportCurrentFile', async (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (!target) {
        void vscode.window.showWarningMessage('EasyYapi: 请先打开一个 Java Controller 文件');
        return;
      }
      if (target.fsPath.toLowerCase().endsWith('.java') === false) {
        void vscode.window.showWarningMessage('EasyYapi: 当前文件不是 Java 文件');
        return;
      }
      await runExport([target], context, output);
    }),

    vscode.commands.registerCommand('easyYapi.exportWorkspace', async (uri?: vscode.Uri) => {
      if (uri && uri.fsPath.toLowerCase().endsWith('.java')) {
        await runExport([uri], context, output);
        return;
      }

      const folders: vscode.Uri[] = [];
      if (uri) {
        folders.push(uri);
      } else {
        folders.push(...(vscode.workspace.workspaceFolders?.map((folder) => folder.uri) ?? []));
      }
      if (!folders.length) {
        void vscode.window.showWarningMessage('EasyYapi: 未找到工作区目录');
        return;
      }

      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'EasyYapi: 正在扫描 Controller...',
          cancellable: true,
        },
        async (progress, token) => {
          const files = await findControllerFiles(folders, token);
          if (!files.length) {
            void vscode.window.showWarningMessage('EasyYapi: 未找到 Spring Controller');
            return;
          }
          progress.report({ message: `找到 ${files.length} 个 Controller，开始上传...` });
          await runExport(files, context, output, progress, token);
        }
      );
    }),

    vscode.commands.registerCommand('easyYapi.clearToken', async () => {
      const keys = context.workspaceState.keys();
      let cleared = 0;
      for (const key of keys) {
        if (key.startsWith('easyYapi.token:') || key.startsWith('easyYapi.server:')) {
          await context.workspaceState.update(key, undefined);
          cleared++;
        }
      }
      void vscode.window.showInformationMessage(`EasyYapi: 已清除 ${cleared} 个缓存配置`);
    }),

    vscode.commands.registerCommand('easyYapi.showOutput', () => output.show())
  );

  output.appendLine('EasyYapi 已激活');
}

async function findControllerFiles(folders: vscode.Uri[], token: vscode.CancellationToken): Promise<vscode.Uri[]> {
  const exclude = configuredExcludeGlob();
  const found: vscode.Uri[] = [];
  for (const folder of folders) {
    if (token.isCancellationRequested) break;
    const uris = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/*.java'), exclude, 5000);
    for (const uri of uris) {
      if (token.isCancellationRequested) break;
      try {
        const content = await vscode.workspace.fs.readFile(uri);
        const text = Buffer.from(content).toString('utf8');
        if (CONTROLLER_PATTERN.test(text)) found.push(uri);
      } catch {
        // unreadable file
      }
    }
  }
  return [...new Map(found.map((uri) => [uri.toString(), uri])).values()];
}

function configuredExcludeGlob(): string | undefined {
  const exclude = vscode.workspace.getConfiguration('easyYapi').get<string[]>('exclude', []);
  return exclude.length ? `{${exclude.join(',')}}` : undefined;
}

async function runExport(
  uris: vscode.Uri[],
  context: vscode.ExtensionContext,
  output: vscode.OutputChannel,
  progress?: { report: (value: { message?: string; increment?: number }) => void },
  token?: vscode.CancellationToken
): Promise<void> {
  if (!uris.length) {
    void vscode.window.showWarningMessage('EasyYapi: 未找到可导出的接口');
    return;
  }

  output.show(true);
  output.appendLine('');
  output.appendLine(`=== 开始导出 ${new Date().toLocaleString()} ===`);

  const reporter = progress ?? { report: (value: { message?: string; increment?: number }) => void 0 };
  const result = await exportUris(uris, {
    state: context.workspaceState,
    output,
    report: (message) => reporter.report({ message }),
    isCancelled: () => token?.isCancellationRequested === true,
  });

  output.appendLine(
    `=== 完成：文件 ${result.files}，接口 ${result.endpoints}，成功 ${result.success}，失败 ${result.failed}，跳过 ${result.skipped} ===`
  );

  if (token?.isCancellationRequested) {
    void vscode.window.showWarningMessage('EasyYapi: 导出已取消');
    return;
  }

  if (result.failed > 0) {
    void vscode.window
      .showWarningMessage(`EasyYapi: 成功 ${result.success} 个，失败 ${result.failed} 个`, '查看日志')
      .then((action) => {
        if (action === '查看日志') output.show();
      });
    return;
  }

  const message =
    result.success > 0
      ? `EasyYapi: 已上传 ${result.success} 个接口到 YApi`
      : 'EasyYapi: 没有可导出的接口';
  if (result.links.length === 1) {
    void vscode.window.showInformationMessage(message, '打开分类').then((action) => {
      if (action === '打开分类') void vscode.env.openExternal(vscode.Uri.parse(result.links[0]));
    });
  } else if (result.links.length > 1) {
    void vscode.window.showInformationMessage(message, '打开分类').then((action) => {
      if (action !== '打开分类') return;
      void vscode.window
        .showQuickPick(result.links.map((link) => ({ label: link, link })), {
          title: '选择要打开的 YApi 分类',
        })
        .then((picked) => {
          if (picked) void vscode.env.openExternal(vscode.Uri.parse(picked.link));
        });
    });
  } else {
    void vscode.window.showInformationMessage(message);
  }
}

export function deactivate(): void {
  // nothing to do
}
