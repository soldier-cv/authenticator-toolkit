# 部署、访问控制与 REST API 文档

## 访问控制与反向代理部署

Authenticator Toolkit 在应用层**不内置口令鉴权**，推荐以「容器仅监听本机回环 + 反向代理 ACL / TLS 收口」方式部署。

### 1. 端口收口与反代 ACL

- 容器只绑定本机回环（如 `127.0.0.1:5000:5000` 或 `127.0.0.1:5081:5000`），阻断外部直接访问后端容器。
- 在宿主机 OpenResty / Nginx 层限制允许访问的来源网段（例如局域网或 ZeroTier 等 VPN 网段 `100.64.0.0/10` 与 `127.0.0.1`），其它来源返回 `403`。
- 配置模板见 [deploy/openresty/authenticator-toolkit.conf](../deploy/openresty/authenticator-toolkit.conf)，其中已包含 `client_max_body_size 20m;` 以支持上传高分辨率二维码截图。
- 如需公网域名访问，请由反向代理或内网穿透隧道负责 TLS 与认证层，不要直接裸露应用端口。

### 2. 已停用环境变量

早期版本的以下三个变量已停用，应用不再读取，留空即可正常启动：

- `TOTP_ACCESS_USER`
- `TOTP_ACCESS_PASSWORD`
- `TOTP_ACCESS_PASSWORD_HASH`

业务接口（`GET /`、`POST /decode`、`POST /generate`、`POST /generate/batch`）不校验 `Authorization` 头；`GET /health` 返回运行状态与限流统计，不包含任何密钥信息。

---

## REST API 文档

以下示例假设服务运行在 `http://localhost:5000`（如经反向代理访问，请替换为你的 `http://<your-host>:<port>`）。

### 1. 解码 Google Authenticator 导出数据

```bash
# 通过 URI 解码
curl -X POST http://localhost:5000/decode \
  -F "uri=otpauth-migration://offline?data=CiIKCkhlbGwP..."

# 通过二维码图片解码
curl -X POST http://localhost:5000/decode \
  -F "file=@qrcode.png"
```

响应示例：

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

### 2. 生成单个 TOTP 动态码

```bash
# 默认参数（SHA1, 6 位, 30 秒）
curl -X POST http://localhost:5000/generate \
  -H "Content-Type: application/json" \
  -d '{"secret": "JBSWY3DPEHPK3PXP"}'

# 自定义参数
curl -X POST http://localhost:5000/generate \
  -H "Content-Type: application/json" \
  -d '{
    "secret": "JBSWY3DPEHPK3PXP",
    "algorithm": "SHA256",
    "digits": 8,
    "period": 60
  }'
```

请求参数：

| 参数 | 类型 | 必需 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `secret` | string | 是 | - | Base32 编码的 Secret Key |
| `algorithm` | string | 否 | `SHA1` | 支持 `SHA1`、`SHA256`、`SHA512`、`MD5` |
| `digits` | integer | 否 | `6` | 验证码位数：`6`、`7`、`8` |
| `period` | integer | 否 | `30` | 有效期（秒）：`1`–`300` |

响应示例：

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

### 3. 批量生成 TOTP 动态码

单次最多提交 20 个 Secret，批量请求仅计 1 次速率限制。

```bash
curl -X POST http://localhost:5000/generate/batch \
  -H "Content-Type: application/json" \
  -d '{
    "items": [
      {"secret": "JBSWY3DPEHPK3PXP"},
      {"secret": "GEZDGNBVGY3TQOJQ", "algorithm": "SHA256", "digits": 8},
      {"secret": "INVALID_KEY"}
    ]
  }'
```

响应示例：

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

### 4. 错误码说明

| HTTP 状态码 | 说明 |
| --- | --- |
| `200` | 请求成功 |
| `400` | 请求参数缺失或格式无效 |
| `413` | 上传图片超过反代或应用限制（16MB） |
| `429` | 超出每日速率限制，响应附带 `retry_after` 字段 |
| `500` | 服务器内部错误 |

限流错误响应示例：

```json
{
  "error": "Daily limit reached (50/day)",
  "limits": {"daily": "50/50"},
  "retry_after": "tomorrow"
}
```
