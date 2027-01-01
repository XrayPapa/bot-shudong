# 树洞 · 萤火留言 Mini App

静态 Telegram Mini App，用于接收树洞发布者收集的账号身份可见萤火留言。

## 部署

仓库内容可直接作为 GitHub Pages 根目录发布，无构建步骤、无后端接口。

主要文件：

- `index.html`
- `styles.css`
- `app.js`

## 授权票据

Bot 通过回复键盘的 `web_app` 按钮打开：

```text
https://xraypapa.github.io/bot-shudong/?ticket=<ticket>&v=<asset_version>
```

票据沿用 ECDSA P-256 `payload.signature` 格式，payload 至少包含：

```json
{
  "v": 1,
  "scope": "shudong_note",
  "uid": 6482730864,
  "xpid": "0000",
  "lv": 3,
  "pat": true,
  "name": "XrayPapa",
  "post_no": "SD-42",
  "sid": "一次性会话编号",
  "iat": 1798730000,
  "exp": 1798731800
}
```

要求：

- `scope` 必须为 `shudong_note`；
- `sid` 至少 8 个字符，并绑定服务端 session；
- `exp - iat = 1800`，授权有效期 30 分钟；
- Telegram 用户 ID 必须与 `uid` 一致；
- 票据一次提交后由 Bot 标记 session 已使用，不能重放。

当前公钥与牛牛的自我救赎共用，不改变既有签名实现。

## 留言回传

玩家填写 1～50 个 Unicode 字符并确认后，Mini App 播放完整动画，10 秒后调用：

```javascript
Telegram.WebApp.sendData(JSON.stringify(payload))
```

payload：

```json
{
  "type": "shudong_firefly_note",
  "version": 1,
  "ticket": "payload.signature",
  "post_no": "SD-42",
  "session_id": "一次性会话编号",
  "content": "留言正文"
}
```

Bot 仍须再次校验：

- `update.effective_user.id`
- 票据签名、scope、过期时间和绑定用户
- `session_id`、树洞编号和 session 状态
- 树洞仍为已发布且开启留言
- 文本长度 1～50
- 同一 session 未使用

## 预览

正式版本固定使用 `TICKET_BYPASS = false`。没有 Bot 签发的有效票据时，
页面只显示门禁说明，不能填写或提交留言；`?preview=1` 也不再绕过门禁。
本地调试如需临时预览，仅可在不发布的开发副本中改回 `true`。

## 页面状态

- 缺失、错误、过期票据门禁
- 50 字留言输入与字符计数
- 30 分钟授权倒计时
- 文字粒子向 PAT 标识汇聚
- PAT 标识聚集与树枝方向爆散
- 10 秒成功动画
- 发送完成门禁

`prefers-reduced-motion` 下会关闭持续动画。
