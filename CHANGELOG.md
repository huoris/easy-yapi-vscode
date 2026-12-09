# Change Log

## 0.1.2

- 新增 `easyYapi.modules` 设置：在 `.vscode/settings.json` 里按「模块目录 → token」一次配完多模块 / 微服务项目，不用在每个模块目录放 `.easy.api.config`。
- 目录映射的优先级高于默认的 `easyYapi.token`。
- 文档：安装说明增加 GitHub Releases 下载方式；快速开始改为以 `.vscode/settings.json` 单文件配置为主。

## 0.1.1

- 修复：泛型包装类里的依赖库类型解析成空对象的问题，例如 `Result<Page<Vo>>` 中的 MyBatis-Plus `Page` / `IPage`（泛型实参现在按使用处的 import 补全全限定名）。
- 文档：补充多模块 / 微服务项目（每个模块对应一个 YApi 项目）的配置方式。

## 0.1.0

- 首个版本：解析 Java Spring Controller，上传接口文档到 YApi。
- 支持复杂入参/出参、嵌套对象、集合、Map、泛型、继承、枚举。
- 支持 Javadoc、Swagger 2/3、Jackson/Fastjson、校验注解的字段注释同步。
- 兼容 EasyApi 的 `.easy.api.config` / `.yapi.config`。
- 支持多模块 token、自动创建/复用 YApi 分类、常量路径。
