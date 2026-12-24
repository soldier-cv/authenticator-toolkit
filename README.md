# Authenticator Toolkit

Google Authenticator 导出数据解码与 TOTP 动态码生成 Web 工具：支持上传二维码截图或粘贴迁移 URI 提取 Secret，并可一键生成随机 Base32 密钥与离线二维码。

> **声明**：本项目与 Google 无任何隶属或关联关系（Not affiliated with Google）。

![License](https://img.shields.io/github/license/soldier-cv/authenticator-toolkit)
![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![Flask](https://img.shields.io/badge/Flask-Web%20UI-000000?logo=flask&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)

![Authenticator Toolkit 主界面](docs/screenshots/ui-main.png)

**获取与入口**：[克隆源码](#快速开始) · [部署与 REST API 文档](docs/deployment.md) · [更新日志](CHANGELOG.md)

---

## 核心特性

- **双模式解码迁移数据**：支持直接上传 Google Authenticator 导出的二维码图片（PNG / JPG / BMP / WebP，最大 16MB），或粘贴 `otpauth-migration://offline?data=...` URI，页面任意位置支持 `Ctrl+V` 全局粘贴自动识别。
- **TOTP 动态码生成与批量验证**：支持自定义算法（SHA1 / SHA256 / SHA512 / MD5）、位数（6–8 位）和周期，带实时倒计时刷新，并支持单次批量生成最多 20 个账号的动态码。
- **纯前端密钥与二维码生成**：浏览器内通过 Web Crypto 一键生成 160-bit 随机 Base32 密钥，前端离线渲染 `otpauth://` 二维码，不向后端发送密钥。
- **不落盘 Secret**：服务端仅在内存完成计算并立即丢弃，不写入数据库、文件或日志。
- **开箱 REST API + 限流**：提供 `/decode`、`/generate`、`/generate/batch` 接口，内置基于 SQLite 的 IP 每日速率限制。

---

## 是什么

适合需要从 Google Authenticator 迁移账号到其他验证器（如 1Password、Bitwarden、KeePass、Aegis）、批量核对多账号 TOTP 动态码，或在本地/内网快速生成测试密钥的个人与开发者。

**明确不做什么**：

- **不做云端账号管家**：不保存任何用户的 Secret，也不提供账号同步。
- **不内置应用层登录鉴权**：适合本机或受控内网使用；如需多人内网共享，请通过反向代理 ACL 控制访问。

---

## 快速开始

### 方式一：Docker 运行（推荐，零系统依赖）

```bash
git clone https://github.com/soldier-cv/authenticator-toolkit.git
cd authenticator-toolkit
docker build -t authenticator-toolkit .
docker run -d \
  --name authenticator-toolkit \
  -p 127.0.0.1:5000:5000 \
  -v "$(pwd)/data:/data" \
  authenticator-toolkit
```

### 方式二：本地 Python 运行

> 若需使用「上传二维码图片解码」功能，Linux / macOS 需先安装系统库 `libzbar0`（例如 Debian/Ubuntu 执行 `sudo apt install libzbar0`，macOS 执行 `brew install zbar`）。仅粘贴 URI 或生成 TOTP 无需该库。

```bash
git clone https://github.com/soldier-cv/authenticator-toolkit.git
cd authenticator-toolkit
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
RATE_LIMIT_DB=./data/usage.db .venv/bin/python app.py
```

### 验证与 3 步使用

服务启动后，在浏览器打开 `http://localhost:5000`（健康检查 `GET http://localhost:5000/health` 返回 `200` 即正常）：

1. **导出数据**：在手机 Google Authenticator 中依次进入「转移账号 → 导出账号」，截图保存导出的二维码（或用扫码工具读取出 `otpauth-migration://offline?data=...` 文本）。
2. **解码提取 Secret**：在网页「上传二维码」或「粘贴 URI」标签页中上传图片、粘贴文本，或直接在页面按 `Ctrl+V`，点击「提取密钥」即可得到各账号的 Base32 Secret。
3. **生成与迁移 TOTP**：切换到「生成动态码」页输入 Secret 验证动态码，或点击一键生成随机 Base32 密钥并下载前端生成的二维码导入其他验证器。

---

## 部署

推荐将容器端口仅绑定宿主机回环地址（`127.0.0.1:5000:5000`），并挂载持久化目录保存 SQLite 限流记录：

```bash
docker run -d --restart unless-stopped \
  --name authenticator-toolkit \
  -p 127.0.0.1:5000:5000 \
  -e RATE_LIMIT_DAILY=50 \
  -v /path/to/data:/data \
  authenticator-toolkit
```

若通过 OpenResty / Nginx 提供内网访问，请务必：

1. 在反代层配置 **IP / VPN 网段 ACL**（仅放行受信内网与本机回环）。
2. 设置 `client_max_body_size 20m;`，否则上传较大二维码截图会触发 `413 Request Entity Too Large`。

完整的 OpenResty 配置示例、内网 ACL 说明与 REST API 文档见 [docs/deployment.md](docs/deployment.md) 和 [deploy/openresty/authenticator-toolkit.conf](deploy/openresty/authenticator-toolkit.conf)。

---

## 配置

通过环境变量配置（完整模板见 [.env.example](.env.example)）：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `5000` | 服务监听端口 |
| `RATE_LIMIT_DAILY` | `50` | 单 IP 每日请求次数上限（UTC 00:00 自动重置） |
| `RATE_LIMIT_DB` | `/data/usage.db` | 限流统计 SQLite 数据库文件路径 |

> 历史版本曾使用的 `TOTP_ACCESS_*` 口令环境变量已停用，详见 [docs/deployment.md](docs/deployment.md#已停用环境变量)。

---

## 已知限制

- **无内置应用层鉴权**：应用本身不校验口令，**请勿将端口直接暴露到公网**，务必置于本机或反代内网 ACL / TLS 之后。
- **上传大图 413 报错**：反向代理默认请求体上限通常为 1MB，需显式配置 `client_max_body_size 20m;`。
- **IP 每日限流**：默认单 IP 每天 50 次（批量接口计 1 次），超限返回 `429`，可通过 `RATE_LIMIT_DAILY` 调整。
- **`pyotp` 版本锁定**：大量主流服务导出的密钥为 16 字符（80-bit）Base32，本项目显式锁定 `pyotp>=2.9.0,<2.11.0`，请勿升级至启用 112-bit 硬校验的 `2.11+` 版本。
- **图片解码原生依赖**：本地 Python 运行上传图片识别依赖系统 `libzbar0`，Docker 镜像已内置该依赖。

---

## 文档与开发

- [docs/deployment.md](docs/deployment.md)：反向代理 ACL 部署方案、REST API 完整接口文档与错误码说明
- [deploy/openresty/authenticator-toolkit.conf](deploy/openresty/authenticator-toolkit.conf)：OpenResty 反向代理配置示例
- [.env.example](.env.example)：环境变量模板
- [CHANGELOG.md](CHANGELOG.md)：版本变更记录

本地运行测试：

```bash
pytest
node --test tests/secret-gen.test.js
```

---

## 许可与致谢

- 本项目基于 [MIT License](LICENSE) 开源。
- Protobuf 迁移结构定义参考 [Aegis](https://github.com/beemdevelopment/Aegis/pull/406/files)，Base32 规范遵循 [RFC 3548](https://tools.ietf.org/html/rfc3548)。
