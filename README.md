# 南华小助手 · 求是园6栋（Android + iOS + PWA）

面向 **南华大学红湘校区 · 求是园 6 栋 · 药学新生** 的全场景校园生活与学习一站式助手（基于 React + Vite + TypeScript + Capacitor）。

## 功能清单

- **今日首页**：按教学周与星期自动筛选今日课程；自动识别药学实验课（`无机化学实验`、`人体解剖生理学`等），弹出**白大褂 / 实验预习报告 / 护目镜 / 实验记录本**提醒；求是园 6 栋电费、慧生活 798 一键接水计时、桓延新盛洗衣机状态与倒计时提醒、快递短信取件码自动识别。
- **课程表**：1–20 周切换、点击查看/编辑/删除课程、校历第一周周一自动推算周次、**一键导出 `.ics`** 导入苹果/安卓系统日历、强智教务系统探测入口。
- **学业与绩点**：南华官方 **5.0 制 GPA 实时模拟计算器**（支持改分模拟）、到梦空间第二课堂学分进度条、学习通/知到/实验报告 DDL 清单、期末考试倒计时（含考场与座位号）、学期校园跑里程打卡。
- **校园与设置**：南华教务/CAS/图书馆/学习通/知到/到梦空间/易班聚合入口、红湘⇄雨母校车下一班倒计时、求是园 6 栋应急与水电/校园网电话一键拨号、**Reqable cURL 一键识别填入**、JSON 完整备份与恢复。
- **离线可用（PWA）**：内置 Service Worker 缓存应用外壳，无网状态下也可查看已保存课表、考场与成绩。

## Windows 本地开发与预览

```powershell
cd f:\毕设\USC-Campus-App
npm install
npm run dev
```

打开终端输出的地址，按 `F12` 切换到手机视图即可完整预览；运行测试与构建：

```powershell
npm test
npm run build
```

## 推送到 GitHub 自动打包 Android `.apk` 与 iOS `.ipa`

本仓库已配置 [build-mobile.yml](.github/workflows/build-mobile.yml)：

1. 将整个 `USC-Campus-App` 目录推送到你的 GitHub 仓库（`main` 或 `master` 分支）。
2. 打开仓库的 **Actions** 页面，等待工作流完成（或在页面点 **Run workflow** 手动触发）。
3. 在产物（Artifacts）中下载两份安装包：
   - `USC-Campus-Android.apk`：直接传到安卓手机安装。
   - `USC-Campus-iOS-unsigned.ipa`：供 iPhone 安装。

## iPhone 17 标准版安装方式

iPhone 17 出厂系统为 iOS 18+（不支持巨魔商店），推荐使用以下两种方式之一：

1. **UDID 个人证书签名（完整原生能力，推荐）**：购买绑定她手机 UDID 的年费个人证书（轻松签 / 全能签 / Feather 等），将 `USC-Campus-iOS-unsigned.ipa` 签名后直接安装到 iPhone 17，支持直连校内 HTTP 接口与本地通知。
2. **0 元 PWA 兜底版**：将 `dist/` 部署到 Cloudflare Pages / Vercel / GitHub Pages，用她 iPhone Safari 打开网址后点底部分享 → **「添加到主屏幕」**，永不掉签。

## 用 Windows 微信 + Reqable 3 分钟抓包「桓延新盛智慧服务」

1. 让对象在微信里把 **「桓延新盛智慧服务」** 小程序转发给你。
2. 在 Windows 电脑打开 **Reqable**（安装根证书并开启系统代理）。
3. 在电脑版微信点开小程序进入 **求是园 6 栋洗衣机列表**。
4. 在 Reqable 找到返回机器列表的那条 HTTPS 请求，右键 **复制为 cURL**。
5. 打开本 App **「校园 → 展开配置 → 粘贴 Reqable cURL 一键识别填入」**，点击 **「填入桓延新盛洗衣机」** 即可自动填入 URL 与 Token。
