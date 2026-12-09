import type { Endpoint } from '../java/endpoints';
import type { YapiConfig } from '../config';

export function buildYapiPayload(
  endpoint: Endpoint,
  token: string,
  catId: string,
  config: YapiConfig
): Record<string, unknown> {
  const numericCatId = Number(catId);
  if (!Number.isFinite(numericCatId)) {
    throw new Error(`YApi 分类 id 无效: ${catId}`);
  }
  const now = Math.floor(Date.now() / 1000);
  const headers = endpoint.headers.filter((header) => header.name.toLowerCase() !== 'content-type');
  const hasFile = endpoint.formParams.some((param) => param.type === 'file');

  if (endpoint.bodySchema) {
    headers.unshift({ name: 'Content-Type', value: 'application/json', example: 'application/json', desc: '', required: 1 });
  } else if (endpoint.formParams.length) {
    headers.unshift({
      name: 'Content-Type',
      value: hasFile ? 'multipart/form-data' : 'application/x-www-form-urlencoded',
      example: hasFile ? 'multipart/form-data' : 'application/x-www-form-urlencoded',
      desc: '',
      required: 1,
    });
  }

  const payload: Record<string, unknown> = {
    token,
    catid: numericCatId,
    title: endpoint.title,
    path: config.basePath ? joinPath(config.basePath, endpoint.path) : endpoint.path,
    method: endpoint.method,
    status: endpoint.status || config.status,
    tag: endpoint.tags,
    req_query: endpoint.query.map((item) => ({
      name: item.name,
      value: item.value ?? '',
      example: item.example ?? '',
      desc: item.desc ?? '',
      required: item.required,
    })),
    req_params: endpoint.pathParams,
    req_headers: headers.map((item) => ({
      name: item.name,
      value: item.value ?? '',
      desc: item.desc ?? '',
      example: item.example ?? '',
      required: item.required,
    })),
    req_body_form: endpoint.formParams,
    markdown: endpoint.markdown,
    desc: markdownToHtml(endpoint.markdown),
    api_opened: false,
    switch_notice: config.switchNotice,
    type: 'static',
    index: 0,
    edit_uid: 0,
    add_time: now,
    up_time: now,
    __v: 0,
  };

  if (endpoint.bodySchema) {
    payload.req_body_type = 'json';
    payload.req_body_is_json_schema = true;
    payload.req_body_other = endpoint.bodySchema;
    payload.req_body_form = [];
  } else if (endpoint.formParams.length) {
    payload.req_body_type = 'form';
    payload.req_body_is_json_schema = false;
  }

  if (endpoint.resSchema) {
    payload.res_body_type = 'json';
    payload.res_body_is_json_schema = true;
    payload.res_body = endpoint.resSchema;
  } else {
    payload.res_body_type = 'json';
    payload.res_body_is_json_schema = true;
    payload.res_body = '';
  }

  return payload;
}

function markdownToHtml(markdown: string): string {
  if (!markdown.trim()) return '';
  return markdown
    .split(/\n\s*\n/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function joinPath(base: string, path: string): string {
  const a = base.trim().replace(/\/+$/, '');
  const b = path.trim().replace(/^\/+/, '');
  if (!a) return path;
  return `${a}/${b}`;
}
