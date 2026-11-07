# wizard/

本项目没有安装/升级/配置向导表单：所有运行参数由 `app/docker/docker-compose.yaml`
从 fnOS 环境变量（`TRIM_APPDEST` / `TRIM_PKGVAR`）注入，示例数据由后端首次启动时种入。

保留此目录是因为 `fnpack build` 要求 `wizard/` 存在（fpk-package-spec §4）。
