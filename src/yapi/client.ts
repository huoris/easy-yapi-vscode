export interface YapiProject {
  id: string;
  name?: string;
  cats: Array<{ _id?: string | number; id?: string | number; name?: string; desc?: string }>;
}

export interface YapiSaveResult {
  id?: string;
  raw?: unknown;
}

export class YapiClient {
  private project?: YapiProject;
  private readonly categoryCache = new Map<string, string>();

  constructor(
    private readonly server: string,
    private readonly token: string,
    private readonly timeout = 30000
  ) {}

  getServer(): string {
    return this.server;
  }

  async getProject(): Promise<YapiProject> {
    if (this.project) return this.project;

    const basic = await this.request('/api/project/get', { query: { token: this.token } });
    const basicData = (basic.data ?? {}) as Record<string, any>;
    const id = basicData._id ?? basicData.id;
    if (id === undefined || id === null || id === '') {
      throw new Error('无法获取 YApi 项目信息，请检查 token 是否有效');
    }

    let cats: YapiProject['cats'] = Array.isArray(basicData.cat) ? basicData.cat : [];
    let name = basicData.name;

    // Some YApi versions only return the category list when the project id is provided.
    if (!cats.length) {
      const detail = await this.request('/api/project/get', {
        query: { token: this.token, id: String(id) },
      }).catch(() => undefined);
      const detailData = (detail?.data ?? {}) as Record<string, any>;
      if (Array.isArray(detailData.cat)) cats = detailData.cat;
      name ??= detailData.name;
    }

    // Fallback for YApi versions that do not include categories in project/get.
    if (!cats.length) {
      const menu = await this.request('/api/interface/getCatMenu', {
        query: { token: this.token, project_id: String(id) },
      }).catch(() => undefined);
      if (Array.isArray(menu?.data)) cats = menu.data;
    }

    this.project = { id: String(id), name, cats };
    return this.project;
  }

  async ensureCategory(name: string, desc: string, autoCreate: boolean): Promise<string> {
    const cached = this.categoryCache.get(name);
    if (cached) return cached;

    const project = await this.getProject();
    const existing = project.cats.find((cat) => cat.name === name);
    if (existing) {
      const id = String(existing._id ?? existing.id ?? '');
      if (id) {
        this.categoryCache.set(name, id);
        return id;
      }
    }

    if (!autoCreate) {
      throw new Error(`YApi 分类「${name}」不存在（可在设置中开启 autoCreateCategory 自动创建）`);
    }

    const json = await this.request('/api/interface/add_cat', {
      method: 'POST',
      body: { token: this.token, project_id: Number(project.id), name, desc: desc ?? '' },
    });
    const data = (json.data ?? {}) as Record<string, any>;
    const id = data._id ?? data.id ?? (Array.isArray(data) ? data[0]?._id : undefined);
    if (id === undefined || id === null || id === '') {
      throw new Error(`创建 YApi 分类「${name}」失败: ${json.errmsg ?? '无返回 id'}`);
    }
    this.categoryCache.set(name, String(id));
    return String(id);
  }

  async save(payload: Record<string, unknown>): Promise<YapiSaveResult> {
    const json = await this.request('/api/interface/save', { method: 'POST', body: payload });
    const data = json.data as any;
    const id = data?._id ?? data?.id ?? (Array.isArray(data) ? data[0]?._id : undefined);
    return { id: id !== undefined && id !== null ? String(id) : undefined, raw: json };
  }

  categoryUrl(projectId: string, catId: string): string {
    return `${this.server}/project/${projectId}/interface/api/cat_${catId}`;
  }

  private async request(
    path: string,
    options: { method?: string; query?: Record<string, string>; body?: unknown }
  ): Promise<any> {
    const url = new URL(this.server + path);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      url.searchParams.set(key, value);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeout);
    try {
      const response = await fetch(url, {
        method: options.method ?? 'GET',
        headers: options.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
      const text = await response.text();
      let json: any;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error(`YApi 返回了非 JSON 响应 (HTTP ${response.status}): ${text.slice(0, 200)}`);
      }
      if (!response.ok) {
        throw new Error(`YApi 请求失败 (HTTP ${response.status}): ${json.errmsg ?? json.msg ?? text.slice(0, 200)}`);
      }
      if (json.errcode !== undefined && Number(json.errcode) !== 0) {
        throw new Error(`YApi 错误 ${json.errcode}: ${json.errmsg ?? '未知错误'}`);
      }
      return json;
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`请求 YApi 超时（${this.timeout}ms）: ${safeUrl(url)}`);
      }
      if (error instanceof Error && (error.message.startsWith('YApi') || error.message.startsWith('请求 YApi'))) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`请求 YApi 失败: ${message} (${safeUrl(url)})`);
    } finally {
      clearTimeout(timer);
    }
  }
}

function safeUrl(url: URL): string {
  return url.toString().replace(/([?&]token=)[^&]+/i, '$1***');
}
