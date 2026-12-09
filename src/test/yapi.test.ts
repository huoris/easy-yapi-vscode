import test from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import { AddressInfo } from 'node:net';
import { YapiClient } from '../yapi/client';
import { buildYapiPayload } from '../yapi/payload';
import type { Endpoint } from '../java/endpoints';
import type { YapiConfig } from '../config';

function startMockServer(): Promise<{ server: http.Server; url: string; saved: any[]; cats: any[] }> {
  const saved: any[] = [];
  const cats: any[] = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      response.setHeader('Content-Type', 'application/json');
      const url = new URL(request.url ?? '/', 'http://localhost');
      if (url.pathname === '/api/project/get') {
        if (url.searchParams.get('token') === 'bad') {
          response.end(JSON.stringify({ errcode: 40011, errmsg: 'token无效' }));
          return;
        }
        const withId = url.searchParams.has('id');
        response.end(
          JSON.stringify({
            errcode: 0,
            errmsg: '成功',
            data: { _id: 1, name: 'demo', cat: withId ? [{ _id: 10, name: '用户管理' }] : [] },
          })
        );
        return;
      }
      if (url.pathname === '/api/interface/getCatMenu') {
        response.end(JSON.stringify({ errcode: 0, errmsg: '成功', data: [{ _id: 10, name: '用户管理' }] }));
        return;
      }
      if (url.pathname === '/api/interface/add_cat') {
        const payload = JSON.parse(body);
        cats.push(payload);
        response.end(JSON.stringify({ errcode: 0, errmsg: '成功', data: { _id: 11, name: payload.name } }));
        return;
      }
      if (url.pathname === '/api/interface/save') {
        saved.push(JSON.parse(body));
        response.end(JSON.stringify({ errcode: 0, errmsg: '成功', data: { _id: 100 } }));
        return;
      }
      response.end(JSON.stringify({ errcode: 404, errmsg: 'not found' }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({ server, url: `http://127.0.0.1:${address.port}`, saved, cats });
    });
  });
}

const config: YapiConfig = {
  server: 'http://localhost',
  tokens: new Map(),
  defaultModule: 'default',
  enable: true,
  status: 'done',
  switchNotice: false,
  autoCreateCategory: true,
  maxDeep: 8,
  maxElements: 800,
  mockRules: [],
  typeConversions: new Map(),
};

const endpoint: Endpoint = {
  title: '创建用户',
  markdown: '创建用户',
  path: '/api/users',
  method: 'POST',
  status: 'done',
  tags: ['user'],
  category: '用户管理',
  categoryDesc: '用户管理',
  sourceFile: 'UserController.java',
  className: 'UserController',
  query: [{ name: 'page', example: '1', required: 0 }],
  headers: [],
  pathParams: [],
  formParams: [],
  bodySchema: '{"type":"object","properties":{"name":{"type":"string"}}}',
  resSchema: '{"type":"object","properties":{"id":{"type":"integer"}}}',
};

test('yapi client finds and creates categories, then saves payload', async () => {
  const mock = await startMockServer();
  try {
    const client = new YapiClient(mock.url, 'token-1', 5000);
    const project = await client.getProject();
    assert.equal(project.id, '1');

    const existing = await client.ensureCategory('用户管理', '用户管理', true);
    assert.equal(existing, '10');

    const created = await client.ensureCategory('订单管理', '订单管理', true);
    assert.equal(created, '11');
    assert.equal(Number(mock.cats[0].project_id), 1);
    assert.equal(mock.cats[0].token, 'token-1');

    const payload = buildYapiPayload(endpoint, 'token-1', existing, config);
    const saved = await client.save(payload);
    assert.equal(saved.id, '100');
    assert.equal(mock.saved.length, 1);
    assert.equal(mock.saved[0].token, 'token-1');
    assert.equal(mock.saved[0].catid, 10);
    assert.equal(mock.saved[0].req_body_type, 'json');
    assert.equal(mock.saved[0].req_body_is_json_schema, true);
    assert.equal(mock.saved[0].req_body_other, endpoint.bodySchema);
    assert.equal(mock.saved[0].res_body, endpoint.resSchema);
    assert.equal(mock.saved[0].req_headers[0].name, 'Content-Type');
    assert.equal(mock.saved[0].req_headers[0].value, 'application/json');
    assert.equal(client.categoryUrl(project.id, existing), `${mock.url}/project/1/interface/api/cat_10`);
  } finally {
    mock.server.close();
  }
});

test('yapi client surfaces yapi errors', async () => {
  const mock = await startMockServer();
  try {
    const client = new YapiClient(mock.url, 'bad', 5000);
    await assert.rejects(() => client.getProject(), /40011|token无效/);
  } finally {
    mock.server.close();
  }
});
