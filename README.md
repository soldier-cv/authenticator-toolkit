# Authenticator Toolkit

> **Note:** This project and I are in no way affiliated with Google.

Google Authenticator 数据解码与 TOTP 动态码生成工具，基于 Flask 的 Web UI。

## 功能特性

| 功能 | 说明 |
|------|------|
| 🖥️ **Web 界面** | 基于 Flask 的现代化 Web UI，浏览器直接访问 |
| 🔒 **访问控制** | 入口不设应用层口令，访问控制只靠反代内网 ACL（ZeroTier `100.64.0.0/10` 与本机回环） |
| 📷 **图片上传** | 直接上传二维码图片（支持 PNG/JPG，最大 16MB） |
| 📋 **URI 粘贴** | 粘贴 `otpauth-migration://offline?data=...` URI |
| ⌨️ **全局 Ctrl+V** | 页面任意位置粘贴，自动识别图片/文本并切换 Tab |
| 🔌 **REST API** | `POST /decode`、`POST /generate`、`POST /generate/batch` 接口 |
| 🔑 **TOTP 生成** | 根据 Secret Key 生成 TOTP 动态验证码，支持倒计时和自动刷新 |
| 🎲 **一键生成密钥** | 生成动态码页可在浏览器内用 Web Crypto 生成 160 bit Base32 密钥，不请求服务端 |
| 📦 **批量生成** | 批量生成多个 Secret 的动态码，一次性验证多个账户 |
| 📱 **二维码生成** | 前端生成 otpauth 二维码，可下载导入其他验证器 |
| 🐳 **Docker 部署** | docker-compose 一键部署，支持挂载目录 |
| 🐍 **纯 Python** | 手动解码 protobuf，无需安装 grpcio-tools |
| 🎨 **莫兰迪色系 UI** | Material Design 3 风格，柔和自然色调 |
| 🌐 **中文界面** | 全中文化 Web 界面 |
| 🛡️ **速率限制** | IP 级限流（每天50次），SQLite 存储 |
| 📊 **用量统计** | 自动记录每个 IP 的请求次数，跨天自动清零 |

## 安全原则

- **不在后端存储用户的 Secret** — Secret 仅在请求时用于计算，不写入任何数据库或文件
- **Secret 不记录日志** — 所有计算在服务端完成后立即丢弃 Secret
- **二维码在前端生成** — 生成二维码时 Secret 不发送到后端
- **入口不设应用层口令** — 访问控制只靠反代内网 ACL；未配置口令也能启动并提供页面

## 访问控制

入口不设应用层口令，访问控制只靠反代内网 ACL。应用不挂 HTTP Basic Auth，也不把空口令当成登录。

### 1. 反代 ACL
- OpenResty 监听 `5080`，只放行 ZeroTier 网段 `100.64.0.0/10` 与本机回环，其它来源返回 403。反代没有 `auth_basic`。
- `GET /`、`POST /decode`、`POST /generate`、`POST /generate/batch` 不检查 `Authorization`。不带该头时返回业务响应，不返回 401，不发送认证挑战头。伪造的 `Authorization` 头被忽略。
- `/health` 返回运行状态与限流器统计，不包含密钥或口令字段。

### 2. 未配置口令也能启动
应用不再读取访问口令环境变量。`TOTP_ACCESS_PASSWORD` 与 `TOTP_ACCESS_PASSWORD_HASH` 都未配置时，进程仍可 import 并提供页面。

### 3. 网络层收口与端口映射
- 容器端口仅绑定宿主机本地回环地址 **`127.0.0.1:5081:5000`**，阻断来自外部网络的直连绕过风险。
- 宿主机 5080 端口保留给反向代理服务监听，用户对外统一访问入口为 **`http://100.64.0.88:5080`**。

### 4. 手机浏览器访问说明
手机浏览器（Safari / Chrome / Edge 等）须先接入同一 ZeroTier 网络，再打开 `http://100.64.0.88:5080`。页面不再弹出应用层口令框。

### 5. 传输路径
- **本地回环收口**：业务容器仅绑定 `127.0.0.1:5081`，外部流量不能直接连接后端容器。
- **ZeroTier 底层全链路加密**：对外入口 `http://100.64.0.88:5080` 属于 ZeroTier 虚拟专用网络，节点间流量经过端到端加密。
- **反代与隧道承担 TLS**：若后续通过公网域名提供服务，由宿主机反向代理或隧道服务负责 TLS。那是另一层入口，不在本仓库把应用层口令加回去。

## 快速开始

```bash
# Docker 部署（端口绑定 127.0.0.1:5081:5000，密钥来自 env_file）
docker compose up -d --build

# 对外统一入口（通过反向代理）
# http://100.64.0.88:5080
```

### 手动运行

```bash
pip install -r requirements.txt
python app.py
```

## API 使用

业务接口不要求 `Authorization`。调用方须位于反代 ACL 放行的网络内。

### 解码 Google Authenticator 导出数据

```bash
# 通过 URI 解码
curl -X POST http://100.64.0.88:5080/decode \
  -F "uri=otpauth-migration://offline?data=CiIKCkhlbGwP..."

# 通过图片解码
curl -X POST http://100.64.0.88:5080/decode \
  -F "file=@qrcode.png"
```

#### 响应示例

```json
{
  "accounts": [
    {
      "name": "alice@example.com",
      "issuer": "Google",
      "secret_base32": "JBSWY3DPEHPK3PXP",
      "algorithm": "SHA1",
      "digits": 6,
      "type": "TOTP"
    }
  ]
}
```

### 生成单个 TOTP 动态码

```bash
# 使用默认参数（SHA1, 6位, 30秒）
curl -X POST http://100.64.0.88:5080/generate \
  -H "Content-Type: application/json" \
  -d '{"secret": "JBSWY3DPEHPK3PXP"}'

# 使用自定义参数
curl -X POST http://100.64.0.88:5080/generate \
  -H "Content-Type: application/json" \
  -d '{
    "secret": "JBSWY3DPEHPK3PXP",
    "algorithm": "SHA256",
    "digits": 8,
    "period": 60
  }'
```

#### 请求参数

| 参数 | 类型 | 必需 | 默认值 | 说明 |
|------|------|------|--------|------|
| `secret` | string | 是 | - | Base32 编码的 Secret Key |
| `algorithm` | string | 否 | SHA1 | 算法：SHA1, SHA256, SHA512, MD5 |
| `digits` | integer | 否 | 6 | 验证码位数：6, 7, 8 |
| `period` | integer | 否 | 30 | 有效期（秒）：1-300 |

#### 响应示例

```json
{
  "code": "123456",
  "algorithm": "SHA1",
  "digits": 6,
  "period": 30,
  "remaining_seconds": 25,
  "remaining_percent": 83.3
}
```

### 批量生成 TOTP 动态码

一次请求生成多个 Secret 的动态码，批量请求只计一次速率限制。

```bash
curl -X POST http://100.64.0.88:5080/generate/batch \
  -H "Content-Type: application/json" \
  -d '{
    "items": [
      {"secret": "JBSWY3DPEHPK3PXP"},
      {"secret": "GEZDGNBVGY3TQOJQ", "algorithm": "SHA256", "digits": 8},
      {"secret": "INVALID_KEY"}
    ]
  }'
```

#### 请求参数

| 参数 | 类型 | 必需 | 说明 |
|------|------|------|------|
| `items` | array | 是 | Secret 列表，最多 20 个 |
| `items[].secret` | string | 是 | Base32 编码的 Secret Key |
| `items[].algorithm` | string | 否 | 算法，默认 SHA1 |
| `items[].digits` | integer | 否 | 位数，默认 6 |
| `items[].period` | integer | 否 | 周期（秒），默认 30 |

#### 响应示例

```json
{
  "results": [
    {
      "index": 0,
      "code": "123456",
      "algorithm": "SHA1",
      "digits": 6,
      "period": 30,
      "remaining_seconds": 25,
      "remaining_percent": 83.3
    },
    {
      "index": 1,
      "code": "12345678",
      "algorithm": "SHA256",
      "digits": 8,
      "period": 30,
      "remaining_seconds": 18,
      "remaining_percent": 60.0
    },
    {
      "index": 2,
      "error": "Invalid secret key format (must be base32 encoded)"
    }
  ]
}
```

### 错误码说明

| HTTP 状态码 | 说明 |
|------------|------|
| `200` | 成功 |
| `400` | 请求参数错误（缺少参数、格式无效等） |
| `429` | 超出速率限制，响应中包含 `retry_after` 字段 |
| `500` | 服务器内部错误 |

#### 错误响应格式

```json
{
  "error": "错误描述信息"
}
```

速率限制错误：

```json
{
  "error": "Daily limit reached (50/day)",
  "limits": {"daily": "50/50"},
  "retry_after": "tomorrow"
}
```

## 部署结构

```
/opt/code/authenticator-toolkit/   # 项目代码
/data/authenticator-toolkit/       # 挂载目录（SQLite 数据等）
```

## 配置项

通过环境变量配置（可在 docker-compose.yml、env_file 或宿主环境中设置）：

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | 5000 | 服务端口 |
| `TOTP_ACCESS_USER` | - | 已停用。入口不设应用层口令，应用不再读取 |
| `TOTP_ACCESS_PASSWORD` | - | 已停用。未配置不再拒绝启动 |
| `TOTP_ACCESS_PASSWORD_HASH` | - | 已停用。访问控制只靠反代内网 ACL |
| `RATE_LIMIT_DAILY` | 50 | 每日请求上限 |
| `RATE_LIMIT_DB` | /data/usage.db | SQLite 数据库路径 |

配置模板参见 [.env.example](file:///opt/code/authenticator-toolkit-repo/.env.example)。

## 已知限制 / 故障排查

- **上传二维码图片返回 413 Request Entity Too Large**:
  - 原因: 反向代理（OpenResty/Nginx）默认限制请求体为 1MB。
  - 解决: 确认反代配置中已包含 `client_max_body_size 20m;`（见 [authenticator-toolkit.conf](file:///opt/code/authenticator-toolkit-repo/deploy/openresty/authenticator-toolkit.conf)）。
- **内网打不开页面**:
  - 原因: 出口只对 ZeroTier `100.64.0.0/10` 与本机回环放行。应用不再因为缺少口令拒绝启动，也不再弹应用层口令。
  - 解决: 从已加入该 ZeroTier 网络的客户端访问 `http://100.64.0.88:5080`，或在宿主机经反代回环访问。
- **每日限流配额耗尽（HTTP 429）**:
  - 原因: 单个客户端 IP 达到每日请求限额（默认 50 次）。
  - 解决: 每日 UTC 00:00 自动重置计数；可通过调整 `RATE_LIMIT_DAILY` 环境变量提升限额。
- **PyOTP 依赖兼容性**:
  - 说明: Google Authenticator 大量主流服务导出 16 字符 Base32 密钥（10 字节 / 80 bits），项目显式锁定 `pyotp>=2.9.0,<2.11.0`，请勿升级至引入 NIST SP 800-63B 112 位硬校验的上游 2.11+ 版本。

## References

- Protobuf 定义来自 [Aegis](https://github.com/beemdevelopment/Aegis/pull/406/files)
- Base32 格式规范: [RFC 3548](https://tools.ietf.org/html/rfc3548)

## License

MIT
