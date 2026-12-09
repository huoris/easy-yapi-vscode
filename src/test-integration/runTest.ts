import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
  const projectRoot = path.join(__dirname, '..', '..');
  const workspace = path.join(projectRoot, 'temp-integration');
  fs.rmSync(workspace, { recursive: true, force: true });
  fs.mkdirSync(workspace, { recursive: true });

  const fixtureRoot = path.join(projectRoot, 'test', 'fixtures');
  fs.cpSync(fixtureRoot, workspace, { recursive: true });

  const savedPath = path.join(workspace, 'saved.json');
  const createdCatsPath = path.join(workspace, 'cats.json');
  const saved: unknown[] = [];
  const cats: unknown[] = [];

  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      response.setHeader('Content-Type', 'application/json');
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/api/project/get') {
        response.end(
          JSON.stringify({
            errcode: 0,
            errmsg: '成功',
            data: { _id: 1, name: 'demo', cat: url.searchParams.has('id') ? [] : [] },
          })
        );
        return;
      }
      if (url.pathname === '/api/interface/getCatMenu') {
        response.end(JSON.stringify({ errcode: 0, errmsg: '成功', data: [] }));
        return;
      }
      if (url.pathname === '/api/interface/add_cat') {
        cats.push(JSON.parse(body));
        fs.writeFileSync(createdCatsPath, JSON.stringify(cats));
        response.end(JSON.stringify({ errcode: 0, errmsg: '成功', data: { _id: 10 } }));
        return;
      }
      if (url.pathname === '/api/interface/save') {
        saved.push(JSON.parse(body));
        fs.writeFileSync(savedPath, JSON.stringify(saved));
        response.end(JSON.stringify({ errcode: 0, errmsg: '成功', data: [] }));
        return;
      }
      response.end(JSON.stringify({ errcode: 404, errmsg: 'not found' }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no address');
  const port = address.port;
  fs.writeFileSync(
    path.join(workspace, '.easy.api.config'),
    `yapi.server=http://127.0.0.1:${port}\nyapi.token=test-token\n`
  );

  try {
    await runTests({
      extensionDevelopmentPath: projectRoot,
      extensionTestsPath: path.join(__dirname, 'index.js'),
      launchArgs: [workspace, '--skip-welcome', '--skip-release-notes', '--disable-gpu'],
      ...(process.env.VSCODE_TEST_VERSION
        ? { version: process.env.VSCODE_TEST_VERSION }
        : { vscodeExecutablePath: 'D:\\Program Files (x86)\\Microsoft VS Code\\Code.exe' }),
    });
  } finally {
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
