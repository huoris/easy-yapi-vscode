import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseJavaFile } from '../java/ast';
import { JavaResolver, type FileProvider } from '../java/resolver';
import { extractEndpoints } from '../java/endpoints';
import { longestModuleDir, parseMockRules, parseProperties } from '../configParser';

const fixtures = path.join(__dirname, '..', '..', 'test', 'fixtures');

// root 限定查找范围：用来模拟“工作区里没有同名的本地 Page 类，Page 来自依赖 jar”的真实场景
class FsProvider implements FileProvider {
  constructor(private readonly root: string = fixtures) {}

  async readFile(file: string): Promise<string> {
    return fs.promises.readFile(file, 'utf8');
  }

  async findJavaFiles(simpleName: string): Promise<string[]> {
    const result: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name === `${simpleName}.java`) result.push(full);
      }
    };
    walk(this.root);
    return result;
  }
}

const options = {
  maxDeep: 8,
  maxElements: 800,
  mockRules: parseMockRules(
    parseProperties(`
      # comment
      mock.[*Time|integer]=@timestamp
      mock.[*.name|string]=@cname
      json.rule.convert[org.bson.types.ObjectId]=java.lang.String
    `)
  ),
  typeConversions: new Map<string, string>(),
};

async function loadEndpoints() {
  const controller = path.join(fixtures, 'com', 'demo', 'controller', 'UserController.java');
  const unit = await parseJavaFile(fs.readFileSync(controller, 'utf8'), controller);
  const resolver = new JavaResolver(new FsProvider());
  return extractEndpoints(unit, resolver, options);
}

test('extracts spring endpoints with paths and methods', async () => {
  const endpoints = await loadEndpoints();
  assert.equal(endpoints.length, 9);

  const page = endpoints.find((item) => item.path === '/api/users/page');
  assert.ok(page);
  assert.equal(page.method, 'GET');
  assert.equal(page.title, '分页查询用户');
  assert.equal(page.category, '用户管理');
  assert.equal(page.module, 'user');
  assert.deepEqual(page.query.map((item) => item.name), ['query.keyword', 'query.pageNum', 'query.pageSize']);
  assert.ok(page.markdown.includes('@param') === false, 'tags must not leak into markdown');

  const update = endpoints.filter((item) => item.method === 'POST' && ['/api/users/update', '/api/users/edit'].includes(item.path));
  assert.equal(update.length, 2);
  assert.equal(update[0].title, '更新用户');

  const remove = endpoints.find((item) => item.method === 'DELETE');
  assert.ok(remove);
  assert.equal(remove.title, '删除用户');
  assert.equal(remove.headers[0].name, 'X-User-Id');
  assert.equal(remove.headers[0].required, 0);
  assert.equal(remove.pathParams[0].name, 'id');
});

test('builds request body schema with jackson name, required and nested object', async () => {
  const endpoints = await loadEndpoints();
  const create = endpoints.find((item) => item.path === '/api/users/create')!;
  assert.ok(create.bodySchema);
  const schema = JSON.parse(create.bodySchema!);
  assert.equal(schema.$schema, 'http://json-schema.org/draft-04/schema#');
  assert.deepEqual(Object.keys(schema.properties), ['userName', 'age', 'email', 'address']);
  assert.deepEqual(schema.required, ['userName']);
  assert.equal(schema.properties.userName.type, 'string');
  assert.match(schema.properties.userName.description, /用户名/);
  assert.match(schema.properties.age.description, /最小值0/);
  assert.equal(schema.properties.age.mock.mock, '@integer(0,150)');
  assert.equal(schema.properties.address.type, 'object');
  assert.ok(schema.properties.address.properties.city);
  assert.equal(schema.properties.address.properties.province.type, 'string');
  assert.equal(schema.properties.address.properties.city.mock.mock, '@city');
});

test('builds generic response schema through inheritance and enums', async () => {
  const endpoints = await loadEndpoints();
  const page = endpoints.find((item) => item.path === '/api/users/page')!;
  const schema = JSON.parse(page.resSchema);
  assert.equal(schema.properties.code.type, 'integer');
  assert.equal(schema.properties.msg.type, 'string');
  const data = schema.properties.data;
  assert.equal(data.type, 'object');
  assert.equal(data.properties.total.type, 'integer');
  const user = data.properties.records.items;
  assert.equal(user.type, 'object');
  assert.ok(user.properties.id, 'inherited field id');
  assert.ok(user.properties.createTime, 'inherited field createTime');
  assert.equal(user.properties.status.type, 'string');
  assert.match(user.properties.status.description, /ENABLE/);
  assert.equal(user.properties.balance.type, 'number');
  assert.equal(user.properties.addresses.type, 'array');
});

test('expands a library page nested in a generic wrapper (usage-site imports)', async () => {
  const controller = path.join(fixtures, 'com', 'demo', 'wrap', 'RefundController.java');
  const unit = await parseJavaFile(fs.readFileSync(controller, 'utf8'), controller);
  const resolver = new JavaResolver(new FsProvider(path.join(fixtures, 'com', 'demo', 'wrap')));
  const [endpoint] = await extractEndpoints(unit, resolver, options);
  assert.equal(endpoint.category, '用户退款');
  const data = JSON.parse(endpoint.resSchema).properties.data;
  assert.equal(data.properties.total.type, 'integer');
  const item = data.properties.records.items;
  assert.equal(item.properties.amount.description, '退款金额');
  assert.match(item.properties.status.description, /已完成/);
});
test('builds spring data page and pageable params', async () => {
  const controller = path.join(fixtures, 'com', 'demo', 'controller', 'ItemController.java');
  const unit = await parseJavaFile(fs.readFileSync(controller, 'utf8'), controller);
  const resolver = new JavaResolver(new FsProvider());
  const endpoints = await extractEndpoints(unit, resolver, options);
  assert.equal(endpoints.length, 3);
  const endpoint = endpoints.find((item) => item.path === '/items/page')!;
  assert.deepEqual(endpoint.query.map((item) => item.name), ['keyword', 'page', 'size', 'sort']);
  assert.equal(endpoint.query[0].required, 0);
  const schema = JSON.parse(endpoint.resSchema);
  assert.equal(schema.properties.content.type, 'array');
  assert.equal(schema.properties.content.items.properties.name.type, 'string');
  assert.equal(schema.properties.totalElements.type, 'integer');

  const child = endpoints.find((item) => item.path === '/items/child')!;
  const childSchema = JSON.parse(child.resSchema);
  assert.equal(childSchema.properties.data.type, 'string', 'generic parent field must resolve T -> String');
  assert.equal(childSchema.properties.creator.type, 'string');
  assert.equal(childSchema.properties.remark.type, 'string');

  const nested = endpoints.find((item) => item.path === '/items/nested')!;
  const nestedSchema = JSON.parse(nested.resSchema);
  assert.equal(nestedSchema.properties.name.type, 'string');
});

test('syncs complex query/form/body field comments', async () => {
  const controller = path.join(fixtures, 'com', 'demo', 'controller', 'OrderController.java');
  const unit = await parseJavaFile(fs.readFileSync(controller, 'utf8'), controller);
  const resolver = new JavaResolver(new FsProvider());
  const endpoints = await extractEndpoints(unit, resolver, options);

  const page = endpoints.find((item) => item.path === '/orders/page')!;
  const names = page.query.map((item) => item.name);
  assert.ok(names.includes('query.keyword'));
  assert.ok(names.includes('query.status'));
  assert.ok(names.includes('query.pageNum'));
  assert.ok(names.includes('query.address.province'));
  assert.ok(names.includes('query.orderNo'));
  assert.ok(!names.includes('query.internal'), '@JsonIgnore field must not be exported');
  assert.ok(!names.includes('query.orderNumber'), '@JsonProperty name must be used');

  const keyword = page.query.find((item) => item.name === 'query.keyword')!;
  assert.equal(keyword.required, 1);
  assert.match(keyword.desc ?? '', /关键字/);

  const status = page.query.find((item) => item.name === 'query.status')!;
  assert.match(status.desc ?? '', /ENABLE/);
  assert.equal(status.example, 'ENABLE');

  const pageNum = page.query.find((item) => item.name === 'query.pageNum')!;
  assert.match(pageNum.desc ?? '', /页码，从1开始/);
  assert.equal(pageNum.example, '1');

  const province = page.query.find((item) => item.name === 'query.address.province')!;
  assert.match(province.desc ?? '', /省/);

  const create = endpoints.find((item) => item.path === '/orders/create')!;
  const body = JSON.parse(create.bodySchema!);
  assert.ok(body.properties.orderNo, '@JsonProperty name must be used in body');
  assert.ok(!body.properties.secret, '@JsonIgnore body field must not be exported');
  assert.match(body.properties.status.description, /ENABLE/);
  assert.match(body.properties.items.items.properties.productName.description, /商品名称/);
  assert.match(body.properties.items.items.properties.price.description, /商品单价/);
  assert.match(body.properties.tags.additionalProperties.properties.name.description, /标签名称/);
  assert.match(body.properties.address.properties.city.description, /市/);

  const form = endpoints.find((item) => item.path === '/orders/form')!;
  const formKeyword = form.formParams.find((item) => item.name === 'query.keyword')!;
  assert.equal(formKeyword.required, 1);
  assert.match(formKeyword.desc ?? '', /关键字/);
  const formStatus = form.formParams.find((item) => item.name === 'query.status')!;
  assert.match(formStatus.desc ?? '', /ENABLE/);
  assert.equal(formStatus.example, 'ENABLE');
  assert.ok(!form.formParams.some((item) => item.name === 'query.internal'));

  const pageSchema = JSON.parse(page.resSchema);
  const order = pageSchema.properties.data.properties.records.items;
  assert.match(order.properties.orderNo.description, /订单号/);
  assert.match(order.properties.amount.description, /订单金额/);
  assert.match(order.properties.items.items.properties.quantity.description, /购买数量/);
  assert.match(order.properties.tags.additionalProperties.properties.color.description, /标签颜色/);
  assert.match(order.properties.address.properties.province.description, /省/);
});

test('void response omits data property', async () => {
  const endpoints = await loadEndpoints();
  const remove = endpoints.find((item) => item.method === 'DELETE')!;
  const schema = JSON.parse(remove.resSchema);
  assert.equal(schema.properties.code.type, 'integer');
  assert.equal(schema.properties.data, undefined);
});

test('query params, cookie notes and swagger titles', async () => {
  const endpoints = await loadEndpoints();
  const exportEndpoint = endpoints.find((item) => item.path === '/api/users/export')!;
  assert.equal(exportEndpoint.title, '导出用户');
  assert.equal(exportEndpoint.query[0].name, 'keyword');
  assert.equal(exportEndpoint.query[0].required, 0);
  assert.equal(exportEndpoint.query[0].example, 'all');
  assert.match(exportEndpoint.markdown, /Need cookie:session/);

  const remove = endpoints.find((item) => item.method === 'DELETE')!;
  assert.equal(remove.title, '删除用户');
});

test('matches module directory tokens by longest prefix', () => {
  const modules = {
    'charge-platform': 'p',
    'charge-platform/platform-server': 'ps',
    './charge-bi/': 'b',
    'Charge-Client\\Client-Server': 'c',
  };
  assert.equal(longestModuleDir('charge-platform\\platform-server\\src\\A.java', modules)?.token, 'ps');
  assert.equal(longestModuleDir('charge-platform/platform-api/src/A.java', modules)?.token, 'p');
  assert.equal(longestModuleDir('charge-bi/bi-server/A.java', modules)?.token, 'b');
  assert.equal(longestModuleDir('charge-client/client-server/A.java', modules)?.token, 'c');
  assert.equal(longestModuleDir('charge-platformx/A.java', modules), undefined, 'must match on directory boundary');
  assert.equal(longestModuleDir('charge-payment/A.java', modules), undefined);
  assert.equal(longestModuleDir('charge-payment/A.java', {}), undefined);
});

test('parses properties and mock rules', () => {
  const props = parseProperties(`
    # comment
    yapi.server=http://localhost:3000
    yapi.token.user=abc
    yapi.enable=true
  `);
  assert.equal(props.get('yapi.server'), 'http://localhost:3000');
  assert.equal(props.get('yapi.token.user'), 'abc');
  assert.equal(props.has('# comment'), false);

  const rules = parseMockRules(props);
  assert.equal(rules.length, 0);
});
