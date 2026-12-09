import * as vscode from 'vscode';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

suite('EasyYapi extension', function () {
  this.timeout(120000);

  test('exports a controller to the mock YApi server', async () => {
    const extension = vscode.extensions.getExtension('easy-yapi.easy-yapi-vscode');
    assert.ok(extension, 'extension is not installed/loaded');
    await extension.activate();

    const workspace = vscode.workspace.workspaceFolders?.[0]?.uri;
    assert.ok(workspace, 'workspace folder missing');
    const controller = vscode.Uri.joinPath(workspace, 'com', 'demo', 'controller', 'UserController.java');
    const document = await vscode.workspace.openTextDocument(controller);
    await vscode.window.showTextDocument(document);

    await vscode.commands.executeCommand('easyYapi.exportCurrentFile');

    const saved = JSON.parse(fs.readFileSync(path.join(workspace.fsPath, 'saved.json'), 'utf8'));
    assert.ok(Array.isArray(saved));
    assert.ok(saved.length >= 1, 'no interface was saved');
    const create = saved.find((item: any) => item.path === '/api/users/create');
    assert.ok(create, 'create endpoint not saved');
    assert.equal(create.method, 'POST');
    assert.equal(create.title, '创建用户');
    assert.equal(create.catid, 10);
    assert.equal(create.token, 'test-token');
    assert.equal(create.req_body_type, 'json');
    assert.equal(create.req_body_is_json_schema, true);
    assert.ok(JSON.parse(create.req_body_other).properties.userName, 'body schema missing userName');
    assert.equal(create.res_body_is_json_schema, true);
    assert.equal(create.req_headers[0].name, 'Content-Type');
    assert.equal(create.req_headers[0].value, 'application/json');

    const page = saved.find((item: any) => item.path === '/api/users/page');
    assert.ok(page, 'page endpoint not saved');
    assert.ok(page.req_query.some((item: any) => item.name === 'query.keyword'), 'expanded query param missing');
    assert.ok(JSON.parse(page.res_body).properties.data, 'generic response schema missing');

    const cats = JSON.parse(fs.readFileSync(path.join(workspace.fsPath, 'cats.json'), 'utf8'));
    assert.equal(cats[0].name, '用户管理');
  });

  test('exports the whole workspace', async () => {
    const workspace = vscode.workspace.workspaceFolders?.[0]?.uri;
    assert.ok(workspace, 'workspace folder missing');
    const savedPath = path.join(workspace.fsPath, 'saved.json');
    fs.rmSync(savedPath, { force: true });

    await vscode.commands.executeCommand('easyYapi.exportWorkspace');

    const saved = JSON.parse(fs.readFileSync(savedPath, 'utf8'));
    assert.ok(saved.length >= 7, `expected at least 7 endpoints, got ${saved.length}`);
    assert.ok(saved.some((item: any) => item.path === '/api/users/create'));
    assert.ok(saved.some((item: any) => item.path === '/api/users/page'));
  });
});
