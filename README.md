[![Version](https://img.shields.io/visual-studio-marketplace/v/easy-yapi.easy-yapi-vscode)](https://marketplace.visualstudio.com/items?itemName=easy-yapi.easy-yapi-vscode)
[![GitHub release](https://img.shields.io/github/v/release/huoris/easy-yapi-vscode)](https://github.com/huoris/easy-yapi-vscode/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE.md)

# EasyYapi for YApi

把 Java Spring Controller 的接口文档一键上传到 YApi，用法与 IDEA 的 EasyApi / EasyYapi 插件对齐。

工作流：**Java Controller + Javadoc/注解 → EasyYapi 解析生成 JSON Schema → YApi 分类/接口/字段注释**

**GitHub**：https://github.com/huoris/easy-yapi-vscode

## 功能特性

- 解析 Spring MVC：`@RestController`、`@Controller`、`@RequestMapping`、`@GetMapping`、`@PostMapping`、`@PutMapping`、`@DeleteMapping`、`@PatchMapping`
- 解析 Javadoc：接口名称/描述、`@param`、`@return`、`@module`、`@ignore`、`@tag`、`@status`、`@deprecated`、`@mock`/`@example`
- 解析参数：`@RequestParam`、`@PathVariable`、`@RequestBody`、`@RequestHeader`、`@CookieValue`、`@RequestPart`、`@ModelAttribute`、`MultipartFile`、`Pageable`
- 解析 Swagger 2 / OpenAPI 3：`@Api`、`@ApiOperation`、`@ApiModel`、`@ApiModelProperty`、`@ApiParam`、`@Operation`、`@Schema`、`@Parameter`、`@Hidden`
- 解析 Jackson / Fastjson：`@JsonProperty`、`@JsonIgnore`、`@JsonIgnoreProperties`、`@JsonFormat`、`@JSONField`
- 解析校验注解：`@NotNull`、`@NotBlank`、`@NotEmpty`、`@Size`、`@Min`、`@Max`、`@Pattern`、`@Email` 等
- 复杂入参/出参：嵌套对象、`List`、数组、`Map`、泛型、继承、枚举、`Optional`、`ResponseEntity`、`Page`、`IPage`
- 请求/响应体生成 JSON Schema，字段注释写入 `description`；query/form/path 参数注释写入 `desc`
- 按 Controller 自动创建/复用 YApi 分类；也支持固定 `cat_id`
- 兼容 EasyApi 的 `.easy.api.config` / `.yapi.config`
- 多 YApi 项目：在 `.vscode/settings.json` 用 `easyYapi.modules` 按「模块目录 → token」一个文件配完；也支持 `yapi.token.<module>` + 类 Javadoc `@module`
- 支持 `@RequestMapping` / `@GetMapping` 中的字符串常量路径

## 安装

### 方式一：VS Code 插件市场

在扩展市场搜索 **Easyyapi** 安装，或打开：

`https://marketplace.visualstudio.com/items?itemName=easy-yapi.easy-yapi-vscode`

> 市场页面如果暂时打不开，请用方式二从 GitHub Releases 下载安装。

### 方式二：从 GitHub Releases 下载 VSIX

到 [Releases](https://github.com/huoris/easy-yapi-vscode/releases) 下载最新的 `easy-yapi-vscode-<version>.vsix`，然后：

```bash
code --install-extension easy-yapi-vscode-<version>.vsix
```

也可以在 VS Code 的扩展视图里点「…」→「从 VSIX 安装」。

### 方式三：开发调试

用 VS Code 打开本目录，按 `F5` 启动 Extension Development Host。

## 快速开始

### 1. 配置 YApi 服务和 token

推荐直接写在项目的 `.vscode/settings.json`，单模块、多模块都只用这一个文件：

```jsonc
// .vscode/settings.json
{
  "easyYapi.server": "http://yapi.example.com",
  "easyYapi.token": "xxxxxxxxxxxxxxxx"
}
```

- `easyYapi.server`：YApi 服务地址
- `easyYapi.token`：YApi 项目 token（YApi 项目 → 设置 → token 配置）
- `easyYapi.catId`（可选）：固定分类 id；不填则按 Controller 的类 Javadoc 首行自动创建/复用分类

> token 等同于密码：确认 `.vscode/` 已在 `.gitignore` 里；如果你们会提交它，请把 token 改放到 VS Code 用户级设置。

#### 多模块 / 微服务项目（每个模块对应一个 YApi 项目）

用 `easyYapi.modules` 按 **模块目录 → 该模块对应 YApi 项目的 token** 配完。目录相对 VS Code 打开的文件夹，子目录自动继承，最长匹配优先，Controller 不用写 `@module`：

```jsonc
// .vscode/settings.json
{
  "easyYapi.server": "http://yapi.example.com",
  "easyYapi.modules": {
    "charge-bi/bi-server": "「BI报表」项目的 token",
    "charge-client/client-server": "「小程序」项目的 token",
    "charge-platform/platform-server": "「运营平台」项目的 token"
  }
}
```

配了 `easyYapi.modules` 后，不属于任何目录的 Controller（比如没有 YApi 项目的模块）会被直接跳过，“导出项目/目录”一次就能把各模块传到各自的项目。

#### 兼容 IDEA EasyApi 的配置文件

也可以沿用 `.easy.api.config` / `.yapi.config`：放在项目根目录或模块目录，子目录配置优先于父目录，同目录下 `.yapi.config` 的优先级高于 `.easy.api.config`。

```properties
yapi.server=http://yapi.example.com
yapi.token=xxxxxxxxxxxxxxxx

# 可选：固定分类 id
# yapi.cat_id=123

# 多模块：按类 Javadoc 的 @module 选择 token
yapi.token.user=xxxxxxxxxxxxxxxx
yapi.token.order=yyyyyyyyyyyyyyyy

# 可选：全局路径前缀
# class.prefix.path=/api

# Mock 规则
# mock.[*Time|integer]=@timestamp
# mock.[*.name|string]=@cname
```

### 2. 给 Controller 标注模块（可选）

用 `yapi.token.<module>` / `easyYapi.tokens` 按模块名选 token 时才需要这一步；用 `easyYapi.modules` 按目录映射可以跳过。

```java
/**
 * 用户接口
 * @module user
 */
@RestController
@RequestMapping("/api/users")
public class UserController {

    /**
     * 分页查询用户
     * @param query 查询条件
     * @return 用户分页
     */
    @GetMapping("/page")
    public Result<Page<User>> page(@ModelAttribute UserQuery query) {
        ...
    }
}
```

### 3. 导出

- 在 Java 文件上右键：`EasyYapi: 导出当前文件到 YApi`
- 在资源管理器中右键 Java 文件或目录：`EasyYapi: 导出项目/目录到 YApi`
- `Ctrl+Shift+P` 执行：
  - `EasyYapi: 导出当前文件到 YApi`
  - `EasyYapi: 导出项目/目录到 YApi`
  - `EasyYapi: 显示输出日志`
  - `EasyYapi: 清除已保存的 Token/服务地址`

没有配置服务地址或 token 时，插件会弹窗询问，并缓存在当前工作区。配了 `easyYapi.modules` 时，映射之外的目录会直接跳过，不会弹窗。

## 复杂入参/出参

支持任意嵌套的复杂结构，例如：

```java
public Result<Page<Order>> page(@ModelAttribute OrderQuery query) { ... }
```

- 嵌套对象：`Order -> Address -> province/city`
- 数组/集合：`List<OrderItem>`、`OrderItem[]`
- Map：`Map<String, Tag>`（生成 `additionalProperties`）
- 泛型：`Result<T>`、`Page<T>`、`IPage<T>`、`ResponseEntity<T>`
- 继承：父类字段会合并到子类
- 枚举：输出 `enum` 可选值 + 描述 + Mock
- 递归类型：自动限制深度，避免死循环

字段注释会同步到 YApi：

| 场景 | YApi 字段 |
| --- | --- |
| JSON 请求体/响应体 | JSON Schema 的 `description`（含嵌套字段、数组 items、Map value） |
| query 参数 | `req_query[].desc` |
| form 参数 | `req_body_form[].desc` |
| path 参数 | `req_params[].desc` |

注释来源包括：Javadoc、`@ApiModelProperty`、`@Schema`、`@ApiParam`、枚举可选值、校验注解、`@JsonFormat`/`@DateTimeFormat` 格式。

## 配置项

### `.easy.api.config` / `.yapi.config`

| 配置 | 说明 |
| --- | --- |
| `yapi.server` / `yapi.base_url` | YApi 服务地址，例如 `http://yapi.example.com` |
| `yapi.token` | 默认模块 token |
| `yapi.token.<module>` | 指定模块 token，配合类 Javadoc `@module xxx` |
| `yapi.tokens` | JSON 格式的模块 token 映射 |
| `yapi.cat_id` | 固定分类 id；不填则按 Controller 自动创建/复用 |
| `yapi.enable` | 设为 `false` 时跳过导出 |
| `yapi.status` | 接口默认状态：`done` / `undone` |
| `yapi.switch_notice` | 是否开启 YApi 变更通知 |
| `class.prefix.path` | 全局路径前缀 |
| `max.deep` | 递归/嵌套最大深度，默认 `8` |
| `max.elements` | 单个接口最大字段数，默认 `800` |
| `json.rule.convert[类型]=目标类型` | 类型转换，例如 `org.bson.types.ObjectId=java.lang.String` |
| `mock.[name|type]=mock表达式` | Mock 规则 |

### VS Code 设置

| 设置 | 说明 |
| --- | --- |
| `easyYapi.server` | YApi 服务地址 |
| `easyYapi.token` | 默认模块 token |
| `easyYapi.tokens` | 按模块配置 token，例如 `{"user":"xxx"}` |
| `easyYapi.modules` | 按模块目录配置 token，例如 `{"charge-platform/platform-server":"xxx"}`；目录相对工作区、子目录继承，不在映射内的 Controller 跳过 |
| `easyYapi.defaultModule` | 未写 `@module` 时使用的模块名 |
| `easyYapi.catId` | 固定分类 id |
| `easyYapi.autoCreateCategory` | 分类不存在时自动创建（默认 true） |
| `easyYapi.timeout` | 请求超时毫秒数 |
| `easyYapi.exclude` | 扫描 Java 文件时排除的 glob |
| `easyYapi.debug` | 输出详细日志 |

## 接口文档规则

- 接口标题：`@ApiOperation#value` / `@Operation#summary` > 方法 Javadoc 首行 > 方法名
- 接口描述：方法 Javadoc 描述 + `@deprecated` 标记
- 分类：类 Javadoc 首行 > `@Api#value` / `@Api#tags` > 类名
- 模块：类 Javadoc `@module xxx` > 配置 `module` > `default`
- 参数描述：方法 Javadoc `@param` > `@ApiParam` / `@Schema` / `@Parameter` 描述
- 字段描述：字段 Javadoc > `@ApiModelProperty` / `@Schema` 描述 > 枚举可选值 > 校验规则
- 字段名：`@JsonProperty` / `@JSONField` / `@ApiModelProperty#name` / `@Schema#name` > 原字段名
- 必填：`@NotNull` / `@NotBlank` / `@NotEmpty` / `@Required` / `required=true` / `@required`
- 请求体：`@RequestBody` -> JSON Schema；`@ModelAttribute`、`MultipartFile`、`@RequestPart` -> form 参数
- 查询参数：`@RequestParam` -> query；GET 下的复杂对象自动展开为 `a.b` 形式
- 响应体：方法返回类型（自动解包 `ResponseEntity<T>`、`Optional<T>`、`CompletableFuture<T>` 等），描述取 `@return`

## 常见问题

**Q：右键没有导出菜单？**

确认文件是 `.java`，并且类上有 `@RestController` / `@Controller` 或方法上有 `@RequestMapping` 系列注解。

**Q：没有生成接口？**

检查 `.easy.api.config` 中 `yapi.enable` 是否为 `false`、该目录是否在 `easyYapi.modules` 映射内，以及输出面板是否有解析错误。

**Q：分类重复创建？**

插件会先查询 YApi 分类（兼容部分 YApi 版本 `/api/project/get?token=` 不返回分类的问题），同名分类会复用。

**Q：为什么 token 不能删除测试接口？**

YApi 的开放 token 只允许 `add_cat` / `save` 等接口，删除接口/分类需要登录态，请在 YApi 页面手动删除。

**Q：依赖 jar 里的类型解析不到？**

内置了 Spring Data `Page` / `Pageable`、MyBatis-Plus `IPage` / `Page` 等常见类型；其他不在工作区源码中的类型会退化为空对象。

## 与 IDEA EasyApi 的差异 / 限制

- 目前只支持 Java + Spring MVC Controller；不支持 JAX-RS、Feign、Kotlin。
- 不执行 Groovy/JS 规则脚本；支持常用的内置注解和配置项。
- 不读取 IDE 全局设置（EasyApi 的 Settings 页面），请使用配置文件或 VS Code 设置。
- 不支持 `@JsonPropertyOrder` 字段排序、`@JsonUnwrapped`、`@JsonSubTypes` 多态等少量高级特性。
- 网络请求使用 Node `fetch`，不会自动读取 VS Code 的 HTTP 代理设置；如有代理请确保环境变量或网络可达。
- 接口路径中的常量只支持字符串常量（含 `"a" + "b"` 拼接），不支持复杂表达式。

## 开发与发布

```bash
npm install
npm test          # 单元测试
npm run build     # 构建 dist/extension.js
npm run package   # 打包 VSIX
```

发布到 VS Code Marketplace：

```bash
npx vsce login <your-publisher>
npx vsce publish --allow-missing-repository
```

## License

MIT
