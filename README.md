# qq chat bot-gemini

[![License: MIT](https://img.shields.io/github/license/erenrenb/qq-chat-bot-gemini?style=flat-square)](LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/erenrenb/qq-chat-bot-gemini/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/erenrenb/qq-chat-bot-gemini/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/erenrenb/qq-chat-bot-gemini?style=flat-square)](https://github.com/erenrenb/qq-chat-bot-gemini/releases)
[![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?style=flat-square&logo=node.js)](https://nodejs.org/)

一个用 Gemini 回复 QQ 消息的聊天机器人，可在 Linux 主机上常驻运行。项目通过 NapCat 的 OneBot 接口收发 QQ 消息，由 DSH 加载对话插件，支持文本、图片理解、语音回复、可选生图，以及抖音和 B 站内容接入。

```mermaid
flowchart LR
    QQ[QQ] <--> NapCat[NapCat / OneBot]
    NapCat <--> Plugin[QQ 对话插件]
    Plugin <--> Gemini[Gemini API]
    Plugin --> Media[生图、语音与视频内容]
```

## 部署到 Linux

Docker 路径需要 Docker Engine、Compose、Node.js 24 和 `tar`。准备 Gemini API Key、一个机器人 QQ 号和一个管理员 QQ 号。

```bash
git clone https://github.com/erenrenb/qq-chat-bot-gemini.git
cd qq-chat-bot-gemini
node scripts/prepare-release.mjs
cp .env.example .env
chmod 600 .env
```

在 `.env` 填写 `GEMINI_API_KEY`、`QQ_SELF_ID` 和 `QQ_OWNER_ID`。生图密钥按需填写。Gemini 聊天模型在 [`templates/cordis.patch.yml`](templates/cordis.patch.yml) 配置。

```bash
docker compose up -d --build
docker compose logs -f hakimi
```

首次启动需要用机器人 QQ 号扫码。远程部署时，在自己的电脑上执行 `ssh -N -L 16099:127.0.0.1:6099 ubuntu@你的服务器地址`，然后打开 `http://127.0.0.1:16099/webui/`。NapCat 面板口令取自 `.env` 中的 `NAPCAT_WEBUI_TOKEN`。留空时，首次启动会在服务器 `data/.hakimi-secrets.json` 中生成口令。扫码后用管理员账号发送一条私聊消息验证回复。

也可以在 Ubuntu 24.04 的 AMD64 或 ARM64 虚拟机上使用原生安装。运行 `node scripts/prepare-release.mjs --native` 生成 `dist/qq-linux.run`，将其上传后执行 `sudo bash qq-linux.run`。安装会在终端提示填写账号和密钥。使用 `sudo journalctl -u gemini-qq -f` 查看服务日志。在运行 systemd 的虚拟机上，安装会启用开机自启。

## 源码与配置

| 路径 | 内容 |
| --- | --- |
| `patches/dsh-qq-access/` | QQ 插件及本项目的会话、生图、消息处理和视频链接扩展 |
| `plugins/dsh-douyin-life/` | 抖音插件、浏览器接入和视频理解代码 |
| `templates/` | Gemini 模型与 QQ 的公开配置示例 |
| `scripts/`、`native/` | 打包、服务启动及 Linux 部署脚本 |

将密钥放在本机 `.env` 或服务器安装时创建的配置里。QQ 登录状态和聊天数据保存在部署机器的数据目录中。公开配置默认关闭群聊回复和主动发送。

## 参与贡献与路线图

欢迎通过 [Issues](https://github.com/erenrenb/qq-chat-bot-gemini/issues) 反馈问题、提出特性建议，或查看 `[Roadmap]` 认领待开发功能。提交 Pull Request 前请先阅读：

- [贡献指南（CONTRIBUTING.md）](CONTRIBUTING.md)
- [行为准则（CODE_OF_CONDUCT.md）](CODE_OF_CONDUCT.md)

## 许可证与上游

本项目新增代码采用 [MIT 许可证](LICENSE)。QQ 插件基于 `dsh-qq-access`，抖音插件来自 `jev-decision-kit`。对应的许可证和版权声明保留在各源码目录。DSH、NapCat 和其他运行时依赖分别遵循各自的许可。[QQ 插件上游](https://github.com/Applepinea/dsh-qq-access) · [抖音插件上游](https://github.com/kdcadmin/jev-decision-kit)
